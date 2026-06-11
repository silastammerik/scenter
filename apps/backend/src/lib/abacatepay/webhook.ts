/**
 * Verificação + processamento de webhooks do AbacatePay.
 *
 * Fluxo:
 *   1. Verificação em 2 camadas (no receiver): query secret
 *      (`?webhookSecret=`, autenticação) + `verifyHmac` do header
 *      `X-Webhook-Signature` (integridade, base64/chave pública global).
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
 * Chave PÚBLICA global do AbacatePay usada como segredo do HMAC de
 * integridade. NÃO é o `webhookSecret` por-webhook — é uma constante
 * publicada na doc oficial, igual pra todos os integradores. Por ser
 * pública, o HMAC sozinho só garante *integridade* do corpo, não
 * autenticidade; a autenticidade vem da camada 1 (query-string secret).
 *
 * Fonte: https://docs.abacatepay.com/pages/webhooks (exemplo Node.js).
 */
export const ABACATEPAY_PUBLIC_KEY =
  't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9';

/** Comparação timing-safe de duas strings (camada 1 — query secret). */
export function safeStrEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  try {
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/**
 * Camada 2 — integridade do corpo. Recalcula
 * `base64(HMAC-SHA256(rawBody, ABACATEPAY_PUBLIC_KEY))` e compara
 * (timing-safe) com o header `X-Webhook-Signature`. O header pode vir
 * com prefixo "sha256=" em alguns ambientes — normaliza.
 */
export function verifyHmac(rawBody: string, signatureHeader: string): boolean {
  if (!signatureHeader) return false;
  const received = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;
  const computed = createHmac('sha256', ABACATEPAY_PUBLIC_KEY)
    .update(Buffer.from(rawBody, 'utf8'))
    .digest('base64');
  return safeStrEqual(computed, received);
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
/**
 * Desaninha `data[key]` quando o payload v2 encapsula o recurso (ex.:
 * `data.checkout`, `data.subscription`). Retorna o próprio `data` quando
 * não há aninhamento (compat com formato flat de testes/legado).
 */
function unwrap(data: unknown, key: string): Record<string, unknown> {
  if (data && typeof data === 'object') {
    const inner = (data as Record<string, unknown>)[key];
    if (inner && typeof inner === 'object') return inner as Record<string, unknown>;
    return data as Record<string, unknown>;
  }
  return {};
}

type SubMatch = {
  workspaceId: number;
  subId: number;
  planId: number;
  pendingPlanId: number | null;
};

async function findSubscriptionForEvent(data: unknown): Promise<SubMatch | null> {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const sel = { id: true, workspaceId: true, planId: true, pendingPlanId: true } as const;

  const subId = typeof d.id === 'string' ? d.id : null;
  if (subId) {
    const byPending = await prisma.workspaceSubscription.findFirst({
      where: { pendingAbacateSubscriptionId: subId },
      select: sel,
    });
    if (byPending) return { ...byPending, subId: byPending.id };

    const byActive = await prisma.workspaceSubscription.findFirst({
      where: { abacateSubscriptionId: subId },
      select: sel,
    });
    if (byActive) return { ...byActive, subId: byActive.id };
  }

  const externalId = typeof d.externalId === 'string' ? d.externalId : null;
  if (externalId && externalId.startsWith('ws-')) {
    const wid = Number.parseInt(externalId.slice(3), 10);
    if (Number.isFinite(wid)) {
      const found = await prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
        select: sel,
      });
      if (found) return { ...found, subId: found.id };
    }
  }
  return null;
}

/**
 * Cria uma Invoice `paid` no ledger local a partir de um evento de
 * assinatura (completed/renewed). O período vai de agora até
 * `nextBillingAt` (ou +1 mês se ausente). Idempotência por evento já é
 * garantida pelo `recordEvent` — cada evento gera no máximo 1 invoice.
 */
