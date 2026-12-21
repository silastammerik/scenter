/**
 * Adapter Stripe — implementa `PaymentGateway` (USD/cartão internacional).
 *
 * Modelo de assinatura padrão do Stripe:
 *   • createSubscriptionCheckout → Checkout Session (mode=subscription).
 *     A subscription real só existe após o pagamento; por isso o vínculo
 *     na ativação é o `client_reference_id = "ws-<id>"`.
 *   • Webhook:
 *       checkout.session.completed   → ativa (promove plano), grava sub +
 *                                       customer; SEM Invoice (vem do invoice.paid)
 *       invoice.paid                 → payment.succeeded (cria Invoice paga,
 *                                       estende período) — cobre 1º pagamento e renovações
 *       customer.subscription.deleted→ cancela (soft)
 */

import type Stripe from 'stripe';
import { withStripe, getStripeWebhookContext } from './client';
import { applyBillingEvent, markEventProcessed, recordEvent } from '../core';
import type {
  CheckoutResult,
  CreateCheckoutInput,
  EnsureCustomerInput,
  EnsurePriceInput,
  NeutralBillingEvent,
  PaymentGateway,
  WebhookRequest,
  WebhookResult,
} from '../types';

function header(headers: WebhookRequest['headers'], name: string): string {
  const v = headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0] ?? '';
  return typeof v === 'string' ? v : '';
}

/** Stripe devolve refs ora como string (id), ora como objeto expandido. */
function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === 'string' ? ref : ref.id;
}

function appendQuery(url: string, key: string, value: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${key}=${value}`;
}

/** Mapeia um evento Stripe → evento neutro de billing. */
function mapStripeEvent(event: Stripe.Event): NeutralBillingEvent {
  const base = {
    provider: 'stripe' as const,
    eventId: event.id,
    rawType: event.type,
  };

  switch (event.type) {
    case 'checkout.session.completed': {
      const s = event.data.object as Stripe.Checkout.Session;
      // Só assinaturas — pagamentos avulsos não promovem plano.
      if (s.mode !== 'subscription') {
        return { ...base, type: 'unknown' };
      }
      return {
        ...base,
        type: 'subscription.activated',
        gatewaySubscriptionId: idOf(s.subscription),
        customerId: idOf(s.customer),
        externalRef: s.client_reference_id ?? null,
        withInvoice: false, // a Invoice vem do invoice.paid
        periodEnd: null,
      };
    }
    case 'invoice.paid':
    case 'invoice.payment_succeeded': {
      const inv = event.data.object as Stripe.Invoice;
      const line = inv.lines?.data?.[0];
      const periodEndSec = line?.period?.end ?? inv.period_end ?? null;
      return {
        ...base,
        type: 'payment.succeeded',
        gatewaySubscriptionId: idOf(
          (inv as unknown as { subscription?: string | { id: string } }).subscription,
        ),
        customerId: idOf(inv.customer),
        gatewayChargeId: inv.id ?? null,
        amountCents: inv.amount_paid ?? null,
        currency: 'USD',
        periodEnd: periodEndSec ? new Date(periodEndSec * 1000) : null,
      };
    }
    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription;
      return {
        ...base,
        type: 'subscription.canceled',
        gatewaySubscriptionId: sub.id,
        customerId: idOf(sub.customer),
      };
    }
    default:
      return { ...base, type: 'unknown' };
  }
}

export const stripeGateway: PaymentGateway = {
  provider: 'stripe',
  currency: 'USD',

  async ensureCustomer(input: EnsureCustomerInput): Promise<string> {
    const c = await withStripe(
      'customers.create',
      (s) =>
        s.customers.create({
          email: input.email,
          name: input.name ?? undefined,
          metadata: { workspaceId: String(input.workspaceId) },
        }),
      { workspaceId: input.workspaceId },
    );
    return c.id;
  },

  async ensurePrice(input: EnsurePriceInput): Promise<string> {
    // Stripe separa Product (catálogo) de Price (valor recorrente).
    const price = await withStripe('prices.create', async (s) => {
      const product = await s.products.create({ name: input.planName });
      return s.prices.create({
        product: product.id,
        unit_amount: input.amountCents,
        currency: 'usd',
        recurring: { interval: 'month' },
        metadata: { planCode: input.planCode },
      });
    });
    return price.id;
  },

  async createSubscriptionCheckout(input: CreateCheckoutInput): Promise<CheckoutResult> {
    const base = input.returnUrl ?? process.env.PUBLIC_APP_URL ?? 'https://scenter.cloud/billing';
    const session = await withStripe(
      'checkout.sessions.create',
      (s) =>
        s.checkout.sessions.create({
          mode: 'subscription',
          customer: input.customerId,
          line_items: [{ price: input.priceId, quantity: 1 }],
          success_url: appendQuery(base, 'checkout', 'success'),
          cancel_url: appendQuery(base, 'checkout', 'cancel'),
          client_reference_id: `ws-${input.workspaceId}`,
          subscription_data: {
            metadata: { workspaceId: String(input.workspaceId), planCode: input.planCode },
          },
          metadata: { workspaceId: String(input.workspaceId), planCode: input.planCode },
        }),
      { workspaceId: input.workspaceId },
    );
    return {
      url: session.url ?? base,
      // Na criação ainda não há subscription; guardamos o id da sessão pra
      // rastreio. O match na ativação é via client_reference_id.
      gatewaySubscriptionId: session.id,
    };
  },

  async cancelSubscription(
    gatewaySubscriptionId: string,
    opts?: { atPeriodEnd?: boolean },
  ): Promise<void> {
    if (opts?.atPeriodEnd) {
      // Cancela só a renovação; o Stripe emite customer.subscription.deleted
      // quando o período vence.
      await withStripe('subscriptions.update', (s) =>
        s.subscriptions.update(gatewaySubscriptionId, { cancel_at_period_end: true }),
      );
      return;
    }
    await withStripe('subscriptions.cancel', (s) => s.subscriptions.cancel(gatewaySubscriptionId));
  },

  async handleWebhook(req: WebhookRequest): Promise<WebhookResult> {
    const ctx = await getStripeWebhookContext();
    if (!ctx) return { status: 503, body: { error: 'stripe billing inactive' } };

    const sig = header(req.headers, 'stripe-signature');
    let event: Stripe.Event;
    try {
      event = ctx.stripe.webhooks.constructEvent(req.rawBody, sig, ctx.secret);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[stripe.webhook] assinatura rejeitada:', msg);
      return { status: 401, body: { error: 'invalid signature' } };
    }

    const { isNew, rowId } = await recordEvent({
      provider: 'stripe',
      eventId: event.id,
      eventType: event.type,
      rawBody: req.rawBody,
    });
    if (!isNew) return { status: 200, body: { ok: true, idempotent: true } };

    try {
      const neutral = mapStripeEvent(event);
      const msg = await applyBillingEvent(neutral);
      await markEventProcessed(rowId, msg.startsWith('noop') ? msg : null);
      return { status: 200, body: { ok: true, result: msg } };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await markEventProcessed(rowId, msg);
      return { status: 500, body: { error: 'processing failed', detail: msg } };
    }
  },
};
