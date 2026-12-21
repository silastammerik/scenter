/**
 * Registry de gateways + roteamento por moeda.
 *
 * Roteamento (coexistência): BRL → AbacatePay; USD → Stripe. A moeda é
 * decidida a partir do locale/region do usuário (ver rota de checkout).
 *
 * O Stripe é registrado na Fase 3; até lá `getGateway('stripe')` lança.
 */

import { abacatePayGateway } from './abacatepay/adapter';
import { stripeGateway } from './stripe/adapter';
import type { GatewayProvider, PaymentGateway, SupportedCurrency } from './types';

const registry: Partial<Record<GatewayProvider, PaymentGateway>> = {
  abacatepay: abacatePayGateway,
  stripe: stripeGateway,
};

/** Registra um gateway (usado pelos adapters ao serem adicionados). */
export function registerGateway(gateway: PaymentGateway): void {
  registry[gateway.provider] = gateway;
}

export function getGateway(provider: GatewayProvider): PaymentGateway {
  const g = registry[provider];
  if (!g) throw new Error(`gateway '${provider}' não disponível`);
  return g;
}

/** BRL → AbacatePay; USD (e qualquer outra) → Stripe. */
export function providerForCurrency(currency: SupportedCurrency): GatewayProvider {
  return currency === 'BRL' ? 'abacatepay' : 'stripe';
}

/** Moeda canônica de cada gateway. */
export function currencyForProvider(provider: GatewayProvider): SupportedCurrency {
  return provider === 'abacatepay' ? 'BRL' : 'USD';
}