async function createPaidInvoiceForSubscription(args: {
  workspaceId: number;
  subscriptionId: number;
  planId: number;
  gatewayChargeId: string | null;
  periodEnd: Date | null;
}): Promise<void> {
  const plan = await prisma.plan.findUnique({
    where: { id: args.planId },
    select: { name: true, monthlyPriceCents: true },
  });
  if (!plan) return;
  const now = new Date();
  const periodEnd = args.periodEnd ?? new Date(new Date(now).setMonth(now.getMonth() + 1));
  await prisma.invoice.create({
    data: {
      workspaceId: args.workspaceId,
      subscriptionId: args.subscriptionId,
      planId: args.planId,
      periodStart: now,
      periodEnd,
      status: 'paid',
      paidAt: now,
      amountCents: plan.monthlyPriceCents,
      currency: 'BRL',
      dueDate: now,
      description: `${plan.name} · assinatura`,
      gatewayProvider: 'abacatepay',
      gatewayChargeId: args.gatewayChargeId,
    },
  });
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
  // v2 aninha os campos do checkout sob `data.checkout`. Aceitamos o
  // formato flat como fallback (testes locais / payloads legados).
  const c = unwrap(data, 'checkout') as Record<string, unknown>;
  const billId = typeof c.id === 'string' ? c.id : null;
  const externalId = typeof c.externalId === 'string' ? c.externalId : null;
  // metadata.invoiceId é um terceiro caminho de match (redundância).
  const meta = c.metadata && typeof c.metadata === 'object' ? (c.metadata as Record<string, unknown>) : {};
  const metaInvoiceId = typeof meta.invoiceId === 'string' ? meta.invoiceId : null;

  // Match: prioriza externalId (= invoice.publicId).
  let invoice = null;
  if (externalId) {
    invoice = await prisma.invoice.findUnique({ where: { publicId: externalId } });
  }
  if (!invoice && metaInvoiceId) {
    invoice = await prisma.invoice.findUnique({ where: { publicId: metaInvoiceId } });
  }
  if (!invoice && billId) {
    invoice = await prisma.invoice.findFirst({ where: { gatewayChargeId: billId } });
  }
  if (!invoice) {
    return `noop: invoice not found (externalId=${externalId}, billId=${billId})`;
  }

  // Idempotência — se já está paga, não reprocessa.
  if (invoice.status === 'paid') return `invoice ${invoice.publicId} already paid`;

  // Plano alvo — usado também pra manter os campos legados do Workspace
  // (`plan`/`serverLimit`) em dia, como faz o fluxo de trial.
  const plan = await prisma.plan.findUnique({
    where: { id: invoice.planId },
    select: { code: true, maxServers: true },
  });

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
    // Sincroniza os campos legados do Workspace (admin panel / signup).
    ...(plan
      ? [
          prisma.workspace.update({
            where: { id: invoice.workspaceId },
            data: { plan: plan.code, serverLimit: plan.maxServers },
          }),
        ]
      : []),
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
    // v2 aninha sob `data.subscription`; unwrap mantém compat com flat.
    const subData = unwrap(ev.data, 'subscription');
    const match = await findSubscriptionForEvent(subData);
    if (!match) return `noop: subscription not found for event ${type}`;

    const abacateSubId = extractSubId(subData);
    const periodEnd = extractDateField(subData, 'nextBillingAt');
    const trialEnd = extractDateField(subData, 'trialEndsAt');

    if (type === 'subscription.completed') {
      // Payment-first: promove pendingPlanId → planId só agora. Se não
      // havia plano pendente (ex.: webhook duplicado, ou checkout via
      // painel externo), preserva o planId atual e só atualiza status.
      const targetPlanId = match.pendingPlanId ?? match.planId;
      const plan = await prisma.plan.findUnique({
        where: { id: targetPlanId },
        select: { code: true, maxServers: true },
      });
      await prisma.$transaction([
        prisma.workspaceSubscription.update({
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
        }),
        // Sincroniza campos legados do Workspace (admin panel / signup).
        ...(plan
          ? [
              prisma.workspace.update({
                where: { id: match.workspaceId },
                data: { plan: plan.code, serverLimit: plan.maxServers },
              }),
            ]
          : []),
      ]);
      // Ledger: 1ª fatura paga da assinatura.
      await createPaidInvoiceForSubscription({
        workspaceId: match.workspaceId,
        subscriptionId: match.subId,
        planId: targetPlanId,
        gatewayChargeId: abacateSubId,
        periodEnd,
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
      // Ledger: fatura paga da renovação mensal automática.
      await createPaidInvoiceForSubscription({
        workspaceId: match.workspaceId,
        subscriptionId: match.subId,
        planId: match.planId,
        gatewayChargeId: abacateSubId,
        periodEnd,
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
