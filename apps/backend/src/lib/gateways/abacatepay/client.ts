/**
 * Cliente HTTP do AbacatePay v2.
 *
 * Lê API key + ambiente do `BillingSettings` (singleton). Quando settings
 * está inativa OU sem apiKey, qualquer chamada lança `BillingNotConfigured`
 * — a UI traduz pra mensagem amigável e bloqueia o botão de checkout.
 *
 * `devMode` (boolean) é injetado em todo POST quando `environment="dev"`
 * — sandbox do AbacatePay aceita pagamentos simulados via
 * `/transparents/simulate-payment`.
 *
 * Erros do gateway viram `AbacateApiError` com status HTTP + mensagem
 * extraída do envelope `{error}`. Timeouts e DNS viram `AbacateApiError`
 * com status 0.
 */

import { prisma } from '@/lib/prisma';
import { BillingNotConfigured, GatewayApiError } from '../errors';
import type {
  AbacateCheckout,
  AbacateCustomer,
  AbacateEnvelope,
  AbacateProduct,
  AbacateSubscription,
  AbacateTransparent,
  AbacateWebhook,
  CreateCheckoutInput,
  CreateCustomerInput,
  CreateProductInput,
  CreateSubscriptionInput,
  CreateTransparentInput,
  RegisterWebhookInput,
} from './types';

const BASE_URL = 'https://api.abacatepay.com/v2';
const DEFAULT_TIMEOUT_MS = 15_000;

// Erros agora vivem em `../errors` (neutros, compartilhados). Re-exporta
// `BillingNotConfigured` pra não quebrar imports legados que puxavam daqui.
// `AbacateApiError` vira subclasse de `GatewayApiError` — preserva o
// `instanceof AbacateApiError` existente enquanto o caminho genérico
// captura `GatewayApiError`.
export { BillingNotConfigured };

export class AbacateApiError extends GatewayApiError {
  constructor(status: number, message: string, payload?: unknown) {
    super(status, message, payload);
    this.name = 'AbacateApiError';
  }
}

interface BillingConfig {
  apiKey: string;
  environment: 'live' | 'dev';
  active: boolean;
  webhookSecret: string | null;
  webhookId: string | null;
}

async function loadConfig(): Promise<BillingConfig> {
  const row = await prisma.billingSettings.findUnique({ where: { provider: 'abacatepay' } });
  if (!row || !row.active || !row.apiKey) {
    throw new BillingNotConfigured();
  }
  return {
    apiKey: row.apiKey,
    environment: row.environment === 'live' ? 'live' : 'dev',
    active: row.active,
    webhookSecret: row.webhookSecret,
    webhookId: row.webhookId,
  };
}

/** Limita o que vai pro DB pra evitar payloads gigantes (cap 32KB). */
function clampForLog(s: string | undefined): string | undefined {
  if (s == null) return undefined;
  const MAX = 32_000;
  return s.length <= MAX ? s : `${s.slice(0, MAX)}…[truncated ${s.length - MAX} bytes]`;
}

/**
 * `workspaceId` quando preenchido fica associado à row em
 * `BillingGatewayCall` — facilita filtrar log por workspace que
 * disparou a chamada. Chamadas administrativas (registrar webhook,
 * etc.) passam null.
 */
