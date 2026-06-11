/**
 * Rotas de billing — read-only na Fase 2 (sem checkout ainda).
 *
 *   GET /api/billing/plans       → catálogo público (free/pro, sem founder)
 *   GET /api/billing/addons      → catálogo público de addons
 *   GET /api/billing/me          → subscription + entitlements do workspace logado
 *
 * Checkout/upgrade entra na Fase 3 quando os preços e gateway estiverem
 * definidos.
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { getEntitlements, invalidate as invalidateEntitlements } from '@/lib/entitlements';
import { abacate, BillingNotConfigured, AbacateApiError } from '@/lib/abacatepay/client';
import { ValidationError, HttpError } from '@/lib/errors';
import { buildInvoicePdf, loadInvoicePdfData } from '@/lib/invoicePdf';
import type { CheckoutSubscriptionResponse, InvoiceDTO, InvoiceListResponse } from '@repo/types';

const router = Router();

/** Catálogo público — só planos `publiclyListed`. */
router.get('/plans', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { active: true, publiclyListed: true },
      orderBy: { monthlyPriceCents: 'asc' },
    });
    res.json(
      plans.map((p) => ({
        code: p.code,
        name: p.name,
        maxServers: p.maxServers,
        features: p.features,
        monthlyPriceCents: p.monthlyPriceCents,
        publiclyListed: p.publiclyListed,
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.get('/addons', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const addons = await prisma.addon.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
    });
    res.json(
      addons.map((a) => ({
        code: a.code,
        name: a.name,
        scope: a.scope as 'per_server' | 'workspace',
        features: a.features,
        monthlyPriceCents: a.monthlyPriceCents,
      })),
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Visão completa pro user logado — subscription detalhada + uso atual.
 * Frontend usa pra renderizar a página /billing.
 */
router.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = req.user!.wid;
    const [sub, ent, serverCount, billingSettings] = await Promise.all([
      prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
        include: { plan: true },
      }),
      getEntitlements(wid),
      prisma.server.count({ where: { workspaceId: wid } }),
      prisma.billingSettings.findUnique({ where: { id: 1 } }),
    ]);

    // Oferta de trial Pro: disponível só se o admin habilitou, o workspace
    // nunca usou trial, está no Free e não é lifetime. `ent.plan.code` já
    // reflete soft-downgrade (trial expirado → free).
    const trialEnabled = billingSettings?.trialEnabled ?? false;
    const trialDays = billingSettings?.trialDays ?? 14;
    const trialAvailable =
      trialEnabled &&
      !sub?.trialUsedAt &&
      !sub?.lifetime &&
      ent.plan.code === 'free';

    res.json({
      subscription: sub
        ? {
            status: sub.status,
            trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
            currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
            lifetime: sub.lifetime,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            canceledAt: sub.canceledAt?.toISOString() ?? null,
          }
        : null,
      entitlements: ent,
      usage: {
        servers: serverCount,
        maxServers: ent.plan.maxServers,
      },
      trial: { available: trialAvailable, days: trialDays },
    });
  } catch (err) {
    next(err);
  }
});

// ── Checkout (subscription) ────────────────────────────────────────
const checkoutSubSchema = z.object({
  planCode: z.string().trim().min(2).max(40),
  methods: z.array(z.enum(['PIX', 'CARD'])).min(1).max(2).optional(),
  returnUrl: z.string().url().optional(),
});

/**
 * Cria checkout de assinatura. Modelo "sCenter owns the ledger":
 *
 *   1. Valida plano + permissões (não-lifetime).
 *   2. Garante customer + produto na gateway (cache idempotente).
 *   3. Cria `Invoice` LOCAL pra esse período (status=draft → open).
 *   4. Cria Checkout ONE-OFF na gateway pelo valor da Invoice
 *      (`externalId = inv.publicId` pra match no webhook).
 *   5. Persiste `gatewayChargeId` + `gatewayCheckoutUrl` na Invoice.
 *   6. Atualiza `pendingPlanId` no subscription pra UI rastrear.
 *   7. Devolve a URL pra redirecionar o usuário.
 *
 * O webhook `checkout.completed` chega depois e marca Invoice paga,
 * promove planId e estende `currentPeriodEnd`. A gateway NÃO mais
 * gerencia recorrência — o sCenter agenda a próxima Invoice via cron.
 */
