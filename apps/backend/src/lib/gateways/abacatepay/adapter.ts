/**
 * Adapter AbacatePay — implementa `PaymentGateway`.
 *
 * Outbound (customer/produto/checkout/cancel) embrulha o client v2.
 * Webhook: verificação em 2 camadas → registro → efeitos. Eventos de
 * assinatura são normalizados pra `NeutralBillingEvent` e aplicados via
 * `core.applyBillingEvent`; `checkout.completed` (modelo "sCenter owns
 * the ledger") tem tratamento próprio porque casa por Invoice, não por
 * subscription.
 */

import { prisma } from '@/lib/prisma';
import { invalidate as invalidateEntitlements } from '@/lib/entitlements';
import { abacate, getWebhookSecret } from './client';
import {
  extractDateField,
  extractStr,
  safeStrEqual,
  unwrap,
  verifyHmac,
} from './webhook';
import { applyBillingEvent, markEventProcessed, recordEvent } from '../core';
import type {
  CheckoutResult,
  CreateCheckoutInput,
  EnsureCustomerInput,
  EnsurePriceInput,
  NeutralBillingEvent,
  NeutralEventType,
  PaymentGateway,
  WebhookRequest,
  WebhookResult,
} from '../types';

function header(headers: WebhookRequest['headers'], name: string): string {
  const v = headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0] ?? '';
  return typeof v === 'string' ? v : '';
}

/** Mapeia o tipo do AbacatePay → tipo neutro. */
function mapEventType(abacateType: string): NeutralEventType {
  switch (abacateType) {
    case 'subscription.completed':
      return 'subscription.activated';
    case 'subscription.renewed':
      return 'subscription.renewed';
    case 'subscription.cancelled':
      return 'subscription.canceled';
    case 'subscription.trial_started':
      return 'subscription.trialing';
    default:
      return 'unknown';
  }
}

/**
 * `checkout.completed` no modelo "sCenter owns the ledger": acha a
 * Invoice pelo externalId (publicId)/gatewayChargeId, marca paga e
 * promove a subscription. Mantido idêntico ao legado.
 */
async function processCheckoutCompleted(data: unknown): Promise<string> {
  if (!data || typeof data !== 'object') return 'no data';
  const c = unwrap(data, 'checkout') as Record<string, unknown>;
  const billId = typeof c.id === 'string' ? c.id : null;
  const externalId = typeof c.externalId === 'string' ? c.externalId : null;
  const meta = c.metadata && typeof c.metadata === 'object' ? (c.metadata as Record<string, unknown>) : {};
  const metaInvoiceId = typeof meta.invoiceId === 'string' ? meta.invoiceId : null;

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
  if (invoice.status === 'paid') return `invoice ${invoice.publicId} already paid`;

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
        activeProvider: 'abacatepay',
        currentPeriodEnd: invoice.periodEnd,
        pendingPlanId: null,
        pendingAbacateSubscriptionId: null,
        trialEndsAt: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
      },
    }),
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

/** Aplica um evento do AbacatePay já verificado/registrado.
 *  Exportado também pra scripts de reprocessamento (replay de webhook). */
export async function processAbacateEvent(eventType: string, data: unknown): Promise<string> {
  if (eventType === 'checkout.completed') {
    return processCheckoutCompleted(data);
  }

  const neutralType = mapEventType(eventType);
  if (neutralType !== 'unknown') {
    // No payload v2, `subscription` traz o id (subs_...) mas NÃO o externalId;
    // o externalId ("ws-<id>") e o metadata.workspaceId ficam em `checkout`.
    // Por isso o match precisa olhar os dois objetos.
    const subData = unwrap(data, 'subscription');
    const checkout = unwrap(data, 'checkout');
    const meta =
      checkout.metadata && typeof checkout.metadata === 'object'
        ? (checkout.metadata as Record<string, unknown>)
        : {};
    const wsFromMeta = typeof meta.workspaceId === 'string' ? `ws-${meta.workspaceId}` : null;
    const externalRef =
      extractStr(subData, 'externalId') ?? extractStr(checkout, 'externalId') ?? wsFromMeta;
    const subId = extractStr(subData, 'id');
    const event: NeutralBillingEvent = {
      provider: 'abacatepay',
      eventId: '', // já registrado; não usado aqui
      rawType: eventType,
      type: neutralType,
      gatewaySubscriptionId: subId,
      gatewayChargeId: subId ?? extractStr(checkout, 'id'),
      externalRef,
      periodEnd:
        extractDateField(subData, 'nextBillingAt') ?? extractDateField(checkout, 'nextBillingAt'),
      trialEndsAt: extractDateField(subData, 'trialEndsAt'),
    };
    return applyBillingEvent(event);
  }

  if (eventType === 'transparent.completed') {
    return 'logged (transparent one-shot, no action)';
  }
  return `noop (unhandled type: ${eventType})`;
}

