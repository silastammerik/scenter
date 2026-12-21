/**
 * Receiver genérico de webhooks de gateways de pagamento.
 *
 * Esta rota NÃO usa `requireAuth` — a autenticação é responsabilidade de
 * cada adapter (HMAC/query-secret no AbacatePay; assinatura Stripe). O
 * receiver só lê o body raw, monta o `WebhookRequest` e delega pro
 * `handleWebhook` do gateway, repassando status/body de volta.
 *
 * Crítico: o body precisa chegar como string raw (Buffer) pra cálculo de
 * assinatura — a rota é montada com `express.raw()` no index.ts antes do
 * `express.json()` global.
 *
 * Rotas:
 *   POST /api/billing/webhook         → AbacatePay (retrocompat)
 *   POST /api/billing/webhook/stripe  → Stripe
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { getGateway } from '@/lib/gateways/registry';
import type { GatewayProvider, WebhookRequest } from '@/lib/gateways/types';

const router = Router();

function makeHandler(provider: GatewayProvider) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawBuf = req.body as Buffer | undefined;
      const wreq: WebhookRequest = {
        rawBody: rawBuf?.toString('utf8') ?? '',
        headers: req.headers,
        query: req.query as Record<string, unknown>,
      };
      const result = await getGateway(provider).handleWebhook(wreq);
      res.status(result.status).json(result.body);
    } catch (err) {
      next(err);
    }
  };
}

router.post('/', makeHandler('abacatepay'));
router.post('/stripe', makeHandler('stripe'));

export default router;