router.post(
  '/checkout/subscription',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = checkoutSubSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
      const { planCode, methods, returnUrl } = parsed.data;

      const wid = req.user!.wid;
      const uid = req.user!.uid;

      const plan = await prisma.plan.findUnique({ where: { code: planCode } });
      if (!plan || !plan.active) throw new ValidationError('plano não disponível');
      if (plan.monthlyPriceCents <= 0) {
        throw new ValidationError('plano gratuito não precisa de checkout');
      }

      const user = await prisma.user.findUnique({
        where: { id: uid },
        select: { email: true, name: true },
      });
      if (!user) throw new HttpError(401, 'usuário não encontrado');

      const workspace = await prisma.workspace.findUnique({
        where: { id: wid },
        select: { id: true, name: true },
      });
      if (!workspace) throw new HttpError(404, 'workspace não encontrado');

      // 1. Customer no gateway — reusa se já existe.
      let sub = await prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
      });
      // Guard-rail: workspace com lifetime (founder, early-bird) nunca
      // deve passar por checkout — significa que algum upgrade gratuito
      // foi concedido e cobrar de novo seria um erro de UX/comercial.
      // O front esconde o botão; este check é a defesa do servidor.
      if (sub?.lifetime) {
        throw new HttpError(
          409,
          'seu workspace já tem assinatura lifetime — checkout não é necessário',
        );
      }
      // Helpers locais — encapsulam o "ensure" idempotente de customer
      // e produto. Quando uma ref cacheada vira inválida (rotação de
      // apiKey, mudança dev/live, deleção manual no painel), o catch
      // do passo 3 invalida e chama de novo.
      const ensureCustomer = async (force = false): Promise<string> => {
        if (!force && sub?.abacateCustomerId) return sub.abacateCustomerId;
        const c = await abacate.customers.create({
          email: user.email,
          name: user.name,
          metadata: { workspaceId: String(wid) },
        });
        return c.id;
      };
      const ensureProduct = async (force = false): Promise<string> => {
        if (!force && plan.abacateProductId) return plan.abacateProductId;
        const p = await abacate.products.create({
          externalId: `plan-${plan.code}-${Date.now()}`, // suffix evita colisão se já existir um com mesmo externalId
          name: plan.name,
          price: plan.monthlyPriceCents,
          currency: 'BRL',
          cycle: 'MONTHLY',
        });
        await prisma.plan.update({
          where: { id: plan.id },
          data: { abacateProductId: p.id },
        });
        return p.id;
      };

      let customerId = await ensureCustomer();
      let productId = await ensureProduct();

      // 3. Garante WorkspaceSubscription (cria com Free quando não há).
      //    Necessária pra atrelar a Invoice.
      if (!sub) {
        const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
        if (!freePlan) throw new HttpError(500, 'catálogo de planos não inicializado');
        sub = await prisma.workspaceSubscription.create({
          data: {
            workspaceId: wid,
            planId: freePlan.id,
            status: 'active',
            abacateCustomerId: customerId,
          },
        });
      } else if (sub.abacateCustomerId !== customerId) {
        await prisma.workspaceSubscription.update({
          where: { id: sub.id },
          data: { abacateCustomerId: customerId },
        });
      }

      // 4. Cria a ASSINATURA recorrente no gateway. O produto tem
      //    `cycle=MONTHLY`, então o AbacatePay cobra o cartão 1x/mês
      //    automaticamente após o cliente tokenizar no checkout
      //    hospedado. NÃO pré-criamos Invoice — o ledger é alimentado
      //    pelos webhooks (subscription.completed / subscription.renewed).
      //    `externalId="ws-<id>"` casa com `findSubscriptionForEvent`.
      const createSubscription = () =>
        abacate.subscriptions.create({
          items: [{ id: productId, quantity: 1 }],
          customerId,
          methods: methods ?? ['CARD'],
          returnUrl,
          externalId: `ws-${wid}`,
          metadata: {
            workspaceId: String(wid),
            planCode: plan.code,
          },
        });

      // Self-healing iterativo: após rotação de apiKey/troca de conta
      // tanto produto QUANTO customer ficam órfãos. Curamos a ref nomeada
      // no erro e re-tentamos, até 2 ciclos (produto + customer). Sem o
      // loop, o 1º heal conserta o produto e o customer stale derruba num 502.
      let created;
      const MAX_HEALS = 2;
      for (let attempt = 0; ; attempt++) {
        try {
          created = await createSubscription();
          break;
        } catch (e) {
          if (!(e instanceof AbacateApiError)) throw e;
          const msg = e.message.toLowerCase();
          const productStale =
            /\bno\s+products?\s+found\b/.test(msg) ||
            /\bproducts?\s+not\s+found\b/.test(msg);
          const customerStale =
            /\bno\s+customers?\s+found\b/.test(msg) ||
            /\bcustomers?\s+not\s+found\b/.test(msg);
          if ((!productStale && !customerStale) || attempt >= MAX_HEALS) throw e;
          console.warn(
            '[billing.checkout] stale gateway ref detected, refreshing:',
            productStale ? 'product' : '',
            customerStale ? 'customer' : '',
          );
          if (productStale) {
            await prisma.plan.update({ where: { id: plan.id }, data: { abacateProductId: null } });
            productId = await ensureProduct(true);
          }
          if (customerStale) {
            await prisma.workspaceSubscription.update({
              where: { id: sub.id },
              data: { abacateCustomerId: null },
            });
            customerId = await ensureCustomer(true);
          }
        }
      }

      // 5. Marca a assinatura em curso (payment-first). A promoção do
      //    plano + criação da Invoice acontecem no webhook
      //    `subscription.completed`. `pendingAbacateSubscriptionId` é o
      //    que o webhook usa pra casar o evento com este workspace.
      await prisma.workspaceSubscription.update({
        where: { id: sub.id },
        data: {
          pendingPlanId: plan.id,
          pendingAbacateSubscriptionId: created.id,
        },
      });

      const out: CheckoutSubscriptionResponse = {
        url: created.url,
        subscriptionId: created.id,
      };
      res.json(out);
    } catch (err) {
      if (err instanceof BillingNotConfigured) {
        next(new HttpError(503, 'gateway de pagamento não configurado'));
        return;
      }
      if (err instanceof AbacateApiError) {
        // Loga payload completo do gateway pra debug — sem isso 502 vira
        // black box e a gente perde tempo reproduzindo a request manualmente.
        console.error(
          '[billing.checkout] AbacateApiError',
          err.status,
          err.message,
          JSON.stringify(err.payload),
        );
        next(new HttpError(502, `gateway: ${err.message}`));
        return;
      }
      next(err);
    }
  },
);