async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: object,
  ctx: { workspaceId?: number } = {},
): Promise<T> {
  const cfg = await loadConfig();
  const url = `${BASE_URL}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  // No modo dev a gente injeta `devMode: true` em POSTs — sandbox do
  // AbacatePay reconhece e libera simulação de pagamento.
  const finalBody =
    method === 'POST' && cfg.environment === 'dev'
      ? { ...(body ?? {}), devMode: true }
      : body;

  const startedAt = Date.now();
  let res: Response | null = null;
  let responseText: string | undefined;
  let networkErr: string | null = null;

  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: finalBody ? JSON.stringify(finalBody) : undefined,
      signal: controller.signal,
    });
    try {
      responseText = await res.text();
    } catch {
      responseText = undefined;
    }
  } catch (err) {
    networkErr = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timeout);
  }

  const durationMs = Date.now() - startedAt;
  const httpStatus = res?.status ?? 0;

  // Persiste a chamada — sem await bloqueante: se logar falhar, não
  // afeta o caller. Erros aqui só vão pro console.
  void prisma.billingGatewayCall
    .create({
      data: {
        provider: 'abacatepay',
        method,
        path,
        requestBody: clampForLog(finalBody ? JSON.stringify(finalBody) : undefined),
        responseBody: clampForLog(responseText),
        status: httpStatus,
        durationMs,
        error: networkErr,
        workspaceId: ctx.workspaceId ?? null,
      },
    })
    .catch((e) => console.warn('[abacate.client] log call failed:', e));

  if (networkErr) {
    throw new AbacateApiError(0, `network error: ${networkErr}`);
  }
  if (!res) throw new AbacateApiError(0, 'no response');

  let parsed: AbacateEnvelope<T> | { error?: string } | null = null;
  if (responseText) {
    try {
      parsed = JSON.parse(responseText) as AbacateEnvelope<T> | { error?: string };
    } catch {
      // ignore
    }
  }

  if (!res.ok) {
    const msg =
      (parsed && 'error' in parsed ? parsed.error : null) ?? `HTTP ${res.status}`;
    throw new AbacateApiError(res.status, msg ?? `HTTP ${res.status}`, parsed);
  }

  if (!parsed || !('data' in parsed)) {
    throw new AbacateApiError(res.status, 'resposta inválida do gateway', parsed);
  }
  const env = parsed as AbacateEnvelope<T>;
  if (env.success === false) {
    throw new AbacateApiError(res.status, env.error ?? 'erro desconhecido', env);
  }
  return env.data;
}

// ── Customers ──────────────────────────────────────────────────────
export const abacate = {
  customers: {
    create: (input: CreateCustomerInput) =>
      request<AbacateCustomer>('POST', '/customers/create', input),
    get: (id: string) => request<AbacateCustomer>('GET', `/customers/get?id=${encodeURIComponent(id)}`),
  },

  products: {
    create: (input: CreateProductInput) =>
      request<AbacateProduct>('POST', '/products/create', input),
    get: (id: string) => request<AbacateProduct>('GET', `/products/get?id=${encodeURIComponent(id)}`),
  },

  checkouts: {
    /** One-off charge — usado pelo modelo "sCenter own the invoices". */
    create: (input: CreateCheckoutInput, ctx?: { workspaceId?: number }) =>
      request<AbacateCheckout>('POST', '/checkouts/create', input, ctx),
    get: (id: string) =>
      request<AbacateCheckout>('GET', `/checkouts/one?id=${encodeURIComponent(id)}`),
  },

  subscriptions: {
    create: (input: CreateSubscriptionInput) =>
      request<AbacateSubscription>('POST', '/subscriptions/create', input),
    cancel: (id: string) =>
      request<AbacateSubscription>('POST', '/subscriptions/cancel', { id }),
  },

  transparents: {
    create: (input: CreateTransparentInput) =>
      request<AbacateTransparent>('POST', '/transparents/create', { data: input }),
    check: (id: string) =>
      request<AbacateTransparent>('GET', `/transparents/check?id=${encodeURIComponent(id)}`),
    simulatePayment: (id: string) =>
      request<AbacateTransparent>('POST', '/transparents/simulate-payment', { id }),
  },

  webhooks: {
    register: (input: RegisterWebhookInput) =>
      request<AbacateWebhook>('POST', '/webhooks/create', input),
    delete: (id: string) =>
      request<{ id: string }>('POST', `/webhooks/delete?id=${encodeURIComponent(id)}`),
    list: () => request<AbacateWebhook[]>('GET', '/webhooks/list'),
  },
};

/**
 * Carrega só o segredo do webhook — usado pelo middleware de verificação
 * de HMAC sem precisar puxar o apiKey (que pode estar ausente em ambiente
 * read-only de leitura de webhook).
 */
export async function getWebhookSecret(): Promise<string | null> {
  const row = await prisma.billingSettings.findUnique({
    where: { provider: 'abacatepay' },
    select: { webhookSecret: true, active: true },
  });
  if (!row || !row.active) return null;
  return row.webhookSecret;
}
