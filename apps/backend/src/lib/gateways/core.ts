/**
 * Efeitos de billing no nosso ledger — compartilhados por TODOS os
 * gateways. Os adapters (AbacatePay, Stripe) traduzem seus webhooks em
 * `NeutralBillingEvent`; `applyBillingEvent` aplica o efeito aqui, de
 * forma idêntica independente do gateway de origem.
 *
 * Modelo payment-first (igual ao legado AbacatePay):
 *   • activated → promove `pendingPlanId → planId`, status=active,
 *     estende período, grava ref da subscription, cria Invoice paga.
 *   • renewed   → estende período + cria Invoice paga da renovação.
 *   • canceled  → soft-cancel (mantém plano até `currentPeriodEnd`).
 *   • trialing  → marca trial nativo do gateway.
 *
 * Idempotência por evento é garantida no receiver (BillingWebhookEvent
 * com `eventId` único) — cada evento gera no máximo 1 Invoice.
 */

import { randomInt } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';
import { invalidate as invalidateEntitlements } from '@/lib/entitlements';
import type { GatewayProvider, NeutralBillingEvent, SupportedCurrency } from './types';

/**
 * Gera um número humano de 8 dígitos único pra fatura (10000000–99999999).
 * `randomInt` é CSPRNG. Retry em colisão (90M combinações → colisão rara).
 */
export async function generateInvoiceNumber(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const number = String(randomInt(10_000_000, 100_000_000));
    const exists = await prisma.invoice.findUnique({ where: { number }, select: { id: true } });
    if (!exists) return number;
  }
  throw new Error('não foi possível gerar número de fatura único');
}

/** Moeda default por gateway (usada quando a Invoice não traz uma). */
const CURRENCY_BY_PROVIDER: Record<GatewayProvider, SupportedCurrency> = {
  abacatepay: 'BRL',
  stripe: 'USD',
};

interface RecordResult {
  /** false quando o eventId já tinha sido recebido — pula reprocessar. */
  isNew: boolean;
  rowId: number;
}

/**
 * Persiste o evento recebido em `BillingWebhookEvent` (idempotência por
 * `eventId` único). Genérico por gateway — usado por todos os adapters.
 */
export async function recordEvent(args: {
  provider: GatewayProvider;
  eventId: string;
  eventType: string;
  rawBody: string;
}): Promise<RecordResult> {
  try {
    const row = await prisma.billingWebhookEvent.create({
      data: {
        provider: args.provider,
        eventId: args.eventId,
        eventType: args.eventType,
        payloadJson: args.rawBody,
      },
      select: { id: true },
    });
    return { isNew: true, rowId: row.id };
  } catch {
    const existing = await prisma.billingWebhookEvent.findUnique({
      where: { eventId: args.eventId },
      select: { id: true },
    });
    if (existing) return { isNew: false, rowId: existing.id };
    throw new Error('recordEvent failed to create or find event');
  }
}

/** Marca um evento como processado (ou com erro) no log. */
export async function markEventProcessed(rowId: number, error: string | null): Promise<void> {
  await prisma.billingWebhookEvent.update({
    where: { id: rowId },
    data: { processedAt: new Date(), error },
  });
}

export type SubMatch = {
  workspaceId: number;
  subId: number;
  planId: number;
  pendingPlanId: number | null;
};

const SUB_SELECT = {
  id: true,
  workspaceId: true,
  planId: true,
  pendingPlanId: true,
} as const;

/** Coluna que guarda a subscription pendente (durante checkout) por gateway. */
function pendingCol(provider: GatewayProvider): 'pendingAbacateSubscriptionId' | 'pendingStripeSubscriptionId' {
  return provider === 'stripe' ? 'pendingStripeSubscriptionId' : 'pendingAbacateSubscriptionId';
}

/** Coluna que guarda a subscription já promovida por gateway. */
function activeCol(provider: GatewayProvider): 'abacateSubscriptionId' | 'stripeSubscriptionId' {
  return provider === 'stripe' ? 'stripeSubscriptionId' : 'abacateSubscriptionId';
}

/** Coluna do customer por gateway. */
function customerCol(provider: GatewayProvider): 'abacateCustomerId' | 'stripeCustomerId' {
  return provider === 'stripe' ? 'stripeCustomerId' : 'abacateCustomerId';
}

/**
 * Resolve qual WorkspaceSubscription o evento se refere. Estratégia
 * (igual à legada do AbacatePay, generalizada por gateway):
 *   1. ref pendente (checkout em curso)
 *   2. ref ativa (subscription já promovida)
 *   3. externalRef "ws-<id>" (fallback pelo que enviamos)
 */