/**
 * Cancela a assinatura ativa no gateway. Webhook
 * `subscription.cancelled` vai confirmar a mudança no nosso lado, mas
 * já marcamos `cancelAtPeriodEnd=true` localmente pra UI refletir.
 */
router.post(
  '/checkout/cancel',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const wid = req.user!.wid;
      const sub = await prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
      });
      if (!sub || !sub.abacateSubscriptionId) {
        throw new ValidationError('nenhuma assinatura ativa');
      }
      try {
        await abacate.subscriptions.cancel(sub.abacateSubscriptionId);
      } catch (err) {
        if (err instanceof BillingNotConfigured) {
          throw new HttpError(503, 'gateway de pagamento não configurado');
        }
        if (err instanceof AbacateApiError) {
          throw new HttpError(502, `gateway: ${err.message}`);
        }
        throw err;
      }
      await prisma.workspaceSubscription.update({
        where: { id: sub.id },
        data: { cancelAtPeriodEnd: true },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

// ── Iniciar trial Pro (opt-in pós-signup) ──────────────────────────
/**
 * Promove o workspace pro plano Pro em modo `trialing` por N dias
 * (N vem de BillingSettings.trialDays). Diferente do checkout, não toca
 * no gateway — é concessão interna. Guardas:
 *   • trial precisa estar habilitado pelo admin (`trialEnabled`);
 *   • workspace só pode usar 1 trial na vida (`trialUsedAt`);
 *   • não disponível pra quem já é lifetime ou já saiu do Free.
 * Quando o trial expira, `expireTrials` + o soft-downgrade do
 * entitlements derrubam de volta pro Free automaticamente.
 */
router.post('/trial/start', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = req.user!.wid;
    const [settings, sub, proPlan, freePlan] = await Promise.all([
      prisma.billingSettings.findUnique({ where: { id: 1 } }),
      prisma.workspaceSubscription.findUnique({ where: { workspaceId: wid }, include: { plan: true } }),
      prisma.plan.findUnique({ where: { code: 'pro' } }),
      prisma.plan.findUnique({ where: { code: 'free' } }),
    ]);

    if (!settings?.trialEnabled) {
      throw new ValidationError('trial Pro indisponível no momento');
    }
    if (!proPlan || !freePlan) {
      throw new HttpError(500, 'catálogo de planos não inicializado');
    }
    if (sub?.lifetime) {
      throw new ValidationError('seu workspace já tem assinatura lifetime');
    }
    if (sub?.trialUsedAt) {
      throw new ValidationError('seu workspace já utilizou o trial');
    }
    // Só libera trial pra quem está efetivamente no Free.
    if (sub && sub.plan.code !== 'free') {
      throw new ValidationError('trial disponível apenas para workspaces no plano Free');
    }

    const trialDays = settings.trialDays > 0 ? settings.trialDays : 14;
    const now = new Date();
    const trialEndsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);

    await prisma.$transaction(async (tx) => {
      await tx.workspaceSubscription.upsert({
        where: { workspaceId: wid },
        update: {
          planId: proPlan.id,
          status: 'trialing',
          trialEndsAt,
          trialUsedAt: now,
          cancelAtPeriodEnd: false,
          canceledAt: null,
        },
        create: {
          workspaceId: wid,
          planId: proPlan.id,
          status: 'trialing',
          trialEndsAt,
          trialUsedAt: now,
          lifetime: false,
        },
      });
      // Mantém o legacy field Workspace.plan + serverLimit em dia.
      await tx.workspace.update({
        where: { id: wid },
        data: { plan: 'pro', serverLimit: proPlan.maxServers },
      });
    });

    await invalidateEntitlements(wid);
    res.json({ ok: true, status: 'trialing', trialEndsAt: trialEndsAt.toISOString() });
  } catch (err) {
    next(err);
  }
});

