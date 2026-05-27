/**
 * Verificação + processamento de webhooks do AbacatePay.
 *
 * Fluxo:
 *   1. `verifySignature` compara header HMAC com o secret configurado.
 *   2. `recordEvent` persiste em `BillingWebhookEvent` (idempotência).
 *   3. `processEvent` interpreta o evento e atualiza
 *      `WorkspaceSubscription` quando aplicável.
 *
 * Idempotência: usamos o `event.id` como chave única — retries do
 * gateway caem em `P2002` e a gente devolve 200 OK sem reprocessar.
 *
 * Eventos cobertos:
 *   • subscription.completed → status=active, currentPeriodEnd=next
 *   • subscription.renewed   → atualiza currentPeriodEnd
 *   • subscription.cancelled → status=canceled, canceledAt=now
 *   • subscription.trial_started → status=trialing, trialEndsAt
 *   • transparent.completed  → registra atividade (one-shot PIX)
 *
 * Eventos não-cobertos viram noop com log — não falham o webhook.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { invalidate as invalidateEntitlements } from '@/lib/entitlements';
import type { AbacateWebhookEvent, AbacateWebhookEventType } from './types';

/**
 * Compara `signature` recebido no header (esquema: hex de
 * `HMAC-SHA256(secret, rawBody)`) com o valor computado localmente.
 * `timingSafeEqual` evita timing attacks.
 */
export function verifySignature(rawBody: string, signature: string, secret: string): boolean {
  if (!signature || !secret) return false;
  const computed = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  // O header pode vir com prefixo "sha256=" — normaliza.
  const received = signature.startsWith('sha256=') ? signature.slice(7) : signature;
  if (computed.length !== received.length) return false;
  try {
    return timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(received, 'hex'));
  } catch {
    return false;
  }
}

interface RecordResult {
  /** false quando o eventId já tinha sido recebido — pulamos reprocessar. */
  isNew: boolean;
  rowId: number;
}

export async function recordEvent(ev: AbacateWebhookEvent, rawBody: string): Promise<RecordResult> {
  try {
    const row = await prisma.billingWebhookEvent.create({
      data: {
        provider: 'abacatepay',
        eventId: ev.id,
        eventType: ev.event,
        payloadJson: rawBody,
      },
      select: { id: true },
    });
    return { isNew: true, rowId: row.id };
  } catch (err) {
    // Unique violation = retry de evento já visto.
    const existing = await prisma.billingWebhookEvent.findUnique({
      where: { eventId: ev.id },
      select: { id: true },
    });
    if (existing) return { isNew: false, rowId: existing.id };
    throw err;
  }
}

/**
 * Resolve qual WorkspaceSubscription o evento se refere. Estratégia:
 *   1. `pendingAbacateSubscriptionId` — match exato do checkout em curso
 *   2. `abacateSubscriptionId` — assinatura já promovida (renovação, etc.)
 *   3. `externalId="ws-<id>"` — fallback baseado no que enviamos
 *
 * Retorna null quando não há match — o evento é logado mas ignorado.
 */
async function findSubscriptionForEvent(
  data: unknown,
): Promise<{ workspaceId: number; subId: number; pendingPlanId: number | null } | null> {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;

  const subId = typeof d.id === 'string' ? d.id : null;
  if (subId) {
    const byPending = await prisma.workspaceSubscription.findFirst({
      where: { pendingAbacateSubscriptionId: subId },
      select: { id: true, workspaceId: true, pendingPlanId: true },
    });
    if (byPending) return { ...byPending, subId: byPending.id };

    const byActive = await prisma.workspaceSubscription.findFirst({
      where: { abacateSubscriptionId: subId },
      select: { id: true, workspaceId: true, pendingPlanId: true },
    });
    if (byActive) return { ...byActive, subId: byActive.id };
  }

  const externalId = typeof d.externalId === 'string' ? d.externalId : null;
  if (externalId && externalId.startsWith('ws-')) {
    const wid = Number.parseInt(externalId.slice(3), 10);
    if (Number.isFinite(wid)) {
      const found = await prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
        select: { id: true, workspaceId: true, pendingPlanId: true },
      });
      if (found) return { ...found, subId: found.id };
    }
  }
  return null;
}

function extractDateField(data: unknown, key: string): Date | null {
  if (!data || typeof data !== 'object') return null;
  const v = (data as Record<string, unknown>)[key];
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
}

function extractSubId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const v = (data as Record<string, unknown>).id;
  return typeof v === 'string' ? v : null;
}

/**
 * Aplica o efeito do evento na nossa tabela. Retorna mensagem curta
 * que vai no campo `processedAt`/`error` do log.
 */
/**
 * Trata `checkout.completed` no modelo "sCenter owns the ledger":
 *   1. Acha Invoice pelo externalId (publicId) ou gatewayChargeId
 *   2. Marca como paid + paidAt
 *   3. Promove subscription: planId = invoice.planId, status=active,
 *      currentPeriodEnd = invoice.periodEnd, limpa pending/trial
 */