export async function resolveSubscription(
  provider: GatewayProvider,
  args: { gatewaySubscriptionId?: string | null; customerId?: string | null; externalRef?: string | null },
): Promise<SubMatch | null> {
  const subId = args.gatewaySubscriptionId ?? null;
  if (subId) {
    const byPending = await prisma.workspaceSubscription.findFirst({
      where: { [pendingCol(provider)]: subId },
      select: SUB_SELECT,
    });
    if (byPending) return { ...byPending, subId: byPending.id };

    const byActive = await prisma.workspaceSubscription.findFirst({
      where: { [activeCol(provider)]: subId },
      select: SUB_SELECT,
    });
    if (byActive) return { ...byActive, subId: byActive.id };
  }

  const ext = args.externalRef ?? null;
  // Match por externalRef "ws-<id>" ANTES do customer: é o vínculo mais
  // forte na ativação do Stripe (client_reference_id).
  if (ext && ext.startsWith('ws-')) {
    const wid = Number.parseInt(ext.slice(3), 10);
    if (Number.isFinite(wid)) {
      const found = await prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
        select: SUB_SELECT,
      });
      if (found) return { ...found, subId: found.id };
    }
  }

  const cust = args.customerId ?? null;
  if (cust) {
    const byCustomer = await prisma.workspaceSubscription.findFirst({
      where: { [customerCol(provider)]: cust },
      select: SUB_SELECT,
    });
    if (byCustomer) return { ...byCustomer, subId: byCustomer.id };
  }

  return null;
}

/** Mantém os campos legados `Workspace.plan` + `serverLimit` em dia. */
async function legacyWorkspacePlanOps(
  planId: number,
  workspaceId: number,
): Promise<Prisma.PrismaPromise<unknown>[]> {
  const plan = await prisma.plan.findUnique({
    where: { id: planId },
    select: { code: true, maxServers: true },
  });
  if (!plan) return [];
  return [
    prisma.workspace.update({
      where: { id: workspaceId },
      data: { plan: plan.code, serverLimit: plan.maxServers },
    }),
  ];
}

/**
 * Cria uma Invoice `paid` no ledger local a partir de um evento de
 * assinatura (activated/renewed/payment). O período vai de agora até
 * `periodEnd` (ou +1 mês se ausente).
 */
export async function createPaidInvoice(args: {
  provider: GatewayProvider;
  workspaceId: number;
  subscriptionId: number;
  planId: number;
  gatewayChargeId: string | null;
  periodEnd: Date | null;
  /** Override do valor; default = `Plan.monthlyPriceCents`. */
  amountCents?: number;
  /** Override da moeda; default por gateway. */
  currency?: SupportedCurrency;
}): Promise<void> {
  const plan = await prisma.plan.findUnique({
    where: { id: args.planId },
    select: { name: true, monthlyPriceCents: true },
  });
  if (!plan) return;
  const now = new Date();
  const periodEnd = args.periodEnd ?? new Date(new Date(now).setMonth(now.getMonth() + 1));
  const number = await generateInvoiceNumber();
  await prisma.invoice.create({
    data: {
      number,
      workspaceId: args.workspaceId,
      subscriptionId: args.subscriptionId,
      planId: args.planId,
      periodStart: now,
      periodEnd,
      status: 'paid',
      paidAt: now,
      amountCents: args.amountCents ?? plan.monthlyPriceCents,
      currency: args.currency ?? CURRENCY_BY_PROVIDER[args.provider],
      dueDate: now,
      description: `${plan.name} · assinatura`,
      gatewayProvider: args.provider,
      gatewayChargeId: args.gatewayChargeId,
    },
  });
}

/**
 * Ativa a assinatura após a 1ª confirmação de pagamento. Promove o
 * `pendingPlanId` (payment-first), grava a ref ativa do gateway, estende
 * o período, registra `activeProvider`, sincroniza campos legados e cria
 * a 1ª Invoice paga.
 */
export async function activateSubscription(args: {
  provider: GatewayProvider;
  match: SubMatch;
  gatewaySubscriptionId: string | null;
  gatewayChargeId: string | null;
  periodEnd: Date | null;
  amountCents?: number;
  currency?: SupportedCurrency;
  /**
   * Cria a 1ª Invoice paga junto da ativação. true no AbacatePay (que
   * agrupa pagamento+ativação); false no Stripe (a Invoice vem depois do
   * `invoice.paid` → payment.succeeded). Default true.
   */
  withInvoice?: boolean;
}): Promise<string> {
  const { provider, match } = args;
  const targetPlanId = match.pendingPlanId ?? match.planId;

  await prisma.$transaction([
    prisma.workspaceSubscription.update({
      where: { id: match.subId },
      data: {
        ...(match.pendingPlanId != null ? { planId: match.pendingPlanId } : {}),
        status: 'active',
        activeProvider: provider,
        ...(args.gatewaySubscriptionId
          ? { [activeCol(provider)]: args.gatewaySubscriptionId }
          : {}),
        ...(args.periodEnd ? { currentPeriodEnd: args.periodEnd } : {}),
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        [pendingCol(provider)]: null,
        trialEndsAt: null,
      },
    }),
    ...(await legacyWorkspacePlanOps(targetPlanId, match.workspaceId)),
  ]);

  if (args.withInvoice !== false) {
    await createPaidInvoice({
      provider,
      workspaceId: match.workspaceId,
      subscriptionId: match.subId,
      planId: targetPlanId,
      gatewayChargeId: args.gatewayChargeId ?? args.gatewaySubscriptionId ?? null,
      periodEnd: args.periodEnd,
      amountCents: args.amountCents,
      currency: args.currency,
    });
  }
  await invalidateEntitlements(match.workspaceId);
  return match.pendingPlanId != null
    ? `activated (planId promoted to ${match.pendingPlanId})`
    : 'activated';
}

