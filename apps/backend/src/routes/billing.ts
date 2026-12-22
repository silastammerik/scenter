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
import { BillingNotConfigured, GatewayApiError } from '@/lib/gateways/errors';
import { getTrialSettings, activeCurrencies, effectiveCurrency } from '@/lib/gateways/settings';
import { getGateway, providerForCurrency } from '@/lib/gateways/registry';
import type { GatewayProvider, SupportedCurrency } from '@/lib/gateways/types';

/**
 * Moeda default pelo país do acesso (Cloudflare CF-IPCountry).
 * BR e desconhecido → BRL (mercado primário); país estrangeiro conhecido → USD.
 * "Desconhecido" (header ausente/`XX`/`T1`) cai em BRL pra não cobrar gringo-
 * default num produto BR — exige ligar IP Geolocation no Cloudflare pra
 * detectar estrangeiro de verdade.
 */
function countryCurrency(req: Request): SupportedCurrency {
  const cc = (req.header('cf-ipcountry') ?? '').toUpperCase();
  const unknown = cc === '' || cc === 'XX' || cc === 'T1'; // T1 = Tor; XX = desconhecido
  if (unknown || cc === 'BR') return 'BRL';
  return 'USD';
}

/**
 * Resolve a moeda de cobrança do workspace: moeda travada na assinatura,
 * senão override informado, senão país (CF-IPCountry); por fim ajusta
 * pelos gateways ativos (fallback). Devolve null se nenhum gateway ativo.
 */
async function resolveCurrency(
  req: Request,
  sub: { billingCurrency: string | null } | null,
  override?: SupportedCurrency,
): Promise<SupportedCurrency | null> {
  const locked = sub?.billingCurrency === 'USD' || sub?.billingCurrency === 'BRL'
    ? (sub.billingCurrency as SupportedCurrency)
    : null;
  const preferred = locked ?? override ?? countryCurrency(req);
  return effectiveCurrency(preferred);
}
import { ValidationError, HttpError } from '@/lib/errors';
import { buildInvoicePdf, loadInvoicePdfData } from '@/lib/invoicePdf';
import type { CheckoutSubscriptionResponse, InvoiceDTO, InvoiceListResponse } from '@repo/types';
import { t } from '@/lib/i18n';

const router = Router();

/** Catálogo público — só planos `publiclyListed`. */
router.get('/plans', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { active: true, publiclyListed: true },
      orderBy: { monthlyPriceCents: 'asc' },
      include: { prices: { where: { currency: 'USD' }, select: { amountCents: true } } },
    });
    res.json(
      plans.map((p) => ({
        code: p.code,
        name: p.name,
        maxServers: p.maxServers,
        features: p.features,
        monthlyPriceCents: p.monthlyPriceCents,
        usdPriceCents: p.prices[0]?.amountCents ?? null,
        publiclyListed: p.publiclyListed,
      })),
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Moedas com gateway ativo — o front usa pra decidir em qual moeda
 * exibir/cobrar (cai pra moeda do gateway ativo quando o da locale está
 * desligado).
 */
router.get('/gateways', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ currencies: await activeCurrencies() });
  } catch (err) {
    next(err);
  }
});

/**
 * Diagnóstico: mostra o país detectado (header Cloudflare) e a moeda
 * resolvida. Útil pra confirmar se o IP Geolocation do Cloudflare está
 * ligado. `cfCountry: null` = header não está chegando.
 */
router.get('/whereami', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({
      cfCountry: req.header('cf-ipcountry') ?? null,
      defaultCurrency: countryCurrency(req),
      activeCurrencies: await activeCurrencies(),
    });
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
    const [sub, ent, serverCount, trialSettings] = await Promise.all([
      prisma.workspaceSubscription.findUnique({
        where: { workspaceId: wid },
        include: { plan: true },
      }),
      getEntitlements(wid),
      prisma.server.count({ where: { workspaceId: wid } }),
      getTrialSettings(),
    ]);

    // Oferta de trial Pro: disponível só se o admin habilitou, o workspace
    // nunca usou trial, está no Free e não é lifetime. `ent.plan.code` já
    // reflete soft-downgrade (trial expirado → free).
    const trialEnabled = trialSettings.trialEnabled;
    const trialDays = trialSettings.trialDays;
    const trialAvailable =
      trialEnabled &&
      !sub?.trialUsedAt &&
      !sub?.lifetime &&
      ent.plan.code === 'free';

    // Moeda de cobrança resolvida (travada/país + fallback de gateway ativo).
    // Fallback final pro país quando nenhum gateway está ativo (só display).
    const currency = (await resolveCurrency(req, sub)) ?? countryCurrency(req);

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
      currency,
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
  /** Moeda do checkout. BRL → AbacatePay; USD → Stripe. Default BRL. */
  currency: z.enum(['BRL', 'USD']).optional(),
});

/** Detecta refs órfãs no gateway (rotação de chave, deleção manual). */
function isStaleRefError(provider: GatewayProvider, err: unknown): boolean {
  if (!(err instanceof GatewayApiError)) return false;
  if (provider === 'stripe') return err.status === 404;
  // AbacatePay: mensagem "no product/customer found".
  const msg = err.message.toLowerCase();
  return (
    /\bno\s+(products?|customers?)\s+found\b/.test(msg) ||
    /\b(products?|customers?)\s+not\s+found\b/.test(msg)
  );
}

