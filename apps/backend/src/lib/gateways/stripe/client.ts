/**
 * Cliente Stripe — lê apiKey/webhookSecret de `BillingSettings`
 * (provider="stripe"). Quando inativo/sem credencial, lança
 * `BillingNotConfigured`.
 *
 * `withStripe` embrulha cada chamada à API, traduz erros pra
 * `GatewayApiError` e registra a chamada em `BillingGatewayCall` (mesmo
 * log usado pelo AbacatePay — audit/debug unificado).
 */

import Stripe from 'stripe';
import { prisma } from '@/lib/prisma';
import { BillingNotConfigured, GatewayApiError } from '../errors';
import { getGatewaySettings } from '../settings';

let cached: { key: string; client: Stripe } | null = null;

function clientFor(apiKey: string): Stripe {
  if (!cached || cached.key !== apiKey) {
    cached = { key: apiKey, client: new Stripe(apiKey) };
  }
  return cached.client;
}

/** Executa uma chamada Stripe com logging + tradução de erro. */
export async function withStripe<T>(
  op: string,
  fn: (stripe: Stripe) => Promise<T>,
  ctx: { workspaceId?: number } = {},
): Promise<T> {
  const s = await getGatewaySettings('stripe');
  if (!s || !s.active || !s.apiKey) throw new BillingNotConfigured();
  const stripe = clientFor(s.apiKey);

  const start = Date.now();
  let status = 200;
  let error: string | null = null;
  try {
    return await fn(stripe);
  } catch (err) {
    status = err instanceof Stripe.errors.StripeError ? err.statusCode ?? 0 : 0;
    error = err instanceof Error ? err.message : String(err);
    throw new GatewayApiError(status, error, err);
  } finally {
    const durationMs = Date.now() - start;
    void prisma.billingGatewayCall
      .create({
        data: {
          provider: 'stripe',
          method: 'POST',
          path: op,
          status,
          durationMs,
          error,
          workspaceId: ctx.workspaceId ?? null,
        },
      })
      .catch((e) => console.warn('[stripe.client] log call failed:', e));
  }
}

/**
 * Contexto pra verificar webhook: instância Stripe (pra
 * `webhooks.constructEvent`) + signing secret. null quando o gateway
 * Stripe está off/sem credencial — receiver devolve 503.
 */
export async function getStripeWebhookContext(): Promise<{ stripe: Stripe; secret: string } | null> {
  const s = await getGatewaySettings('stripe');
  if (!s || !s.active || !s.apiKey || !s.webhookSecret) return null;
  return { stripe: clientFor(s.apiKey), secret: s.webhookSecret };
}