/** Renovação mensal automática — estende período + cria Invoice paga. */
export async function renewSubscription(args: {
  provider: GatewayProvider;
  match: SubMatch;
  gatewayChargeId: string | null;
  periodEnd: Date | null;
  amountCents?: number;
  currency?: SupportedCurrency;
}): Promise<string> {
  const { provider, match } = args;
  await prisma.workspaceSubscription.update({
    where: { id: match.subId },
    data: {
      status: 'active',
      ...(args.periodEnd ? { currentPeriodEnd: args.periodEnd } : {}),
    },
  });
  await createPaidInvoice({
    provider,
    workspaceId: match.workspaceId,
    subscriptionId: match.subId,
    planId: match.planId,
    gatewayChargeId: args.gatewayChargeId,
    periodEnd: args.periodEnd,
    amountCents: args.amountCents,
    currency: args.currency,
  });
  await invalidateEntitlements(match.workspaceId);
  return 'renewed';
}

/**
 * Cancelamento vindo do gateway. Respeita o período pago: se
 * `currentPeriodEnd` ainda está no futuro, mantém `status='active'` +
 * `cancelAtPeriodEnd=true` (o usuário fica com o que pagou até vencer; o
 * sweep rebaixa depois). Se já venceu/sem período, `status='canceled'`
 * (downgrade imediato via entitlements). NÃO mexe em planId aqui.
 */
export async function cancelSubscriptionEffect(provider: GatewayProvider, match: SubMatch): Promise<string> {
  const now = new Date();
  const cur = await prisma.workspaceSubscription.findUnique({
    where: { id: match.subId },
    select: { currentPeriodEnd: true },
  });
  const keepUntilPeriodEnd = !!cur?.currentPeriodEnd && cur.currentPeriodEnd.getTime() > now.getTime();
  await prisma.workspaceSubscription.update({
    where: { id: match.subId },
    data: {
      status: keepUntilPeriodEnd ? 'active' : 'canceled',
      canceledAt: now,
      cancelAtPeriodEnd: true,
      pendingPlanId: null,
      [pendingCol(provider)]: null,
    },
  });
  await invalidateEntitlements(match.workspaceId);
  return keepUntilPeriodEnd ? 'cancel scheduled (period end)' : 'cancelled';
}

/** Trial nativo do gateway — só registra estado, não muda planId. */
export async function markTrialing(match: SubMatch, trialEndsAt: Date | null): Promise<string> {
  await prisma.workspaceSubscription.update({
    where: { id: match.subId },
    data: {
      status: 'trialing',
      ...(trialEndsAt ? { trialEndsAt } : {}),
    },
  });
  await invalidateEntitlements(match.workspaceId);
  return 'trialing';
}

/**
 * Aplica um evento neutro de billing. Ponto único de entrada usado pelo
 * receiver de webhook (após o adapter verificar + normalizar).
 */
export async function applyBillingEvent(ev: NeutralBillingEvent): Promise<string> {
  if (ev.type === 'unknown') return `noop (unhandled type: ${ev.rawType})`;

  const match = await resolveSubscription(ev.provider, {
    gatewaySubscriptionId: ev.gatewaySubscriptionId,
    customerId: ev.customerId,
    externalRef: ev.externalRef,
  });
  if (!match) return `noop: subscription not found for event ${ev.rawType}`;

  switch (ev.type) {
    case 'subscription.activated':
      return activateSubscription({
        provider: ev.provider,
        match,
        gatewaySubscriptionId: ev.gatewaySubscriptionId ?? null,
        gatewayChargeId: ev.gatewayChargeId ?? null,
        periodEnd: ev.periodEnd ?? null,
        amountCents: ev.amountCents ?? undefined,
        currency: ev.currency ?? undefined,
        withInvoice: ev.withInvoice,
      });
    case 'subscription.renewed':
    case 'payment.succeeded':
      return renewSubscription({
        provider: ev.provider,
        match,
        gatewayChargeId: ev.gatewayChargeId ?? null,
        periodEnd: ev.periodEnd ?? null,
        amountCents: ev.amountCents ?? undefined,
        currency: ev.currency ?? undefined,
      });
    case 'subscription.canceled':
      return cancelSubscriptionEffect(ev.provider, match);
    case 'subscription.trialing':
      return markTrialing(match, ev.trialEndsAt ?? null);
    default:
      return `noop (unhandled type: ${ev.rawType})`;
  }
}