/**
 * Cria checkout de assinatura recorrente, roteando o gateway por moeda
 * (BRL → AbacatePay; USD → Stripe). Modelo payment-first:
 *
 *   1. Valida plano + permissões (não-lifetime).
 *   2. Resolve gateway pela moeda; descobre o valor na moeda escolhida.
 *   3. Garante customer + preço no gateway (cache idempotente por gateway).
 *   4. Cria a assinatura/checkout hospedado no gateway.
 *   5. Marca `pendingPlanId` + ref pendente do gateway (o plano só é
 *      promovido quando o webhook confirmar o pagamento).
 *   6. Devolve a URL pra redirecionar o usuário.
 */
router.post(
  '/checkout/subscription',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    let provider: GatewayProvider = 'abacatepay';
    try {
      const parsed = checkoutSubSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
      const { planCode, methods, returnUrl } = parsed.data;

      const wid = req.user!.wid;
      const uid = req.user!.uid;

      let sub = await prisma.workspaceSubscription.findUnique({ where: { workspaceId: wid } });

      // Moeda: travada na assinatura, senão override do body, senão país
      // (CF-IPCountry); ajustada pelos gateways ativos (fallback). Ex.:
      // AbacatePay desligado → BRL cai pra checkout Stripe (USD).
      const currency = await resolveCurrency(req, sub, parsed.data.currency);
      if (!currency) throw new BillingNotConfigured();
      provider = providerForCurrency(currency);
      const gateway = getGateway(provider);

      const plan = await prisma.plan.findUnique({ where: { code: planCode } });
      if (!plan || !plan.active) throw new ValidationError(t('backend-api:common.plan_unavailable'));

      // Valor na moeda escolhida: BRL usa o campo legado do plano; demais
      // moedas vêm de PlanPrice.
      let amountCents = plan.monthlyPriceCents;
      let planPrice: { id: number; gatewayPriceId: string | null } | null = null;
      if (currency !== 'BRL') {
        const pp = await prisma.planPrice.findUnique({
          where: { planId_currency: { planId: plan.id, currency } },
        });
        if (!pp || pp.amountCents <= 0) {
          throw new ValidationError(t('backend-api:billing.plan_no_price', { currency }));
        }
        amountCents = pp.amountCents;
        planPrice = { id: pp.id, gatewayPriceId: pp.gatewayPriceId };
      }
      if (amountCents <= 0) throw new ValidationError(t('backend-api:billing.free_plan_no_checkout'));

      const user = await prisma.user.findUnique({
        where: { id: uid },
        select: { email: true, name: true },
      });
      if (!user) throw new HttpError(401, t('backend-api:common.user_not_found'));

      // Guard-rail: lifetime nunca passa por checkout (defesa de servidor;
      // o front já esconde o botão).
      if (sub?.lifetime) {
        throw new HttpError(409, t('backend-api:billing.lifetime_no_checkout'));
      }

      // Colunas de cache do customer por gateway.
      const cachedCustomerId = provider === 'stripe' ? sub?.stripeCustomerId : sub?.abacateCustomerId;

      const persistCustomerId = async (id: string): Promise<void> => {
        if (!sub) return;
        await prisma.workspaceSubscription.update({
          where: { id: sub.id },
          data: provider === 'stripe' ? { stripeCustomerId: id } : { abacateCustomerId: id },
        });
      };
      const persistPriceId = async (id: string): Promise<void> => {
        if (currency === 'BRL') {
          await prisma.plan.update({ where: { id: plan.id }, data: { abacateProductId: id } });
        } else if (planPrice) {
          await prisma.planPrice.update({ where: { id: planPrice.id }, data: { gatewayPriceId: id } });
        }
      };

      const ensureCustomer = async (force = false): Promise<string> => {
        if (!force && cachedCustomerId) return cachedCustomerId;
        const id = await gateway.ensureCustomer({
          workspaceId: wid,
          email: user.email,
          name: user.name,
        });
        await persistCustomerId(id);
        return id;
      };
      const cachedPriceId = currency === 'BRL' ? plan.abacateProductId : planPrice?.gatewayPriceId ?? null;
      const ensurePrice = async (force = false): Promise<string> => {
        if (!force && cachedPriceId) return cachedPriceId;
        const id = await gateway.ensurePrice({
          planId: plan.id,
          planCode: plan.code,
          planName: plan.name,
          amountCents,
          currency,
        });
        await persistPriceId(id);
        return id;
      };

      // Garante WorkspaceSubscription (cria com Free quando não há) ANTES
      // de persistir refs.
      if (!sub) {
        const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
        if (!freePlan) throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));
        sub = await prisma.workspaceSubscription.create({
          data: { workspaceId: wid, planId: freePlan.id, status: 'active' },
        });
      }

      let customerId = await ensureCustomer();
      let priceId = await ensurePrice();

      // Self-healing: refs órfãs (rotação de chave/deleção manual) → limpa
      // o cache e re-tenta até 2 ciclos.
      let created;
      const MAX_HEALS = 2;
      for (let attempt = 0; ; attempt++) {
        try {
          created = await gateway.createSubscriptionCheckout({
            workspaceId: wid,
            planCode: plan.code,
            customerId,
            priceId,
            methods,
            returnUrl,
          });
          break;
        } catch (e) {
          if (!isStaleRefError(provider, e) || attempt >= MAX_HEALS) throw e;
          console.warn(`[billing.checkout] stale ref no ${provider}, recriando customer+price`);
          customerId = await ensureCustomer(true);
          priceId = await ensurePrice(true);
        }
      }

      // Marca a assinatura em curso (payment-first). A promoção do plano +
      // Invoice acontecem no webhook.
      await prisma.workspaceSubscription.update({
        where: { id: sub.id },
        data: {
          pendingPlanId: plan.id,
          // Trava a moeda contratada (renovações seguem nela).
          billingCurrency: currency,
          ...(provider === 'stripe'
            ? { pendingStripeSubscriptionId: created.gatewaySubscriptionId }
            : { pendingAbacateSubscriptionId: created.gatewaySubscriptionId }),
        },
      });

      const out: CheckoutSubscriptionResponse = {
        url: created.url,
        subscriptionId: created.gatewaySubscriptionId,
      };
      res.json(out);
    } catch (err) {
      if (err instanceof BillingNotConfigured) {
        next(new HttpError(503, t('backend-api:billing.gateway_not_configured')));
        return;
      }
      if (err instanceof GatewayApiError) {
        console.error(
          `[billing.checkout] GatewayApiError (${provider})`,
          err.status,
          err.message,
          JSON.stringify(err.payload),
        );
        next(new HttpError(502, t('backend-api:billing.gateway_error', { message: err.message })));
        return;
      }
      next(err);
    }
  },
);

