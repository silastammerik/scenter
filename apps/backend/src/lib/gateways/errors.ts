/**
 * Erros neutros compartilhados por todos os gateways de pagamento.
 *
 * `BillingNotConfigured` — settings do gateway inativas/sem credencial.
 *   A rota traduz pra 503 e a UI bloqueia o botão de checkout.
 * `GatewayApiError` — falha vinda do gateway (HTTP != 2xx, timeout, DNS).
 *   `status=0` significa erro de rede/timeout.
 *
 * Cada adapter pode subclassar `GatewayApiError` (ex.: `AbacateApiError`)
 * pra preservar `instanceof` em código legado — mas o caminho genérico
 * sempre captura `GatewayApiError`.
 */

export class BillingNotConfigured extends Error {
  constructor(reason: string = 'billing settings inactive or missing apiKey') {
    super(reason);
    this.name = 'BillingNotConfigured';
  }
}

export class GatewayApiError extends Error {
  status: number;
  payload: unknown;
  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.name = 'GatewayApiError';
    this.status = status;
    this.payload = payload;
  }
}