// ── Invoices / Faturas (usuário) ────────────────────────────────────
function toInvoiceDTO(
  inv: {
    publicId: string;
    status: string;
    amountCents: number;
    currency: string;
    description: string | null;
    periodStart: Date;
    periodEnd: Date;
    dueDate: Date | null;
    paidAt: Date | null;
    createdAt: Date;
  },
  planName: string | null,
): InvoiceDTO {
  return {
    publicId: inv.publicId,
    status: inv.status as InvoiceDTO['status'],
    amountCents: inv.amountCents,
    currency: inv.currency,
    description: inv.description,
    periodStart: inv.periodStart.toISOString(),
    periodEnd: inv.periodEnd.toISOString(),
    dueDate: inv.dueDate?.toISOString() ?? null,
    paidAt: inv.paidAt?.toISOString() ?? null,
    createdAt: inv.createdAt.toISOString(),
    planName,
  };
}

/** Histórico de faturas do workspace logado (oculta rascunhos internos). */
router.get('/invoices', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = req.user!.wid;
    const invoices = await prisma.invoice.findMany({
      where: { workspaceId: wid, status: { in: ['paid', 'open', 'uncollectible'] } },
      orderBy: { createdAt: 'desc' },
    });
    const planIds = [...new Set(invoices.map((i) => i.planId))];
    const plans = await prisma.plan.findMany({
      where: { id: { in: planIds } },
      select: { id: true, name: true },
    });
    const nameById = new Map(plans.map((p) => [p.id, p.name]));
    const out: InvoiceListResponse = {
      invoices: invoices.map((i) => toInvoiceDTO(i, nameById.get(i.planId) ?? null)),
      total: invoices.length,
    };
    res.json(out);
  } catch (err) {
    next(err);
  }
});

/** PDF da fatura — escopado ao workspace logado (404 se não for dele). */
router.get(
  '/invoices/:publicId/pdf',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const wid = req.user!.wid;
      const data = await loadInvoicePdfData(req.params.publicId!, { workspaceId: wid });
      if (!data) throw new HttpError(404, 'fatura não encontrada');
      const pdf = await buildInvoicePdf(data);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="fatura-${data.number}.pdf"`);
      res.send(pdf);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