export const abacatePayGateway: PaymentGateway = {
  provider: 'abacatepay',
  currency: 'BRL',

  async ensureCustomer(input: EnsureCustomerInput): Promise<string> {
    const c = await abacate.customers.create({
      email: input.email,
      name: input.name ?? undefined,
      metadata: { workspaceId: String(input.workspaceId) },
    });
    return c.id;
  },

  async ensurePrice(input: EnsurePriceInput): Promise<string> {
    const p = await abacate.products.create({
      externalId: `plan-${input.planCode}-${Date.now()}`,
      name: input.planName,
      price: input.amountCents,
      currency: 'BRL',
      cycle: 'MONTHLY',
    });
    return p.id;
  },

  async createSubscriptionCheckout(input: CreateCheckoutInput): Promise<CheckoutResult> {
    const created = await abacate.subscriptions.create({
      items: [{ id: input.priceId, quantity: 1 }],
      customerId: input.customerId,
      methods: input.methods ?? ['CARD'],
      // No AbacatePay: returnUrl = botão "voltar"; completionUrl = redirect
      // APÓS pagamento concluído. Sem completionUrl o cliente fica na tela
      // de confirmação do gateway e não volta pro sCenter.
      returnUrl: input.returnUrl,
      completionUrl: input.returnUrl,
      externalId: `ws-${input.workspaceId}`,
      metadata: {
        workspaceId: String(input.workspaceId),
        planCode: input.planCode,
      },
    });
    return { url: created.url, gatewaySubscriptionId: created.id };
  },

  async cancelSubscription(gatewaySubscriptionId: string): Promise<void> {
    // AbacatePay não tem "cancelar no fim do período" via API — cancelamos
    // a assinatura (para a renovação) e o estado local segura o acesso até
    // currentPeriodEnd quando for cancelamento agendado.
    await abacate.subscriptions.cancel(gatewaySubscriptionId);
  },

  async handleWebhook(req: WebhookRequest): Promise<WebhookResult> {
    const secret = await getWebhookSecret();
    if (!secret) {
      // Gateway off — 503 pra o AbacatePay tentar de novo depois.
      return { status: 503, body: { error: 'billing inactive' } };
    }

    const querySecret = typeof req.query.webhookSecret === 'string' ? req.query.webhookSecret : null;
    const sigHeader =
      header(req.headers, 'x-webhook-signature') ||
      header(req.headers, 'x-abacate-signature') ||
      header(req.headers, 'x-signature') ||
      header(req.headers, 'signature');

    const querySecretOk = safeStrEqual(querySecret, secret);
    const hmacPresent = sigHeader.length > 0;
    const hmacOk = hmacPresent ? verifyHmac(req.rawBody, sigHeader) : false;

    if (!querySecretOk || (hmacPresent && !hmacOk)) {
      console.warn(
        '[abacatepay.webhook] assinatura rejeitada',
        `querySecret=${querySecret ? (querySecretOk ? 'ok' : 'mismatch') : 'absent'}`,
        `hmac=${hmacPresent ? (hmacOk ? 'ok' : 'mismatch') : 'absent'}`,
      );
      return { status: 401, body: { error: 'invalid signature' } };
    }

    let ev: { id?: unknown; event?: unknown; data?: unknown };
    try {
      ev = JSON.parse(req.rawBody);
    } catch {
      return { status: 400, body: { error: 'invalid json' } };
    }
    if (!ev || typeof ev.id !== 'string' || typeof ev.event !== 'string') {
      return { status: 400, body: { error: 'missing id/event' } };
    }

    const { isNew, rowId } = await recordEvent({
      provider: 'abacatepay',
      eventId: ev.id,
      eventType: ev.event,
      rawBody: req.rawBody,
    });
    if (!isNew) return { status: 200, body: { ok: true, idempotent: true } };

    try {
      const msg = await processAbacateEvent(ev.event, ev.data);
      await markEventProcessed(rowId, msg.startsWith('noop') ? msg : null);
      return { status: 200, body: { ok: true, result: msg } };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await markEventProcessed(rowId, msg);
      return { status: 500, body: { error: 'processing failed', detail: msg } };
    }
  },
};
