/**
 * Abstração neutra de gateway de pagamento.
 *
 * O sCenter suporta múltiplos gateways em paralelo (AbacatePay pra
 * BRL/PIX, Stripe pra cartão internacional em USD). Cada gateway é um
 * `PaymentGateway` — encapsula I/O específico (criar customer, preço,
 * checkout, cancelar) + verificação/normalização de webhook.
 *
 * Princípio: o adapter cuida do I/O e traduz eventos do gateway em
 * `NeutralBillingEvent`. Os EFEITOS no ledger/subscription (promoção de
 * plano, criação de Invoice, downgrade) ficam centralizados em
 * `core.ts` — iguais pra todos os gateways.
 */

/** Gateways suportados. Discrimina settings, refs e logs. */
export type GatewayProvider = 'abacatepay' | 'stripe';

/** Moedas suportadas. BRL → AbacatePay; USD → Stripe. */
export type SupportedCurrency = 'BRL' | 'USD';

/** Métodos de pagamento (subconjunto comum). */
export type PaymentMethod = 'PIX' | 'CARD';

// ── DTOs neutros de entrada ─────────────────────────────────────────

export interface EnsureCustomerInput {
  workspaceId: number;
  email: string;
  name?: string | null;
  /** Ref já cacheada no nosso lado (reusa se válida). */
  existingId?: string | null;
}

export interface EnsurePriceInput {
  planId: number;
  planCode: string;
  planName: string;
  /** Valor em centavos da moeda do gateway. */
  amountCents: number;
  currency: SupportedCurrency;
  /** Ref de preço/produto já cacheada (reusa se válida). */
  existingPriceId?: string | null;
}

export interface CreateCheckoutInput {
  workspaceId: number;
  planCode: string;
  customerId: string;
  priceId: string;
  /** Métodos aceitos (default por gateway). */
  methods?: PaymentMethod[];
  /** URL pra onde voltar após sucesso. */
  returnUrl?: string;
}

export interface CheckoutResult {
  /** URL hospedada pra redirecionar o usuário. */
  url: string;
  /** ID da subscription/checkout criado no gateway (vira pending no nosso lado). */
  gatewaySubscriptionId: string;
}

// ── Webhook neutro ──────────────────────────────────────────────────

export interface WebhookRequest {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
}

/** Resposta HTTP que o receiver genérico devolve ao gateway. */
export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Evento de billing normalizado. Cada adapter mapeia os eventos do seu
 * gateway pra um destes tipos; `core.applyBillingEvent` aplica o efeito.
 *
 *   subscription.activated → 1ª confirmação de pagamento (promove plano)
 *   subscription.renewed   → renovação mensal (cria Invoice paga)
 *   subscription.canceled  → cancelamento (soft, mantém até fim do período)
 *   subscription.trialing  → trial nativo do gateway iniciado
 *   payment.succeeded      → cobrança avulsa/invoice paga (Stripe invoice.paid)
 *   unknown                → não mapeado; noop com log
 */
export type NeutralEventType =
  | 'subscription.activated'
  | 'subscription.renewed'
  | 'subscription.canceled'
  | 'subscription.trialing'
  | 'payment.succeeded'
  | 'unknown';

export interface NeutralBillingEvent {
  provider: GatewayProvider;
  /** ID único do evento no gateway — chave de idempotência. */
  eventId: string;
  /** Tipo bruto do gateway (pra log/debug). */
  rawType: string;
  type: NeutralEventType;
  /** ID da subscription no gateway (casa com pending/active refs). */
  gatewaySubscriptionId?: string | null;
  /** ID do customer no gateway (fallback de match — usado pelo Stripe). */
  customerId?: string | null;
  /** ID da cobrança/charge no gateway (vai pra Invoice.gatewayChargeId). */
  gatewayChargeId?: string | null;
  /** Ref externa que enviamos ("ws-<id>"). */
  externalRef?: string | null;
  /** Fim do período coberto (renovação/ativação). */
  periodEnd?: Date | null;
  /** Fim do trial (subscription.trialing). */
  trialEndsAt?: Date | null;
  /**
   * Se a ativação deve gerar Invoice no ledger. AbacatePay agrupa
   * pagamento+ativação no mesmo evento (default true); Stripe separa
   * (activated sem invoice; a Invoice vem do `payment.succeeded`).
   */
  withInvoice?: boolean;
  /** Valor pago em centavos (payment events) — override do preço do plano. */
  amountCents?: number | null;
  /** Moeda do pagamento — override do default por gateway. */
  currency?: SupportedCurrency | null;
}

export interface WebhookParseResult {
  /** false quando a assinatura/segredo não confere — rota devolve 401. */
  verified: boolean;
  /** null quando o payload é inválido ou não tem id/tipo. */
  event: NeutralBillingEvent | null;
}

// ── Interface do gateway ────────────────────────────────────────────

export interface PaymentGateway {
  readonly provider: GatewayProvider;
  readonly currency: SupportedCurrency;

  /** Garante um customer no gateway; devolve o id (cacheável). */
  ensureCustomer(input: EnsureCustomerInput): Promise<string>;
  /** Garante um preço/produto no gateway; devolve o id (cacheável). */
  ensurePrice(input: EnsurePriceInput): Promise<string>;
  /** Cria o checkout de assinatura recorrente; devolve URL + id. */
  createSubscriptionCheckout(input: CreateCheckoutInput): Promise<CheckoutResult>;
  /**
   * Cancela a assinatura no gateway. `atPeriodEnd=true` cancela só a
   * renovação (mantém até o fim do período pago) quando o gateway suporta
   * (Stripe); senão cancela e o estado local segura o acesso até vencer.
   */
  cancelSubscription(gatewaySubscriptionId: string, opts?: { atPeriodEnd?: boolean }): Promise<void>;
  /**
   * Processa um webhook ponta-a-ponta: verifica assinatura/segredo,
   * registra o evento (idempotência) e aplica os efeitos no ledger
   * (reusando os helpers de `core.ts`). Devolve status/body HTTP que o
   * receiver genérico repassa ao gateway.
   */
  handleWebhook(req: WebhookRequest): Promise<WebhookResult>;
}
