/**
 * Webhook receiver do AbacatePay.
 *
 * Esta rota NÃO usa `requireAuth` — autenticação é via HMAC do header
 * `x-abacate-signature` (verificado contra `BillingSettings.webhookSecret`).
 *
 * Crítico: o body precisa ser lido como string raw pra computar o HMAC
 * — montamos com `express.raw()` no app.ts antes da JSON middleware.
 *
 * Resposta:
 *   • 200 sempre que conseguimos parsear + processar (mesmo eventos
 *     desconhecidos viram 200 com noop) — evita retry agressivo.
 *   • 401 quando a assinatura falha.
 *   • 503 quando o billing está inativo (gateway desligado pelo admin).
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '@/lib/prisma';
import {
  getWebhookSecret,
} from '@/lib/abacatepay/client';
import {
  processEvent,
  recordEvent,
  verifySignature,
} from '@/lib/abacatepay/webhook';
import type { AbacateWebhookEvent } from '@/lib/abacatepay/types';

const router = Router();

router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // O body vem como Buffer porque a rota é montada com express.raw().
    const rawBuf = req.body as Buffer | undefined;
    const rawBody = rawBuf?.toString('utf8') ?? '';

    const secret = await getWebhookSecret();
    if (!secret) {
      // Gateway off — devolve 503 pra o AbacatePay tentar de novo depois.
      res.status(503).json({ error: 'billing inactive' });
      return;
    }

    const sigHeader =
      req.header('x-abacate-signature') ??
      req.header('x-signature') ??
      req.header('signature') ??
      '';
    if (!verifySignature(rawBody, sigHeader, secret)) {
      res.status(401).json({ error: 'invalid signature' });
      return;
    }

    let ev: AbacateWebhookEvent;
    try {
      ev = JSON.parse(rawBody) as AbacateWebhookEvent;
    } catch {
      res.status(400).json({ error: 'invalid json' });
      return;
    }
    if (!ev || typeof ev.id !== 'string' || typeof ev.event !== 'string') {
      res.status(400).json({ error: 'missing id/event' });
      return;
    }

    const { isNew, rowId } = await recordEvent(ev, rawBody);
    if (!isNew) {
      // Retry — já processamos. Devolve 200 silenciosamente.
      res.json({ ok: true, idempotent: true });
      return;
    }

    try {
      const msg = await processEvent(ev);
      await prisma.billingWebhookEvent.update({
        where: { id: rowId },
        data: { processedAt: new Date(), error: msg.startsWith('noop') ? msg : null },
      });
      res.json({ ok: true, result: msg });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await prisma.billingWebhookEvent.update({
        where: { id: rowId },
        data: { processedAt: new Date(), error: msg },
      });
      // Devolve 500 pra o gateway tentar de novo.
      res.status(500).json({ error: 'processing failed', detail: msg });
    }
  } catch (err) {
    next(err);
  }
});

export default router;
