/**
 * Tipos do AbacatePay v2. Cobrimos só o subconjunto que o sCenter usa:
 *   • customers — pra mapear Workspace → cliente do gateway
 *   • products  — assinaturas precisam de produto com `cycle`
 *   • subscriptions — checkout de assinatura recorrente
 *   • transparents — PIX one-shot pra fluxos opcionais
 *   • webhooks — register + payload base
 *
 * Documentação oficial: https://www.abacatepay.com/llms.txt
 * Todos os valores em centavos (BRL).
 */

/** Envelope padrão de toda resposta do AbacatePay. */
export interface AbacateEnvelope<T> {
  data: T;
  success: boolean;
  error: string | null;
}

export type AbacateProductCycle = 'WEEKLY' | 'MONTHLY' | 'SEMIANNUALLY' | 'ANNUALLY';
export type AbacatePaymentMethod = 'PIX' | 'CARD';

/** Status que o webhook + endpoints devolvem na assinatura. */
export type AbacateSubscriptionStatus =
  | 'PENDING'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'PAID'
  | 'REFUNDED';

// ── Customer ────────────────────────────────────────────────────────
export interface AbacateCustomer {
  id: string;
  email: string;
  name?: string;
  taxId?: string;
  cellphone?: string;
  zipCode?: string;
  metadata?: Record<string, string>;
}

export interface CreateCustomerInput {
  email: string;
  name?: string;
  taxId?: string;
  cellphone?: string;
  zipCode?: string;
  metadata?: Record<string, string>;
}

// ── Product ─────────────────────────────────────────────────────────
export interface AbacateProduct {
  id: string;
  externalId: string;
  name: string;
  description?: string;
  price: number; // centavos
  currency: 'BRL';
  cycle?: AbacateProductCycle;
  imageUrl?: string;
}

export interface CreateProductInput {
  externalId: string;
  name: string;
  description?: string;
  price: number; // centavos
  currency: 'BRL';
  cycle?: AbacateProductCycle;
  imageUrl?: string;
}

// ── Checkout (one-off, hosted page) ─────────────────────────────────
/**
 * Checkout one-off — usado pelo modelo "sCenter own the invoices".
 * Cada fatura local gera um Checkout no gateway, que cobra UMA vez.
 * O sCenter agenda a próxima fatura sozinho.
 */
export interface AbacateCheckout {
  id: string;
  url: string;
  status: AbacateSubscriptionStatus;
  amount: number;
  customerId?: string;
  externalId?: string;
  metadata?: Record<string, string>;
}

export interface CreateCheckoutInput {
  items: { id: string; quantity: number }[];
  customerId?: string;
  methods?: AbacatePaymentMethod[];
  returnUrl?: string;
  completionUrl?: string;
  /** Vinculação local — gravamos o `invoice.publicId` aqui. */
  externalId?: string;
  metadata?: Record<string, string>;
}

// ── Subscription ────────────────────────────────────────────────────
export interface AbacateSubscription {
  id: string;
  url: string;
  status: AbacateSubscriptionStatus;
  customerId?: string;
  productId?: string;
  externalId?: string;
  metadata?: Record<string, string>;
  createdAt?: string;
  nextBillingAt?: string;
  cancelledAt?: string | null;
}

export interface CreateSubscriptionInput {
  /**
   * Itens — produtos com `cycle` definido. A API só aceita 1 item.
   * (Apesar do nome "products" no llms.txt, o campo aceito pela API
   * é `items` — mesmo nome usado em checkouts/payment-links.)
   */
  items: { id: string; quantity: number }[];
  customerId?: string;
  /** Default: ["CARD"] no servidor. */
  methods?: AbacatePaymentMethod[];
  /** URL pra onde redirecionar após sucesso. */
  returnUrl?: string;
  /** URL pra onde redirecionar após cancelamento. */
  completionUrl?: string;
  /** ID externo (nosso workspaceId + planCode) — vem de volta nos webhooks. */
  externalId?: string;
  metadata?: Record<string, string>;
}

// ── Transparent PIX ─────────────────────────────────────────────────
export interface AbacateTransparent {
  id: string;
  status: AbacateSubscriptionStatus;
  brCode: string;
  brCodeBase64: string;
  amount: number;
  expiresAt?: string;
}

export interface CreateTransparentInput {
  amount: number;
  description?: string;
  expiresIn?: number;
  customer?: CreateCustomerInput;
  metadata?: Record<string, string>;
}

// ── Webhook ─────────────────────────────────────────────────────────
export type AbacateWebhookEventType =
  | 'checkout.completed'
  | 'checkout.refunded'
  | 'checkout.disputed'
  | 'checkout.lost'
  | 'transparent.completed'
  | 'transparent.refunded'
  | 'transparent.disputed'
  | 'transparent.lost'
  | 'subscription.completed'
  | 'subscription.cancelled'
  | 'subscription.renewed'
  | 'subscription.trial_started'
  | 'payout.completed'
  | 'payout.failed'
  | 'transfer.completed'
  | 'transfer.failed';

/**
 * Estrutura genérica do payload — a doc do AbacatePay não fixa um
 * schema único, então tratamos `data` como `unknown` e fazemos
 * type-guards onde processamos. `event.id` é a chave de idempotência.
 */
export interface AbacateWebhookEvent {
  id: string;
  event: AbacateWebhookEventType;
  /** Payload específico do evento — varia por tipo. */
  data: unknown;
  createdAt?: string;
}

export interface RegisterWebhookInput {
  name: string;
  endpoint: string; // HTTPS obrigatório
  secret: string;
  events: AbacateWebhookEventType[];
}

export interface AbacateWebhook {
  id: string;
  name: string;
  endpoint: string;
  events: AbacateWebhookEventType[];
  createdAt?: string;
}