/**
 * Cancela a assinatura ativa no gateway que a rege (`activeProvider`). O
 * webhook de cancelamento confirma depois, mas já marcamos
 * `cancelAtPeriodEnd=true` localmente pra UI refletir.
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
      const provider: GatewayProvider = sub?.activeProvider === 'stripe' ? 'stripe' : 'abacatepay';
      const activeId = provider === 'stripe' ? sub?.stripeSubscriptionId : sub?.abacateSubscriptionId;
      if (!sub || !activeId) {
        throw new ValidationError(t('backend-api:billing.no_active_subscription'));
      }
      try {
        await getGateway(provider).cancelSubscription(activeId);
      } catch (err) {
        if (err instanceof BillingNotConfigured) {
          throw new HttpError(503, t('backend-api:billing.gateway_not_configured'));
        }
        if (err instanceof GatewayApiError) {
          throw new HttpError(502, t('backend-api:billing.gateway_error', { message: err.message }));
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

// ── Override manual de moeda ────────────────────────────────────────
/**
 * Permite ao usuário forçar a moeda de cobrança (corrige detecção de
 * país errada). Só aceita moeda cujo gateway esteja ativo. Persiste em
 * `billingCurrency` (cria a subscription Free se não existir).
 */
const currencyOverrideSchema = z.object({ currency: z.enum(['BRL', 'USD']) });

router.post('/currency', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = currencyOverrideSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const { currency } = parsed.data;

    const actives = await activeCurrencies();
    if (!actives.includes(currency)) {
      throw new ValidationError(t('backend-api:billing.currency_unavailable', { currency }));
    }

    const wid = req.user!.wid;
    const sub = await prisma.workspaceSubscription.findUnique({ where: { workspaceId: wid } });
    if (sub) {
      await prisma.workspaceSubscription.update({
        where: { id: sub.id },
        data: { billingCurrency: currency },
      });
    } else {
      const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
      if (!freePlan) throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));
      await prisma.workspaceSubscription.create({
        data: { workspaceId: wid, planId: freePlan.id, status: 'active', billingCurrency: currency },
      });
    }
    res.json({ ok: true, currency });
  } catch (err) {
    next(err);
  }
});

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
      getTrialSettings(),
      prisma.workspaceSubscription.findUnique({ where: { workspaceId: wid }, include: { plan: true } }),
      prisma.plan.findUnique({ where: { code: 'pro' } }),
      prisma.plan.findUnique({ where: { code: 'free' } }),
    ]);

    if (!settings.trialEnabled) {
      throw new ValidationError(t('backend-api:billing.trial_unavailable'));
    }
    if (!proPlan || !freePlan) {
      throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));
    }
    if (sub?.lifetime) {
      throw new ValidationError(t('backend-api:billing.already_lifetime'));
    }
    if (sub?.trialUsedAt) {
      throw new ValidationError(t('backend-api:billing.trial_already_used'));
    }
    // Só libera trial pra quem está efetivamente no Free.
    if (sub && sub.plan.code !== 'free') {
      throw new ValidationError(t('backend-api:billing.trial_free_only'));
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
    number: string | null;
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
    number: inv.number ?? inv.publicId,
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
      if (!data) throw new HttpError(404, t('backend-api:billing.invoice_not_found'));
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