async function processCheckoutCompleted(data: unknown): Promise<string> {
  if (!data || typeof data !== 'object') return 'no data';
  const d = data as Record<string, unknown>;
  const billId = typeof d.id === 'string' ? d.id : null;
  const externalId = typeof d.externalId === 'string' ? d.externalId : null;

  // Match: prioriza externalId (= invoice.publicId).
  let invoice = null;
  if (externalId) {
    invoice = await prisma.invoice.findUnique({ where: { publicId: externalId } });
  }
  if (!invoice && billId) {
    invoice = await prisma.invoice.findFirst({ where: { gatewayChargeId: billId } });
  }
  if (!invoice) return `invoice not found (externalId=${externalId}, billId=${billId})`;

  // Idempotência — se já está paga, não reprocessa.
  if (invoice.status === 'paid') return `invoice ${invoice.publicId} already paid`;

  await prisma.$transaction([
    prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: 'paid',
        paidAt: new Date(),
        gatewayChargeId: billId ?? invoice.gatewayChargeId,
      },
    }),
    prisma.workspaceSubscription.update({
      where: { id: invoice.subscriptionId },
      data: {
        planId: invoice.planId,
        status: 'active',
        currentPeriodEnd: invoice.periodEnd,
        pendingPlanId: null,
        pendingAbacateSubscriptionId: null,
        trialEndsAt: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
      },
    }),
  ]);
  await invalidateEntitlements(invoice.workspaceId);
  return `invoice ${invoice.publicId} paid · plan promoted to ${invoice.planId}`;
}

export async function processEvent(ev: AbacateWebhookEvent): Promise<string> {
  const type: AbacateWebhookEventType = ev.event;

  // Checkout one-off — modelo principal de cobrança.
  if (type === 'checkout.completed') {
    return processCheckoutCompleted(ev.data);
  }

  // Eventos de assinatura → atualizam WorkspaceSubscription.
  if (
    type === 'subscription.completed' ||
    type === 'subscription.renewed' ||
    type === 'subscription.cancelled' ||
    type === 'subscription.trial_started'
  ) {
    const match = await findSubscriptionForEvent(ev.data);
    if (!match) return `subscription not found for event ${type}`;

    const abacateSubId = extractSubId(ev.data);
    const periodEnd = extractDateField(ev.data, 'nextBillingAt');
    const trialEnd = extractDateField(ev.data, 'trialEndsAt');

    if (type === 'subscription.completed') {
      // Payment-first: promove pendingPlanId → planId só agora. Se não
      // havia plano pendente (ex.: webhook duplicado, ou checkout via
      // painel externo), preserva o planId atual e só atualiza status.
      await prisma.workspaceSubscription.update({
        where: { id: match.subId },
        data: {
          ...(match.pendingPlanId != null ? { planId: match.pendingPlanId } : {}),
          status: 'active',
          ...(abacateSubId ? { abacateSubscriptionId: abacateSubId } : {}),
          ...(periodEnd ? { currentPeriodEnd: periodEnd } : {}),
          cancelAtPeriodEnd: false,
          canceledAt: null,
          // Limpa o slot pendente — checkout consumido.
          pendingPlanId: null,
          pendingAbacateSubscriptionId: null,
          trialEndsAt: null,
        },
      });
      await invalidateEntitlements(match.workspaceId);
      return match.pendingPlanId != null
        ? `activated (planId promoted to ${match.pendingPlanId})`
        : 'activated';
    }

    if (type === 'subscription.renewed') {
      await prisma.workspaceSubscription.update({
        where: { id: match.subId },
        data: {
          status: 'active',
          ...(periodEnd ? { currentPeriodEnd: periodEnd } : {}),
        },
      });
      await invalidateEntitlements(match.workspaceId);
      return 'renewed';
    }

    if (type === 'subscription.cancelled') {
      // Cancelamento: marca o flag, NÃO downgrada planId imediatamente
      // — o user continua com o plano até `currentPeriodEnd`. Um job
      // futuro pode varrer e downgradar quando o período expirar.
      // Limpa pending também (cancelar antes do completed é válido).
      await prisma.workspaceSubscription.update({
        where: { id: match.subId },
        data: {
          status: 'canceled',
          canceledAt: new Date(),
          cancelAtPeriodEnd: true,
          pendingPlanId: null,
          pendingAbacateSubscriptionId: null,
        },
      });
      await invalidateEntitlements(match.workspaceId);
      return 'cancelled';
    }

    if (type === 'subscription.trial_started') {
      // Trial nativo do AbacatePay (caso vc configure trialDays no
      // produto). Não muda planId — payment-first. Só registra o
      // estado pra UI mostrar "em trial".
      await prisma.workspaceSubscription.update({
        where: { id: match.subId },
        data: {
          status: 'trialing',
          ...(trialEnd ? { trialEndsAt: trialEnd } : {}),
        },
      });
      await invalidateEntitlements(match.workspaceId);
      return 'trialing';
    }
  }

  // Eventos de PIX one-shot — só logamos por enquanto; o fluxo
  // transparente fica gated atrás de uma feature futura.
  if (type === 'transparent.completed') {
    return 'logged (transparent one-shot, no action)';
  }

  return `noop (unhandled type: ${type})`;
}
