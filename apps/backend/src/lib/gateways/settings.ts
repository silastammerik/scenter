/**
 * Acesso às settings de billing por-provider.
 *
 * `BillingSettings` tem uma row por gateway (provider="abacatepay" |
 * "stripe") + uma row provider="_global" que guarda só as configs de
 * trial. Este módulo centraliza as leituras pra ninguém mais precisar
 * saber dessa convenção.
 */

import { prisma } from '@/lib/prisma';
import type { GatewayProvider, SupportedCurrency } from './types';

export const GLOBAL_SETTINGS = '_global';

/** Conjunto de gateways atualmente ativos (kill switch ligado). */
export async function activeProviders(): Promise<Set<GatewayProvider>> {
  const rows = await prisma.billingSettings.findMany({
    where: { provider: { in: ['abacatepay', 'stripe'] }, active: true },
    select: { provider: true },
  });
  return new Set(rows.map((r) => r.provider as GatewayProvider));
}

/** Moedas cujo gateway está ativo (BRL→AbacatePay, USD→Stripe). */
export async function activeCurrencies(): Promise<SupportedCurrency[]> {
  const provs = await activeProviders();
  const out: SupportedCurrency[] = [];
  if (provs.has('abacatepay')) out.push('BRL');
  if (provs.has('stripe')) out.push('USD');
  return out;
}

/**
 * Ajusta uma moeda preferida pelos gateways ativos: devolve a preferida
 * se o gateway dela estiver ativo; senão a primeira moeda ativa
 * (fallback p/ o outro gateway); null se nenhum gateway estiver ativo.
 */
export async function effectiveCurrency(
  preferred: SupportedCurrency,
): Promise<SupportedCurrency | null> {
  const actives = await activeCurrencies();
  if (actives.includes(preferred)) return preferred;
  return actives[0] ?? null;
}

export interface GatewaySettings {
  apiKey: string | null;
  publishableKey: string | null;
  webhookSecret: string | null;
  webhookId: string | null;
  environment: 'dev' | 'live';
  active: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export async function getGatewaySettings(provider: GatewayProvider): Promise<GatewaySettings | null> {
  const row = await prisma.billingSettings.findUnique({ where: { provider } });
  if (!row) return null;
  return {
    apiKey: row.apiKey,
    publishableKey: row.publishableKey,
    webhookSecret: row.webhookSecret,
    webhookId: row.webhookId,
    environment: row.environment === 'live' ? 'live' : 'dev',
    active: row.active,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

export interface TrialSettings {
  trialEnabled: boolean;
  trialDays: number;
}

/**
 * Configs de trial — vivem na row "_global". Fallback pra row
 * "abacatepay" (onde ficavam no modelo singleton legado) pra não perder
 * config existente antes da migração de dados rodar.
 */
export async function getTrialSettings(): Promise<TrialSettings> {
  const [globalRow, legacyRow] = await Promise.all([
    prisma.billingSettings.findUnique({ where: { provider: GLOBAL_SETTINGS } }),
    prisma.billingSettings.findUnique({ where: { provider: 'abacatepay' } }),
  ]);
  const row = globalRow ?? legacyRow;
  return {
    trialEnabled: row?.trialEnabled ?? false,
    trialDays: row?.trialDays ?? 14,
  };
}
