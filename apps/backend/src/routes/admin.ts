import { isSupportedLocale, t } from '@/lib/i18n';
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type {
  AIChatReply,
  AIListModelsResult,
  AIProvider,
  AISettingsDTO,
  AITestResult,
  AdminFinanceDashboard,
  AdminStatsDTO,
  InvoiceDTO,
  InvoiceListResponse,
} from '@repo/types';
import { buildInvoicePdf, loadInvoicePdfData } from '@/lib/invoicePdf';
import { prisma } from '@/lib/prisma';
import { invalidate as invalidateEntitlements } from '@/lib/entitlements';
import { getGateway } from '@/lib/gateways/registry';
import type { GatewayProvider } from '@/lib/gateways/types';
import { requireAuth, requireRole } from '@/middlewares/requireAuth';
import { ValidationError, HttpError } from '@/lib/errors';
import { aiChat, aiChatMessages, aiChatStream, listModels, mergeConfig } from '@/lib/ai';
import {
  getSystemSettings,
  toSystemSettingsDTO,
  upsertSystemSettings,
} from '@/lib/systemSettings';
import { runPurgeOnce } from '@/jobs/purgeActivities';
import { getGoogleSettings, upsertGoogleSettings } from '@/lib/googleOAuth';

const router = Router();

// Every route here requires an admin. requireAuth populates req.user first,
// then requireRole gates the role check.
router.use(requireAuth, requireRole('admin'));

// ── Visão geral do sistema (admin overview) ──────────────────────────────
// Estatísticas globais agregadas, read-only. Tudo em paralelo (Promise.all).
router.get('/stats', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const c5min = new Date(now.getTime() - 5 * 60_000);
    const c7d = new Date(now.getTime() - 7 * 24 * 3600_000);
    const c24h = new Date(now.getTime() - 24 * 3600_000);

    const [
      userTotal,
      userAdmins,
      userNew7d,
      wsTotal,
      srvTotal,
      srvOnline,
      srvNew7d,
      cveOpen,
      cveCritical,
      cveKev,
      alertOpen,
      alertCritical,
      heartbeat24h,
      lastSnap,
      subActive,
      subTrialing,
      activity24h,
      wsByPlan,
      serversByPlanRaw,
      topCustomersRaw,
      plans,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'admin' } }),
      prisma.user.count({ where: { createdAt: { gte: c7d } } }),
      prisma.workspace.count({ where: { deletedAt: null } }),
      prisma.server.count(),
      prisma.server.count({ where: { agentLastSeen: { gte: c5min } } }),
      prisma.server.count({ where: { createdAt: { gte: c7d } } }),
      prisma.securityFinding.count({ where: { status: 'open' } }),
      prisma.securityFinding.count({ where: { status: 'open', severity: 'critical' } }),
      prisma.securityFinding.count({ where: { status: 'open', inCisaKev: true } }),
      prisma.alert.count({ where: { resolvedAt: null } }),
      prisma.alert.count({ where: { resolvedAt: null, severity: 'critical' } }),
      // Servidores distintos com heartbeat (snapshot do agente) nas últimas 24h.
      prisma.server.count({ where: { agentLastSeen: { gte: c24h } } }),
      prisma.snapshot.findFirst({ orderBy: { collectedAt: 'desc' }, select: { collectedAt: true } }),
      prisma.workspaceSubscription.count({ where: { status: 'active' } }),
      prisma.workspaceSubscription.count({ where: { status: 'trialing' } }),
      prisma.activity.count({ where: { occurredAt: { gte: c24h } } }),
      prisma.workspace.groupBy({ by: ['plan'], where: { deletedAt: null }, _count: { _all: true } }),
      prisma.$queryRaw<{ plan: string; count: number }[]>`
        SELECT w.plan AS plan, COUNT(s.id)::int AS count
        FROM "Server" s JOIN "Workspace" w ON s."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
        GROUP BY w.plan`,
      // Clientes (dono do workspace) por nº de servidores — top 15.
      prisma.$queryRaw<{ name: string | null; email: string | null; plan: string; servers: number }[]>`
        SELECT u.name AS name, u.email AS email, w.plan AS plan, COUNT(s.id)::int AS servers
        FROM "Workspace" w
        LEFT JOIN "User" u ON u."workspaceId" = w.id AND u.role = 'owner'
        LEFT JOIN "Server" s ON s."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
        GROUP BY w.id, u.name, u.email, w.plan
        ORDER BY servers DESC, u.email ASC
        LIMIT 15`,
      prisma.plan.findMany({ select: { code: true, name: true }, orderBy: { monthlyPriceCents: 'asc' } }),
    ]);

    const wsCountByPlan = new Map(wsByPlan.map((r) => [r.plan, r._count._all]));
    const srvCountByPlan = new Map(serversByPlanRaw.map((r) => [r.plan, Number(r.count)]));
    const byPlan = plans.map((p) => ({
      code: p.code,
      name: p.name,
      workspaces: wsCountByPlan.get(p.code) ?? 0,
      servers: srvCountByPlan.get(p.code) ?? 0,
    }));

    const topCustomers = topCustomersRaw.map((r) => ({
      name: r.name ?? '—',
      email: r.email ?? '',
      plan: r.plan,
      servers: Number(r.servers),
    }));

    const stats: AdminStatsDTO = {
      users: { total: userTotal, admins: userAdmins, new7d: userNew7d },
      workspaces: { total: wsTotal },
      servers: {
        total: srvTotal,
        online: srvOnline,
        offline: Math.max(0, srvTotal - srvOnline),
        new7d: srvNew7d,
      },
      byPlan,
      topCustomers,
      security: { cveOpen, cveCritical, cveKev },
      alerts: { open: alertOpen, critical: alertCritical },
      collection: {
        heartbeat24h,
        lastCollectedAt: lastSnap?.collectedAt ? lastSnap.collectedAt.toISOString() : null,
      },
      activity: { last24h: activity24h },
      subscriptions: { active: subActive, trialing: subTrialing },
      generatedAt: now.toISOString(),
    };
    res.json(stats);
  } catch (err) {
    next(err);
  }
});

const PROVIDERS = ['ollama', 'openai', 'anthropic', 'vllm', 'gemini'] as const;

interface DbAISettings {
  id: number;
  provider: string;
  apiKey: string | null;
  baseUrl: string | null;
  model: string | null;
  active: boolean;
  updatedAt: Date;
  updatedBy: string | null;
}

async function loadOrInit(): Promise<DbAISettings> {
  const existing = await prisma.aISettings.findUnique({ where: { id: 1 } });
  if (existing) return existing;
  return prisma.aISettings.create({
    data: { id: 1, provider: 'ollama', active: false },
  });
}

function toDTO(row: DbAISettings): AISettingsDTO {
  return {
    provider: (PROVIDERS.includes(row.provider as AIProvider) ? row.provider : 'ollama') as AIProvider,
    baseUrl: row.baseUrl,
    model: row.model,
    active: row.active,
    hasApiKey: !!row.apiKey,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    updatedBy: row.updatedBy,
  };
}

router.get('/ai', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const row = await loadOrInit();
    res.json(toDTO(row));
  } catch (err) {
    next(err);
  }
});

const updateSchema = z.object({
  provider: z.enum(PROVIDERS).optional(),
  // Empty string means "clear the key". Undefined means "keep current".
  apiKey: z.string().max(2048).optional(),
  baseUrl: z.string().max(255).nullable().optional(),
  model: z.string().max(255).nullable().optional(),
  active: z.boolean().optional(),
});

router.patch('/ai', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    await loadOrInit();

    const data: Record<string, unknown> = {};
    if (parsed.data.provider !== undefined) data.provider = parsed.data.provider;
    if (parsed.data.baseUrl !== undefined) {
      data.baseUrl = parsed.data.baseUrl?.trim() || null;
    }
    if (parsed.data.model !== undefined) {
      data.model = parsed.data.model?.trim() || null;
    }
    if (parsed.data.active !== undefined) data.active = parsed.data.active;
    if (parsed.data.apiKey !== undefined) {
      // Empty string = clear; non-empty = set verbatim.
      data.apiKey = parsed.data.apiKey.length > 0 ? parsed.data.apiKey : null;
    }
    data.updatedBy = req.user!.email;

    const row = await prisma.aISettings.update({ where: { id: 1 }, data });
    res.json(toDTO(row));
  } catch (err) {
    next(err);
  }
});

const testSchema = z.object({
  provider: z.enum(PROVIDERS).optional(),
  apiKey: z.string().max(2048).optional(),
  baseUrl: z.string().max(255).nullable().optional(),
  model: z.string().max(255).nullable().optional(),
});

// Lists available models on the configured (or overridden) provider. Lighter
// than /ai/test — uses 0 tokens. Doubles as a cheap connectivity check.
router.post('/ai/models', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = testSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const saved = await loadOrInit();
    const cfg = mergeConfig(saved, {
      provider: parsed.data.provider,
      apiKey: parsed.data.apiKey,
      baseUrl: parsed.data.baseUrl,
      model: parsed.data.model,
    });
    const t0 = Date.now();
    let result: AIListModelsResult;
    try {
      const models = await listModels(cfg);
      result = {
        ok: true,
        provider: cfg.provider,
        models,
        count: models.length,
        latencyMs: Date.now() - t0,
        error: null,
      };
    } catch (err) {
      result = {
        ok: false,
        provider: cfg.provider,
        models: [],
        count: 0,
        latencyMs: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/ai/test', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = testSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const saved = await loadOrInit();
    // Build the effective config — overrides win when present (lets the user
    // try a new key without persisting first).
    const cfg = mergeConfig(saved, {
      provider: parsed.data.provider,
      apiKey: parsed.data.apiKey,
      baseUrl: parsed.data.baseUrl,
      model: parsed.data.model,
    });

    const t0 = Date.now();
    let result: AITestResult;
    try {
      const r = await aiChat(cfg, 'Diga "olá" em uma palavra.');
      result = {
        ok: true,
        provider: cfg.provider,
        model: r.model,
        latencyMs: Date.now() - t0,
        reply: r.reply.slice(0, 500),
        error: null,
      };
    } catch (err) {
      result = {
        ok: false,
        provider: cfg.provider,
        model: cfg.model ?? null,
        latencyMs: Date.now() - t0,
        reply: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(8000),
      }),
    )
    .min(1)
    .max(50),
});

// Multi-turn chat using the persisted config. No persistence — caller holds
// the conversation in memory. Used by the testing chatbot in the AI page.
router.post('/ai/chat', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const saved = await loadOrInit();
    const cfg = mergeConfig(saved, {});
    const t0 = Date.now();
    let result: AIChatReply;
    try {
      const r = await aiChatMessages(cfg, parsed.data.messages);
      result = {
        ok: true,
        provider: cfg.provider,
        model: r.model,
        latencyMs: Date.now() - t0,
        reply: r.reply,
        error: null,
      };
    } catch (err) {
      result = {
        ok: false,
        provider: cfg.provider,
        model: cfg.model ?? null,
        latencyMs: Date.now() - t0,
        reply: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Streaming variant. Sends SSE events:
//   data: {"type":"chunk","text":"..."}
//   data: {"type":"done","model":"...","latencyMs":N,"provider":"..."}
//   data: {"type":"error","error":"..."}
// Front-end consumes via fetch + ReadableStream (EventSource não suporta POST
// nem header Authorization).
router.post('/ai/chat/stream', async (req: Request, res: Response, next: NextFunction) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten()));
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx/proxy buffering
  res.flushHeaders?.();

  const send = (obj: unknown) => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  // Aborta o upstream se o cliente desconectar. Uso res.on('close') — req.on
  // ('close') dispara assim que express.json() termina de ler o body.
  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  const saved = await loadOrInit();
  const cfg = mergeConfig(saved, {});
  const t0 = Date.now();
  try {
    const { model } = await aiChatStream(
      cfg,
      parsed.data.messages,
      (text) => send({ type: 'chunk', text }),
      ac.signal,
    );
    send({ type: 'done', model, provider: cfg.provider, latencyMs: Date.now() - t0 });
  } catch (err) {
    send({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
  res.end();
});

// ── System settings (admin) ─────────────────────────────────────────────
//
// Atualmente expõe só a política de retenção de atividades. Outras
// configurações globais (limites de upload, defaults de produto, etc.)
// vão entrando aqui conforme aparecem.

router.get('/system', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const s = await getSystemSettings();
    res.json(toSystemSettingsDTO(s));
  } catch (err) {
    next(err);
  }
});

const systemPatchSchema = z.object({
  activityRetentionDays: z.number().int().min(1).max(3650).optional(),
  activityRetentionMaxRows: z.number().int().min(100).max(1_000_000).optional(),
  brandAccent: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, 'backend-api:validation.invalid_color')
    .optional(),
  brandFont: z.string().min(1).max(80).optional(),
  brandThemeDefault: z.enum(['dark', 'light']).optional(),
  defaultPingCronExpr: z.string().min(3).max(120).optional(),
  roadmapAiDescribe: z.boolean().optional(),
});

router.patch('/system', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = systemPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // Valida o cron antes de gravar pra não deixar valor quebrado no banco.
    if (parsed.data.defaultPingCronExpr !== undefined) {
      const { isValidCron } = await import('@/lib/scheduledShell');
      if (!isValidCron(parsed.data.defaultPingCronExpr)) {
        throw new ValidationError(t('backend-api:common.invalid_cron', { expr: parsed.data.defaultPingCronExpr }));
      }
    }
    const email = (req as Request & { user?: { email?: string } }).user?.email ?? 'admin';
    await upsertSystemSettings(parsed.data, email);
    const s = await getSystemSettings();
    res.json(toSystemSettingsDTO(s));
  } catch (err) {
    next(err);
  }
});

/**
 * Reaplica o `defaultPingCronExpr` atual nos probes que ainda têm nome
 * `Ping (default)` — preserva customizações do usuário. Útil pra propagar
 * mudança de período em servidores existentes sem precisar editar 1 por 1.
 */
router.post(
  '/system/reapply-default-probes',
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const { reapplyDefaultPingCron } = await import('@/lib/scheduledShell');
      const result = await reapplyDefaultPingCron();
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Dispara o purge sob demanda — útil pra admin testar a política depois
 * de mudar os valores. Roda síncrono e retorna o resumo do que foi
 * removido.
 */
router.post('/system/purge-activities', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await runPurgeOnce();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── SMTP (admin) ────────────────────────────────────────────────────────

import { getSmtpSettings, toSmtpSettingsDTO, upsertSmtpSettings, sendMail } from '@/lib/smtp';
import {
  emailCaption,
  emailHeading,
  emailHighlightBox,
  emailMonoBigLine,
  emailParagraph,
  makeTheme,
  renderBrandedEmail,
} from '@/lib/emailTemplate';
import {
  bcp47ForLocale,
  parseUserPreferences,
  pickEmailLocale,
  smtpTestStrings,
} from '@/lib/emailI18n';

router.get('/smtp', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const s = await getSmtpSettings();
    res.json(toSmtpSettingsDTO(s));
  } catch (err) {
    next(err);
  }
});

const smtpPatchSchema = z.object({
  provider: z.enum(['smtp', 'mailbaby', 'ses']).optional(),
  // mail.baby
  apiKey: z.string().min(1).max(500).optional(),
  baseUrl: z.string().url('backend-api:validation.invalid_url').max(500).optional(),
  // SMTP genérico — host é hostname ou IP, sem esquema/porta/caminho.
  smtpHost: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[A-Za-z0-9.\-:\[\]]+$/, 'backend-api:validation.invalid_host')
    .optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
  smtpSecurity: z.enum(['starttls', 'tls', 'none']).optional(),
  // String vazia = limpar usuário e senha (relay sem autenticação).
  smtpUser: z.string().trim().max(255).optional(),
  smtpPass: z.string().min(1).max(500).optional(),
  // Amazon SES
  sesRegion: z
    .string()
    .trim()
    .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'backend-api:validation.invalid_region')
    .optional(),
  sesAccessKeyId: z.string().trim().min(16).max(128).regex(/^[A-Z0-9]+$/, 'backend-api:validation.invalid_access_key').optional(),
  sesSecretAccessKey: z.string().trim().min(1).max(500).optional(),
  fromEmail: z.string().email('backend-api:validation.invalid_email').max(255).optional(),
  fromName: z.string().max(120).optional(),
  active: z.boolean().optional(),
});

router.patch('/smtp', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = smtpPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const email = (req as Request & { user?: { email?: string } }).user?.email ?? 'admin';
    await upsertSmtpSettings(parsed.data, email);
    const s = await getSmtpSettings();
    res.json(toSmtpSettingsDTO(s));
  } catch (err) {
    next(err);
  }
});

const smtpTestSchema = z.object({
  toEmail: z.string().email('backend-api:validation.invalid_email'),
  toName: z.string().max(120).optional(),
  subject: z.string().max(200).optional(),
  body: z.string().max(5000).optional(),
});

/**
 * Envia 1 email de teste com a configuração salva. Não modifica nada.
 */
router.post('/smtp/test', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = smtpTestSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // Renderiza com o template branded compartilhado — o user vê o
    // visual real dos emails do sCenter (mesmo layout da verificação,
    // alertas, etc.). Brand accent vem do SystemSettings.
    //
    // Locale: pref do admin (UserPreferences.locale) > Accept-Language >
    // default. Mesma cascata de `pickEmailLocale` — mantém consistência
    // com o resto dos emails transacionais.
    const sys = await getSystemSettings();
    const theme = makeTheme(sys.brandAccent || '#f97316');

    const adminUid = req.user?.uid ?? null;
    const adminUser = adminUid
      ? await prisma.user.findUnique({
          where: { id: adminUid },
          select: { preferencesJson: true },
        })
      : null;
    const locale = pickEmailLocale({
      preferences: parseUserPreferences(adminUser?.preferencesJson),
      acceptLanguageHeader: (req.headers['accept-language'] as string | undefined) ?? null,
    });
    const L = smtpTestStrings(locale);
    const subject = parsed.data.subject ?? L.defaultSubject;

    // UUID pré-gerado pra impressão no footer bater com o EmailLog.
    const uuid = randomUUID();
    const sentAt = new Date();
    // Stamp formatado no locale do user — o `toLocaleString` aceita
    // BCP-47 (pt-BR, en-US, es-419) e devolve a string apropriada.
    const nowStamp = sentAt.toLocaleString(bcp47ForLocale(locale), {
      timeZone: 'America/Sao_Paulo',
    });

    const bodyHtml = parsed.data.body
      ? parsed.data.body
      : renderBrandedEmail({
          title: subject,
          locale,
          tag: L.tag,
          theme,
          uuid,
          sentAt,
          bodyHtml: [
            emailHeading(L.heading, theme),
            emailParagraph(L.introHtml, theme),
            emailHighlightBox(
              emailMonoBigLine(L.monoOk, theme) +
                emailCaption(L.captionSentAt(nowStamp), theme),
              theme,
            ),
            emailParagraph(L.bodyLayout, theme),
            emailParagraph(L.bodyBrandAccentHint, theme, { muted: true }),
          ].join('\n'),
        });

    const sourceIp =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      null;

    const result = await sendMail({
      to: { email: parsed.data.toEmail, name: parsed.data.toName },
      subject,
      body: bodyHtml,
      kind: 'smtp-test',
      uuid,
      sourceIp,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── Proxy outbound (webshare etc.) ─────────────────────────────────────

import { getProxySettings, invalidateProxyCache, probeViaProxy } from '@/lib/proxy';

router.get('/proxy', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await getProxySettings());
  } catch (err) {
    next(err);
  }
});

const proxyPatchSchema = z.object({
  protocol: z.enum(['http', 'socks5']).optional(),
  host: z.string().max(255).nullable().optional(),
  port: z.coerce.number().int().min(1).max(65535).nullable().optional(),
  username: z.string().max(255).nullable().optional(),
  // Empty string → limpar password. Omitido → mantém atual.
  password: z.string().max(500).nullable().optional(),
  active: z.boolean().optional(),
  provider: z.string().max(60).optional(),
});

router.patch('/proxy', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = proxyPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const email = (req as Request & { user?: { email?: string } }).user?.email ?? 'admin';
    const data: Record<string, unknown> = { updatedBy: email };
    for (const k of ['protocol', 'host', 'port', 'username', 'active', 'provider'] as const) {
      if (parsed.data[k] !== undefined) data[k] = parsed.data[k];
    }
    // Password: tratamento especial. Empty string → null (limpar). Undefined
    // → não mexe. Outros → grava.
    if (parsed.data.password !== undefined) {
      data.password = parsed.data.password === '' ? null : parsed.data.password;
    }
    await prisma.proxySettings.upsert({
      where: { id: 1 },
      update: data,
      create: { id: 1, ...data },
    });
    invalidateProxyCache();
    res.json(await getProxySettings());
  } catch (err) {
    next(err);
  }
});

const proxyTestSchema = z.object({
  /** Quando presente, testa esses valores em vez da config gravada — útil
   *  pra validar credenciais antes de salvar. */
  override: z
    .object({
      protocol: z.enum(['http', 'socks5']),
      host: z.string().min(1).max(255),
      port: z.coerce.number().int().min(1).max(65535),
      username: z.string().max(255).nullable().optional(),
      password: z.string().max(500).nullable().optional(),
    })
    .optional(),
  /** URL alvo do probe — default ipify (devolve o IP visto, ótimo pra
   *  confirmar que o tráfego passou pelo proxy mesmo). */
  target: z.string().url().optional(),
  timeoutMs: z.coerce.number().int().min(500).max(30_000).optional(),
});

router.post('/proxy/test', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = proxyTestSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const result = await probeViaProxy({
      target: parsed.data.target,
      timeoutMs: parsed.data.timeoutMs,
      override: parsed.data.override
        ? {
            protocol: parsed.data.override.protocol,
            host: parsed.data.override.host,
            port: parsed.data.override.port,
            username: parsed.data.override.username ?? null,
            password: parsed.data.override.password ?? null,
          }
        : undefined,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── Object Storage (S3-compatible, default Magalu Cloud) ───────────────

import {
  getObjectStorageSettings,
  testObjectStorage,
  createBucketInStorage,
} from '@/lib/objectStorage';

router.get('/object-storage', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await getObjectStorageSettings());
  } catch (err) {
    next(err);
  }
});

const objectStoragePatchSchema = z.object({
  provider: z.string().max(60).optional(),
  endpoint: z.string().max(500).nullable().optional(),
  region: z.string().max(60).nullable().optional(),
  accessKey: z.string().max(255).nullable().optional(),
  // Empty string → limpar secret. Omitido → mantém atual.
  secretKey: z.string().max(500).nullable().optional(),
  defaultBucket: z.string().max(200).nullable().optional(),
  ticketsBucket: z.string().max(200).nullable().optional(),
  backupsBucket: z.string().max(200).nullable().optional(),
  pathStyle: z.boolean().optional(),
  active: z.boolean().optional(),
});

router.patch('/object-storage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = objectStoragePatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const email = (req as Request & { user?: { email?: string } }).user?.email ?? 'admin';
    const data: Record<string, unknown> = { updatedBy: email };
    for (const k of [
      'provider',
      'endpoint',
      'region',
      'accessKey',
      'defaultBucket',
      'ticketsBucket',
      'backupsBucket',
      'pathStyle',
      'active',
    ] as const) {
      if (parsed.data[k] !== undefined) data[k] = parsed.data[k];
    }
    if (parsed.data.secretKey !== undefined) {
      data.secretKey = parsed.data.secretKey === '' ? null : parsed.data.secretKey;
    }
    await prisma.objectStorageSettings.upsert({
      where: { id: 1 },
      update: data,
      create: { id: 1, ...data },
    });
    res.json(await getObjectStorageSettings());
  } catch (err) {
    next(err);
  }
});

const objectStorageTestSchema = z.object({
  override: z
    .object({
      endpoint: z.string().max(500),
      region: z.string().max(60),
      accessKey: z.string().max(255),
      secretKey: z.string().max(500).nullable().optional(),
      pathStyle: z.boolean().optional(),
    })
    .optional(),
});

router.post('/object-storage/test', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = objectStorageTestSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const result = await testObjectStorage({
      override: parsed.data.override
        ? {
            endpoint: parsed.data.override.endpoint,
            region: parsed.data.override.region,
            accessKey: parsed.data.override.accessKey,
            secretKey: parsed.data.override.secretKey ?? '',
            pathStyle: parsed.data.override.pathStyle,
          }
        : undefined,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const createBucketSchema = z.object({ bucket: z.string().min(1).max(200) });

router.post('/object-storage/bucket', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createBucketSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const result = await createBucketInStorage(parsed.data.bucket);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── CVE feeds (NVD + CISA KEV) ────────────────────────────────────────
//
// Settings ficam num singleton (`CveSettings`). API key nunca devolvida
// — só `hasApiKey: bool`. Endpoints:
//   GET    /admin/cve              → settings + summary do catálogo
//   PATCH  /admin/cve              → atualiza settings (kill switch, intervalo, api key)
//   POST   /admin/cve/test         → valida API key sem persistir
//   POST   /admin/cve/sync         → dispara sync agora (async, fire-and-forget)

import {
  getCveSettings,
  toCveSettingsDTO,
  upsertCveSettings,
} from '@/lib/cveSettings';
import { syncCisaKev, syncNvd, testNvdApiKey } from '@/lib/cveFeeds';
import { syncDebian, syncRedHat, syncUbuntu } from '@/lib/distroAdvisories';
import { matchAllServers, matchServer } from '@/lib/securityMatcher';

router.get('/cve', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const settings = await getCveSettings();
    // Resumo do catálogo
    const [total, bySev, kev, recent, advisoriesBySrc] = await Promise.all([
      prisma.cve.count(),
      prisma.cve.groupBy({
        by: ['severity'],
        _count: { _all: true },
      }),
      prisma.cve.count({ where: { inCisaKev: true } }),
      prisma.cveIngestLog.findMany({
        orderBy: { startedAt: 'desc' },
        take: 12,
      }),
      prisma.distroAdvisory.groupBy({
        by: ['source'],
        _count: { _all: true },
      }),
    ]);
    const advisoryCounts: Record<string, number> = {};
    for (const g of advisoriesBySrc) advisoryCounts[g.source] = g._count._all;
    const sevMap: Record<string, number> = {
      critical: 0, high: 0, medium: 0, low: 0, none: 0, unclassified: 0,
    };
    for (const g of bySev) {
      const key = g.severity ?? 'unclassified';
      sevMap[key] = (sevMap[key] ?? 0) + g._count._all;
    }
    res.json({
      settings: toCveSettingsDTO(settings),
      summary: {
        total,
        bySeverity: sevMap,
        inCisaKev: kev,
        advisories: {
          ubuntu: advisoryCounts.ubuntu ?? 0,
          rhel: advisoryCounts.rhel ?? 0,
          debian: advisoryCounts.debian ?? 0,
        },
        lastSyncAt: settings.lastSyncAt ? settings.lastSyncAt.toISOString() : null,
        recentLogs: recent.map((l) => ({
          source: l.source,
          startedAt: l.startedAt.toISOString(),
          finishedAt: l.finishedAt ? l.finishedAt.toISOString() : null,
          ok: l.ok,
          itemsFetched: l.itemsFetched,
          itemsInserted: l.itemsInserted,
          itemsUpdated: l.itemsUpdated,
          lastModEndDate: l.lastModEndDate ? l.lastModEndDate.toISOString() : null,
          error: l.error,
          durationSec: l.finishedAt
            ? Math.round((l.finishedAt.getTime() - l.startedAt.getTime()) / 1000)
            : null,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

const cveSettingsSchema = z.object({
  nvdApiKey: z.string().max(200).nullable().optional(),
  syncEnabled: z.boolean().optional(),
  syncIntervalMin: z.number().int().min(15).max(1440).optional(),
  initialBackfillDays: z.number().int().min(1).max(730).optional(),
});

router.patch('/cve', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = cveSettingsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // String vazia = limpar; trimmed.
    let nvdApiKey: string | null | undefined = parsed.data.nvdApiKey;
    if (typeof nvdApiKey === 'string') nvdApiKey = nvdApiKey.trim() || null;
    await upsertCveSettings(
      {
        ...parsed.data,
        ...(nvdApiKey !== undefined ? { nvdApiKey } : {}),
      },
      req.user?.email ?? 'unknown',
    );
    const fresh = await getCveSettings();
    res.json(toCveSettingsDTO(fresh));
  } catch (err) {
    next(err);
  }
});

const cveTestSchema = z.object({
  /** Quando ausente, testa SEM key (rate limit baixo). String vazia também. */
  apiKey: z.string().max(200).optional(),
});

router.post('/cve/test', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = cveTestSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // Se vier vazio explicitamente: testa sem key. Se omisso: usa a do banco.
    let keyToTest: string | null;
    if (parsed.data.apiKey === undefined) {
      const s = await getCveSettings();
      keyToTest = s.nvdApiKey;
    } else {
      keyToTest = parsed.data.apiKey.trim() || null;
    }
    const result = await testNvdApiKey(keyToTest);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/cve/sync', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    // Fire-and-forget. UI mostra "rodando..." e refresca o GET /admin/cve
    // até `lastSyncAt` mudar. Não bloqueamos a request HTTP — sync pode
    // durar minutos.
    void (async () => {
      const runs = [
        ['NVD', () => syncNvd()],
        ['CISA KEV', () => syncCisaKev()],
        ['Ubuntu USN', () => syncUbuntu()],
        ['RedHat Errata', () => syncRedHat()],
        ['Debian DSA', () => syncDebian()],
      ] as const;
      for (const [name, fn] of runs) {
        try {
          await fn();
        } catch (err) {
          console.warn(`[admin /cve/sync] ${name} falhou:`, err);
        }
      }
    })();
    res.json({ ok: true, hint: 'sync iniciado em background — recarregue em alguns minutos' });
  } catch (err) {
    next(err);
  }
});

// ── Security findings (matcher CVE × packages) ───────────────────────
//
// Listagem cross-workspace pro admin global. Filtros: severity, status,
// kev, serverId. Endpoint manual `/findings/match` força re-scan agora.

const findingsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  serverId: z.coerce.number().int().optional(),
  workspaceId: z.coerce.number().int().optional(),
  status: z.enum(['open', 'resolved', 'ignored']).optional(),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'unknown']).optional(),
  kevOnly: z.coerce.boolean().optional(),
});

router.get('/findings', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = findingsQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_query'), parsed.error.flatten());
    const { limit, serverId, workspaceId, status, severity, kevOnly } = parsed.data;
    const rows = await prisma.securityFinding.findMany({
      where: {
        ...(serverId ? { serverId } : {}),
        ...(workspaceId ? { workspaceId } : {}),
        ...(status ? { status } : { status: 'open' }), // default = só abertas
        ...(severity ? { severity } : {}),
        ...(kevOnly ? { inCisaKev: true } : {}),
      },
      include: {
        server: { select: { label: true, hostname: true, publicId: true } },
      },
      orderBy: [
        { inCisaKev: 'desc' },
        { cvss3Score: 'desc' },
        { lastSeenAt: 'desc' },
      ],
      take: limit,
    });
    res.json(
      rows.map((r) => ({
        publicId: r.publicId,
        workspaceId: r.workspaceId,
        server: r.server,
        cveId: r.cveId,
        severity: r.severity,
        cvss3Score: r.cvss3Score,
        inCisaKev: r.inCisaKev,
        packageName: r.packageName,
        installedVersion: r.installedVersion,
        fixedVersion: r.fixedVersion,
        advisorySource: r.advisorySource,
        advisoryId: r.advisoryId,
        status: r.status,
        firstSeenAt: r.firstSeenAt.toISOString(),
        lastSeenAt: r.lastSeenAt.toISOString(),
        resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.post('/findings/match', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const serverIdRaw = req.body?.serverId;
    if (serverIdRaw != null) {
      const id = parseInt(String(serverIdRaw), 10);
      if (!Number.isFinite(id)) throw new ValidationError(t('backend-api:admin.invalid_server_id'));
      const r = await matchServer(id);
      res.json(r);
      return;
    }
    // Sem serverId = match em todos (async fire-and-forget pra evitar
    // timeout em workspaces grandes).
    void matchAllServers().catch((err) =>
      console.warn('[admin /findings/match] global falhou:', err),
    );
    res.json({ ok: true, hint: 'matcher iniciado em background' });
  } catch (err) {
    next(err);
  }
});

// ── Email logs (auditoria de envios SMTP) ────────────────────────────
//
// Devolve os últimos N envios com response do provider. Pra debug
// ("o email saiu?", "qual foi o erro do mail.baby?") e suporte
// (usuário reporta UUID que recebeu → bate aqui).

const emailLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  kind: z.string().max(60).optional(),
  uuid: z.string().uuid().optional(),
  recipient: z.string().max(255).optional(),
  okOnly: z.coerce.boolean().optional(),
  failOnly: z.coerce.boolean().optional(),
});

router.get('/email-logs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = emailLogsQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_query'), parsed.error.flatten());
    const { limit, kind, uuid, recipient, okOnly, failOnly } = parsed.data;
    const rows = await prisma.emailLog.findMany({
      where: {
        ...(kind ? { kind } : {}),
        ...(uuid ? { uuid } : {}),
        ...(recipient ? { recipient: { contains: recipient, mode: 'insensitive' } } : {}),
        ...(okOnly ? { ok: true } : {}),
        ...(failOnly ? { ok: false } : {}),
      },
      orderBy: { sentAt: 'desc' },
      take: limit,
    });
    res.json(
      rows.map((r) => ({
        uuid: r.uuid,
        kind: r.kind,
        recipient: r.recipient,
        subject: r.subject,
        ok: r.ok,
        providerMessageId: r.providerMessageId,
        providerHttpStatus: r.providerHttpStatus,
        providerResponse: r.providerResponse,
        latencyMs: r.latencyMs,
        workspaceId: r.workspaceId,
        sourceIp: r.sourceIp,
        sentAt: r.sentAt.toISOString(),
      })),
    );
  } catch (err) {
    next(err);
  }
});

// ── Users (admin) ───────────────────────────────────────────────────
//
// Listagem global: admin enxerga TODOS os workspaces. Soft-delete dos
// workspaces NÃO esconde os users — o filtro `activeOnly` resolve.
// Mudança de role é a única mutation por enquanto; "deletar user"
// fica out-of-scope (delete em cascade rebenta dados de servidor).

import type {
  AdminUserDTO,
  AdminUsersResponse,
  AdminPlanDTO,
  AdminPlansResponse,
  FeatureCatalogEntry,
} from '@repo/types';
import {
  localizedFeatureCatalog,
  CORE_PLAN_CODES,
  isValidFeature,
  WILDCARD_FEATURE,
} from '@/lib/featureCatalog';

const usersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  role: z.enum(['admin', 'user']).optional(),
  subscriptionStatus: z.enum(['trialing', 'active', 'past_due', 'canceled', 'none']).optional(),
  activeOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => (v == null ? undefined : v === true || v === 'true')),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

router.get('/users', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = usersQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_query'), parsed.error.flatten());
    const { q, role, subscriptionStatus, activeOnly } = parsed.data;
    const limit = parsed.data.limit ?? 100;
    const offset = parsed.data.offset ?? 0;

    // where dinâmico — sem joins forçados, Prisma escolhe o plano de query
    // bom o suficiente pra alguns milhares de users (admin não vai paginar
    // muito; é pra ter visibilidade, não dashboard de BI).
    const where: Record<string, unknown> = {};
    if (role) where.role = role;
    if (q) {
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
        { workspace: { name: { contains: q, mode: 'insensitive' } } },
        { workspace: { slug: { contains: q, mode: 'insensitive' } } },
      ];
    }
    if (activeOnly === true) where.workspace = { ...(where.workspace as object | undefined), deletedAt: null };
    if (activeOnly === false) where.workspace = { ...(where.workspace as object | undefined), deletedAt: { not: null } };

    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        include: {
          workspace: {
            include: {
              subscription: { include: { plan: true } },
              _count: { select: { servers: true } },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    // Filtro de subscription rola in-memory pra evitar where Prisma complexo
    // — admin não roda volumetria absurda aqui.
    const filtered = subscriptionStatus
      ? rows.filter((u) => {
          const sub = u.workspace.subscription;
          const status = sub ? sub.status : 'none';
          return status === subscriptionStatus;
        })
      : rows;

    const out: AdminUserDTO[] = filtered.map((u) => {
      const sub = u.workspace.subscription;
      let locale: AdminUserDTO['locale'] = null;
      if (u.preferencesJson) {
        try {
          const p = JSON.parse(u.preferencesJson) as { locale?: AdminUserDTO['locale'] };
          if (isSupportedLocale(p.locale)) locale = p.locale;
        } catch {
          // ignore
        }
      }
      return {
        id: u.id,
        publicId: u.publicId,
        email: u.email,
        name: u.name,
        role: u.role as AdminUserDTO['role'],
        createdAt: u.createdAt.toISOString(),
        // Legado: rows criadas antes da coluna `emailVerifiedAt` existir
        // têm NULL. Como o User só nasce via /signup/verify, tratamos
        // NULL como verificado em `createdAt` (proxy seguro).
        emailVerifiedAt: (u.emailVerifiedAt ?? u.createdAt).toISOString(),
        workspace: {
          id: u.workspace.id,
          publicId: u.workspace.publicId,
          name: u.workspace.name,
          slug: u.workspace.slug,
          planCode: u.workspace.plan,
          serverLimit: u.workspace.serverLimit,
          deletedAt: u.workspace.deletedAt ? u.workspace.deletedAt.toISOString() : null,
        },
        subscription: sub
          ? {
              planCode: sub.plan.code,
              status: sub.status as 'trialing' | 'active' | 'past_due' | 'canceled' | 'none',
              trialEndsAt: sub.trialEndsAt ? sub.trialEndsAt.toISOString() : null,
              currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
              lifetime: sub.lifetime,
            }
          : null,
        serverCount: u.workspace._count.servers,
        locale,
      };
    });

    const response: AdminUsersResponse = { users: out, total };
    res.json(response);
  } catch (err) {
    next(err);
  }
});

const userPatchSchema = z.object({
  role: z.enum(['admin', 'user']).optional(),
});

router.patch('/users/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = userPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // Segurança: o admin não pode tirar a própria role admin — evita
    // se trancar fora do próprio painel.
    if (parsed.data.role && parsed.data.role !== 'admin' && req.user?.uid === id) {
      throw new ValidationError(t('backend-api:admin.cannot_remove_own_admin'));
    }
    const target = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!target) throw new ValidationError(t('backend-api:common.user_not_found'));
    await prisma.user.update({ where: { id }, data: parsed.data });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Remove um usuário. Bloqueios:
 *   • self-delete (admin tentando se apagar)
 *   • owner de workspace (papel 'owner') — orfanaria o workspace
 * O modelo `User` não tem dependências FK saindo dele (preferences é
 * coluna inline), então o `delete` é seguro sem cascade extra.
 */
router.delete('/users/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError(t('backend-api:common.invalid_id'));
    if (req.user?.uid === id) {
      throw new ValidationError(t('backend-api:admin.cannot_delete_self'));
    }
    const target = await prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true, workspaceId: true },
    });
    if (!target) throw new ValidationError(t('backend-api:common.user_not_found'));

    // Owner = dono do workspace. Como cada conta normalmente é 1 user =
    // 1 workspace, "excluir o owner" significa desativar a conta inteira:
    // soft-delete do workspace (deletedAt). Reversível, preserva dados, e
    // bloqueia login/refresh (guard em auth.ts). O workspace 1 (interno)
    // é protegido.
    if (target.role === 'owner') {
      if (target.workspaceId === 1) {
        throw new ValidationError(t('backend-api:admin.internal_workspace_protected'));
      }
      await prisma.workspace.update({
        where: { id: target.workspaceId },
        data: { deletedAt: new Date() },
      });
      await invalidateEntitlements(target.workspaceId);
      res.json({ ok: true, softDeletedWorkspace: true });
      return;
    }

    // Membro não-owner: remove só o registro do usuário; workspace fica.
    await prisma.user.delete({ where: { id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Troca de plano de um usuário (admin override). Plano vive no workspace,
// então mexe em Workspace.plan + WorkspaceSubscription. Aplica na hora,
// sem gateway (cortesia). Founder vira lifetime.
const userPlanSchema = z.object({ planCode: z.string().trim().min(2).max(40) });

router.patch('/users/:id/plan', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = userPlanSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, workspaceId: true },
    });
    if (!user) throw new ValidationError(t('backend-api:common.user_not_found'));

    const plan = await prisma.plan.findUnique({ where: { code: parsed.data.planCode } });
    if (!plan || !plan.active) throw new ValidationError(t('backend-api:common.plan_unavailable'));
    const isFounder = plan.code === 'founder';

    await prisma.$transaction(async (tx) => {
      await tx.workspace.update({
        where: { id: user.workspaceId },
        data: { plan: plan.code, serverLimit: plan.maxServers },
      });
      await tx.workspaceSubscription.upsert({
        where: { workspaceId: user.workspaceId },
        update: {
          planId: plan.id,
          status: 'active',
          trialEndsAt: null,
          lifetime: isFounder,
          cancelAtPeriodEnd: false,
          canceledAt: null,
          pendingPlanId: null,
        },
        create: {
          workspaceId: user.workspaceId,
          planId: plan.id,
          status: 'active',
          lifetime: isFounder,
        },
      });
    });

    await invalidateEntitlements(user.workspaceId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── Cancelar assinatura paga (admin) ────────────────────────────────
//
// Dois modos:
//   • immediate  — volta pro Free AGORA + anula faturas em aberto.
//   • period_end — mantém o plano até currentPeriodEnd; o sweep rebaixa
//     quando vencer. Também anula faturas em aberto e para a renovação.
// O cancelamento no gateway é best-effort: se falhar (ref velha/gateway
// off), seguimos com o efeito local pra não travar a ação do admin.
const cancelPlanSchema = z.object({ mode: z.enum(['immediate', 'period_end']) });

router.post('/users/:id/plan/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = cancelPlanSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const user = await prisma.user.findUnique({ where: { id }, select: { workspaceId: true } });
    if (!user) throw new ValidationError(t('backend-api:common.user_not_found'));

    const sub = await prisma.workspaceSubscription.findUnique({
      where: { workspaceId: user.workspaceId },
      include: { plan: { select: { code: true } } },
    });
    if (!sub) throw new ValidationError(t('backend-api:admin.workspace_no_subscription'));
    if (sub.lifetime) throw new ValidationError(t('backend-api:admin.lifetime_not_cancelable'));
    if (sub.plan.code === 'free') throw new ValidationError(t('backend-api:admin.already_free'));

    const now = new Date();
    // period_end só faz sentido com período futuro; senão vira immediate.
    const periodEndValid = !!sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() > now.getTime();
    const mode = parsed.data.mode === 'period_end' && periodEndValid ? 'period_end' : 'immediate';

    // 1. Cancela no gateway (best-effort).
    const provider: GatewayProvider = sub.activeProvider === 'stripe' ? 'stripe' : 'abacatepay';
    const activeId = provider === 'stripe' ? sub.stripeSubscriptionId : sub.abacateSubscriptionId;
    if (activeId) {
      try {
        await getGateway(provider).cancelSubscription(activeId, { atPeriodEnd: mode === 'period_end' });
      } catch (err) {
        console.warn('[admin.cancel] cancelamento no gateway falhou (seguindo local):', err);
      }
    }

    // 2. Anula faturas não pagas.
    const voided = await prisma.invoice.updateMany({
      where: { workspaceId: user.workspaceId, status: { in: ['open', 'draft'] } },
      data: { status: 'void' },
    });

    // 3. Efeito local.
    let effectiveUntil: string | null = null;
    if (mode === 'immediate') {
      const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
      if (!freePlan) throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));
      await prisma.$transaction([
        prisma.workspaceSubscription.update({
          where: { id: sub.id },
          data: {
            planId: freePlan.id,
            status: 'canceled',
            canceledAt: now,
            cancelAtPeriodEnd: false,
            pendingPlanId: null,
            pendingAbacateSubscriptionId: null,
            pendingStripeSubscriptionId: null,
            activeProvider: null,
          },
        }),
        prisma.workspace.update({
          where: { id: user.workspaceId },
          data: { plan: freePlan.code, serverLimit: freePlan.maxServers },
        }),
      ]);
    } else {
      // Mantém o plano + acesso até o fim do período; o sweep rebaixa depois.
      await prisma.workspaceSubscription.update({
        where: { id: sub.id },
        data: { cancelAtPeriodEnd: true, canceledAt: now },
      });
      effectiveUntil = sub.currentPeriodEnd!.toISOString();
    }

    await invalidateEntitlements(user.workspaceId);
    res.json({ ok: true, mode, voidedInvoices: voided.count, effectiveUntil });
  } catch (err) {
    next(err);
  }
});

// ── Plans (admin) ───────────────────────────────────────────────────
//
// CRUD do catálogo de planos. Regras:
//   • Planos core (free/pro/founder) não podem ser deletados nem ter
//     `code` alterado — só preço, features, name, maxServers, etc.
//   • `*` (wildcard) na lista de features é válido só pra founder OU
//     planos custom que o admin escolher explicitamente.
//   • Deletar exige zero subscriptions ativas — senão 409.

function toPlanDTO(
  p: {
    id: number;
    code: string;
    name: string;
    maxServers: number | null;
    features: string[];
    monthlyPriceCents: number;
    publiclyListed: boolean;
    active: boolean;
    createdAt: Date;
    updatedAt: Date;
  },
  subscriberCount: number,
  usdPriceCents: number | null = null,
): AdminPlanDTO {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    maxServers: p.maxServers,
    features: p.features,
    monthlyPriceCents: p.monthlyPriceCents,
    usdPriceCents,
    publiclyListed: p.publiclyListed,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    subscriberCount,
    isCore: CORE_PLAN_CODES.has(p.code),
  };
}

/** Upsert do preço USD (PlanPrice). amount<=0 remove. Zera o
 *  gatewayPriceId quando o valor muda (Stripe Price é imutável → recria). */
async function setUsdPrice(planId: number, amountCents: number): Promise<void> {
  if (amountCents <= 0) {
    await prisma.planPrice.deleteMany({ where: { planId, currency: 'USD' } });
    return;
  }
  const existing = await prisma.planPrice.findUnique({
    where: { planId_currency: { planId, currency: 'USD' } },
  });
  await prisma.planPrice.upsert({
    where: { planId_currency: { planId, currency: 'USD' } },
    create: { planId, currency: 'USD', amountCents, gatewayProvider: 'stripe' },
    update: {
      amountCents,
      // valor mudou → ref antiga do Stripe fica obsoleta.
      ...(existing && existing.amountCents !== amountCents ? { gatewayPriceId: null } : {}),
    },
  });
}

async function usdPriceOf(planId: number): Promise<number | null> {
  const pp = await prisma.planPrice.findUnique({
    where: { planId_currency: { planId, currency: 'USD' } },
    select: { amountCents: true },
  });
  return pp?.amountCents ?? null;
}

router.get('/plans', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = await prisma.plan.findMany({
      orderBy: { monthlyPriceCents: 'asc' },
      include: {
        _count: { select: { subscriptions: true } },
        prices: { where: { currency: 'USD' }, select: { amountCents: true } },
      },
    });
    const plans = rows.map((p) =>
      toPlanDTO(p, p._count.subscriptions, p.prices[0]?.amountCents ?? null),
    );
    const features: FeatureCatalogEntry[] = localizedFeatureCatalog();
    const response: AdminPlansResponse = { plans, features };
    res.json(response);
  } catch (err) {
    next(err);
  }
});

const featuresSchema = z
  .array(z.string().max(80))
  .max(50)
  .refine((arr) => arr.every(isValidFeature), {
    message: 'backend-api:validation.invalid_feature_code',
  })
  .refine((arr) => !(arr.includes(WILDCARD_FEATURE) && arr.length > 1), {
    message: 'backend-api:validation.wildcard_exclusive',
  });

const planCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z][a-z0-9-]*$/, 'backend-api:validation.invalid_plan_code'),
  name: z.string().trim().min(2).max(120),
  maxServers: z.number().int().nonnegative().max(100000).nullable(),
  features: featuresSchema,
  monthlyPriceCents: z.number().int().nonnegative().max(10_000_000),
  usdPriceCents: z.number().int().nonnegative().max(10_000_000).optional(),
  publiclyListed: z.boolean().optional(),
  active: z.boolean().optional(),
});

router.post('/plans', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = planCreateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const { code } = parsed.data;
    const existing = await prisma.plan.findUnique({ where: { code } });
    if (existing) throw new ValidationError(t('backend-api:admin.plan_code_exists', { code }));
    const created = await prisma.plan.create({
      data: {
        code,
        name: parsed.data.name,
        maxServers: parsed.data.maxServers,
        features: parsed.data.features,
        monthlyPriceCents: parsed.data.monthlyPriceCents,
        publiclyListed: parsed.data.publiclyListed ?? true,
        active: parsed.data.active ?? true,
      },
    });
    if (parsed.data.usdPriceCents !== undefined) {
      await setUsdPrice(created.id, parsed.data.usdPriceCents);
    }
    res.status(201).json(toPlanDTO(created, 0, await usdPriceOf(created.id)));
  } catch (err) {
    next(err);
  }
});

const planPatchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  maxServers: z.number().int().nonnegative().max(100000).nullable().optional(),
  features: featuresSchema.optional(),
  monthlyPriceCents: z.number().int().nonnegative().max(10_000_000).optional(),
  usdPriceCents: z.number().int().nonnegative().max(10_000_000).optional(),
  publiclyListed: z.boolean().optional(),
  active: z.boolean().optional(),
});

router.patch('/plans/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = planPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const existing = await prisma.plan.findUnique({
      where: { id },
      include: { _count: { select: { subscriptions: true } } },
    });
    if (!existing) throw new ValidationError(t('backend-api:admin.plan_not_found'));
    // Core não pode ser inativado — quebraria signup/free flow.
    if (CORE_PLAN_CODES.has(existing.code) && parsed.data.active === false) {
      throw new ValidationError(t('backend-api:admin.core_plan_no_deactivate', { code: existing.code }));
    }
    // usdPriceCents não é coluna de Plan — vai pra PlanPrice.
    const { usdPriceCents, ...planData } = parsed.data;
    const updated = await prisma.plan.update({ where: { id }, data: planData });
    if (usdPriceCents !== undefined) await setUsdPrice(id, usdPriceCents);
    res.json(toPlanDTO(updated, existing._count.subscriptions, await usdPriceOf(id)));
  } catch (err) {
    next(err);
  }
});

router.delete('/plans/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id) || id <= 0) throw new ValidationError(t('backend-api:common.invalid_id'));
    const existing = await prisma.plan.findUnique({
      where: { id },
      include: { _count: { select: { subscriptions: true } } },
    });
    if (!existing) throw new ValidationError(t('backend-api:admin.plan_not_found'));
    if (CORE_PLAN_CODES.has(existing.code)) {
      throw new ValidationError(t('backend-api:admin.core_plan_no_delete', { code: existing.code }));
    }
    if (existing._count.subscriptions > 0) {
      throw new ValidationError(
        t('backend-api:admin.plan_in_use', { workspaces: existing._count.subscriptions }),
      );
    }
    await prisma.plan.delete({ where: { id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── Billing settings (admin) ────────────────────────────────────────
//
// Configuração dos gateways de pagamento (AbacatePay + Stripe), uma row
// por provider, + configs globais de trial (row "_global"). Campos
// sensíveis (`apiKey`/`publishableKey`/`webhookSecret`) são mascarados no
// GET; o PUT só sobrescreve quando o valor != `***`.
import { abacate } from '@/lib/gateways/abacatepay/client';
import { withStripe } from '@/lib/gateways/stripe/client';
import { BillingNotConfigured, GatewayApiError } from '@/lib/gateways/errors';
import { GLOBAL_SETTINGS } from '@/lib/gateways/settings';
import type {
  BillingProvider,
  BillingSettingsDTO,
  BillingSettingsResponse,
} from '@repo/types';

const MASKED = '***';
const GATEWAY_PROVIDERS: BillingProvider[] = ['abacatepay', 'stripe'];

function mask(v: string | null): string | null {
  if (!v) return null;
  if (v.length <= 4) return MASKED;
  return `${MASKED}${v.slice(-4)}`;
}

function apiBaseUrl(req: Request): string {
  const envBase = process.env.PUBLIC_API_URL?.replace(/\/$/, '');
  if (envBase) return envBase;
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol;
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.get('host');
  return `${proto}://${host}`;
}

function webhookUrlFor(req: Request, provider: BillingProvider): string {
  const base = apiBaseUrl(req);
  return provider === 'stripe'
    ? `${base}/api/billing/webhook/stripe`
    : `${base}/api/billing/webhook`;
}

async function loadGatewayDTO(provider: BillingProvider, req: Request): Promise<BillingSettingsDTO> {
  const row = await prisma.billingSettings.findUnique({ where: { provider } });
  return {
    provider,
    apiKey: mask(row?.apiKey ?? null),
    apiKeySet: !!row?.apiKey,
    publishableKey: mask(row?.publishableKey ?? null),
    publishableKeySet: !!row?.publishableKey,
    webhookSecret: mask(row?.webhookSecret ?? null),
    webhookSecretSet: !!row?.webhookSecret,
    webhookId: row?.webhookId ?? null,
    environment: row?.environment === 'live' ? 'live' : 'dev',
    active: row?.active ?? false,
    webhookEndpointUrl: webhookUrlFor(req, provider),
    updatedAt: row?.updatedAt?.toISOString() ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

async function loadBillingResponse(req: Request): Promise<BillingSettingsResponse> {
  const gateways = await Promise.all(GATEWAY_PROVIDERS.map((p) => loadGatewayDTO(p, req)));
  // Trial vive em "_global"; fallback pra row legada do abacatepay.
  const [globalRow, legacyRow] = await Promise.all([
    prisma.billingSettings.findUnique({ where: { provider: GLOBAL_SETTINGS } }),
    prisma.billingSettings.findUnique({ where: { provider: 'abacatepay' } }),
  ]);
  const trialRow = globalRow ?? legacyRow;
  return {
    gateways,
    trialEnabled: trialRow?.trialEnabled ?? false,
    trialDays: trialRow?.trialDays ?? 14,
  };
}

router.get('/billing-settings', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await loadBillingResponse(req));
  } catch (err) {
    next(err);
  }
});

const billingPatchSchema = z.object({
  provider: z.enum(['abacatepay', 'stripe']),
  // String vazia = limpar o campo. `***` = preservar valor atual.
  apiKey: z.string().max(500).optional(),
  publishableKey: z.string().max(500).optional(),
  webhookSecret: z.string().max(500).optional(),
  webhookId: z.string().max(120).nullable().optional(),
  environment: z.enum(['dev', 'live']).optional(),
  active: z.boolean().optional(),
});

/** Aplica a semântica de sentinel `***`/'' a um campo secreto. */
function applySecret(data: Record<string, unknown>, key: string, value: string | undefined): void {
  if (value === undefined || value === MASKED) return; // mantém
  data[key] = value === '' ? null : value;
}

router.put('/billing-settings', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = billingPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const provider = parsed.data.provider;

    const data: Record<string, unknown> = {};
    applySecret(data, 'apiKey', parsed.data.apiKey);
    applySecret(data, 'publishableKey', parsed.data.publishableKey);
    applySecret(data, 'webhookSecret', parsed.data.webhookSecret);
    if (parsed.data.webhookId !== undefined) data.webhookId = parsed.data.webhookId;
    if (parsed.data.environment !== undefined) data.environment = parsed.data.environment;
    if (parsed.data.active !== undefined) data.active = parsed.data.active;

    const email = (req as Request & { user?: { email?: string } }).user?.email ?? 'admin';
    data.updatedBy = email;

    await prisma.billingSettings.upsert({
      where: { provider },
      create: { provider, ...(data as Record<string, never>) },
      update: data,
    });

    res.json(await loadBillingResponse(req));
  } catch (err) {
    next(err);
  }
});

const billingTrialSchema = z.object({
  trialEnabled: z.boolean().optional(),
  trialDays: z.number().int().min(1).max(90).optional(),
});

/** Configs globais de trial (row "_global"). */
router.put('/billing-settings/trial', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = billingTrialSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const data: Record<string, unknown> = {};
    if (parsed.data.trialEnabled !== undefined) data.trialEnabled = parsed.data.trialEnabled;
    if (parsed.data.trialDays !== undefined) data.trialDays = parsed.data.trialDays;
    data.updatedBy = (req as Request & { user?: { email?: string } }).user?.email ?? 'admin';

    await prisma.billingSettings.upsert({
      where: { provider: GLOBAL_SETTINGS },
      create: { provider: GLOBAL_SETTINGS, ...(data as Record<string, never>) },
      update: data,
    });
    res.json(await loadBillingResponse(req));
  } catch (err) {
    next(err);
  }
});

const registerWebhookSchema = z.object({ provider: z.enum(['abacatepay', 'stripe']) });

/**
 * Registra (ou re-registra) o webhook no gateway escolhido e salva o
 * `webhookId` (+ signing secret, no Stripe) pra rotação posterior.
 */
router.post('/billing-settings/register-webhook', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = registerWebhookSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const provider = parsed.data.provider;

    const row = await prisma.billingSettings.findUnique({ where: { provider } });
    if (!row?.apiKey) throw new ValidationError(t('backend-api:admin.api_key_required_first'));

    const base = webhookUrlFor(req, provider);
    if (!base.startsWith('https://')) {
      throw new ValidationError(t('backend-api:admin.webhook_https_required'));
    }

    try {
      if (provider === 'stripe') {
        // Stripe: cria o endpoint via API; o signing secret (whsec_) só
        // volta na criação — guardamos como webhookSecret.
        const created = await withStripe('webhookEndpoints.create', (s) =>
          s.webhookEndpoints.create({
            url: base,
            enabled_events: [
              'checkout.session.completed',
              'invoice.paid',
              'invoice.payment_succeeded',
              'customer.subscription.deleted',
            ],
            description: 'sCenter',
          }),
        );
        await prisma.billingSettings.update({
          where: { provider },
          data: { webhookId: created.id, webhookSecret: created.secret ?? row.webhookSecret },
        });
      } else {
        // AbacatePay: o webhookSecret vai na query-string do endpoint
        // (camada 1 de autenticação). Precisa estar setado antes.
        if (!row.webhookSecret) {
          throw new ValidationError(t('backend-api:admin.webhook_secret_required_first'));
        }
        const endpoint = `${base}?webhookSecret=${encodeURIComponent(row.webhookSecret)}`;
        const created = await abacate.webhooks.register({
          name: 'sCenter',
          endpoint,
          secret: row.webhookSecret,
          events: [
            'checkout.completed',
            'checkout.refunded',
            'checkout.lost',
            'subscription.completed',
            'subscription.renewed',
            'subscription.cancelled',
            'subscription.trial_started',
            'transparent.completed',
          ],
        });
        await prisma.billingSettings.update({
          where: { provider },
          data: { webhookId: created.id },
        });
      }
      res.json(await loadBillingResponse(req));
    } catch (err) {
      if (err instanceof BillingNotConfigured) {
        throw new HttpError(503, t('backend-api:admin.billing_inactive'));
      }
      if (err instanceof GatewayApiError) {
        throw new HttpError(502, t('backend-api:billing.gateway_error', { message: err.message }));
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// ── Billing events (admin) ──────────────────────────────────────────
//
// Listagem unificada do log do gateway: webhooks recebidos +
// chamadas saindo. Útil pra debug ("PIX Automático not available"
// fica visível aqui sem precisar abrir o stdout do backend).
//
// Filtros suportados:
//   • ?type=webhook|outgoing   → segrega por direção
//   • ?status=ok|error         → ok = HTTP 2xx + processed; error = 4xx/5xx ou error col preenchida
//   • ?limit=N                 → default 100, max 500

router.get('/billing-events', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
    const limitQ = Number.parseInt(String(req.query.limit ?? '100'), 10);
    const limit = Math.min(500, Math.max(1, Number.isFinite(limitQ) ? limitQ : 100));

    const wantWebhook = type === '' || type === 'webhook';
    const wantOutgoing = type === '' || type === 'outgoing';

    const [webhooks, outgoing] = await Promise.all([
      wantWebhook
        ? prisma.billingWebhookEvent.findMany({
            orderBy: { receivedAt: 'desc' },
            take: limit,
            select: {
              id: true,
              publicId: true,
              eventId: true,
              eventType: true,
              processedAt: true,
              error: true,
              receivedAt: true,
            },
          })
        : Promise.resolve([]),
      wantOutgoing
        ? prisma.billingGatewayCall.findMany({
            orderBy: { createdAt: 'desc' },
            take: limit,
            select: {
              id: true,
              publicId: true,
              method: true,
              path: true,
              status: true,
              durationMs: true,
              error: true,
              workspaceId: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    type Row =
      | {
          kind: 'webhook';
          id: number;
          publicId: string;
          when: string;
          eventId: string;
          eventType: string;
          ok: boolean;
          summary: string;
        }
      | {
          kind: 'outgoing';
          id: number;
          publicId: string;
          when: string;
          method: string;
          path: string;
          status: number;
          durationMs: number;
          ok: boolean;
          summary: string;
          workspaceId: number | null;
        };

    const rows: Row[] = [];
    for (const w of webhooks) {
      const ok = w.processedAt != null && (w.error == null || w.error.startsWith('noop'));
      rows.push({
        kind: 'webhook',
        id: w.id,
        publicId: w.publicId,
        when: w.receivedAt.toISOString(),
        eventId: w.eventId,
        eventType: w.eventType,
        ok,
        summary: w.error ?? (w.processedAt ? 'processed' : 'pending'),
      });
    }
    for (const o of outgoing) {
      const ok = o.error == null && o.status >= 200 && o.status < 300;
      rows.push({
        kind: 'outgoing',
        id: o.id,
        publicId: o.publicId,
        when: o.createdAt.toISOString(),
        method: o.method,
        path: o.path,
        status: o.status,
        durationMs: o.durationMs,
        ok,
        summary: o.error ?? `HTTP ${o.status} · ${o.durationMs}ms`,
        workspaceId: o.workspaceId,
      });
    }

    // Ordem cronológica desc + filtro de status
    rows.sort((a, b) => b.when.localeCompare(a.when));
    const filtered = statusFilter
      ? rows.filter((r) => (statusFilter === 'ok' ? r.ok : !r.ok))
      : rows;

    res.json({ rows: filtered.slice(0, limit), total: rows.length });
  } catch (err) {
    next(err);
  }
});

router.get('/billing-events/:publicId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.publicId ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:admin.public_id_required'));
    // Tenta nos dois logs — só um vai bater.
    const [webhook, outgoing] = await Promise.all([
      prisma.billingWebhookEvent.findUnique({ where: { publicId } }),
      prisma.billingGatewayCall.findUnique({ where: { publicId } }),
    ]);
    if (webhook) {
      res.json({
        kind: 'webhook',
        eventId: webhook.eventId,
        eventType: webhook.eventType,
        receivedAt: webhook.receivedAt.toISOString(),
        processedAt: webhook.processedAt?.toISOString() ?? null,
        error: webhook.error,
        payload: safeJsonParse(webhook.payloadJson),
      });
      return;
    }
    if (outgoing) {
      res.json({
        kind: 'outgoing',
        method: outgoing.method,
        path: outgoing.path,
        status: outgoing.status,
        durationMs: outgoing.durationMs,
        error: outgoing.error,
        workspaceId: outgoing.workspaceId,
        createdAt: outgoing.createdAt.toISOString(),
        requestBody: outgoing.requestBody ? safeJsonParse(outgoing.requestBody) : null,
        responseBody: outgoing.responseBody ? safeJsonParse(outgoing.responseBody) : null,
      });
      return;
    }
    res.status(404).json({ error: t('backend-api:admin.event_not_found') });
  } catch (err) {
    next(err);
  }
});

// ── Google OAuth settings ───────────────────────────────────────────

router.get('/google-oauth', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const s = await getGoogleSettings();
    res.json({
      clientId: s.clientId,
      active: s.active,
      updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
      updatedBy: s.updatedBy,
    });
  } catch (err) {
    next(err);
  }
});

const googleOAuthPatchSchema = z.object({
  // String vazia limpa, undefined mantém.
  clientId: z.string().max(255).optional(),
  active: z.boolean().optional(),
});

router.patch('/google-oauth', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = googleOAuthPatchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // Bloqueio defensivo: ligar `active` sem clientId é incoerente — falhamos
    // cedo em vez de deixar o front renderizar um botão quebrado.
    if (parsed.data.active === true) {
      const current = await getGoogleSettings();
      const nextClientId =
        parsed.data.clientId !== undefined
          ? (parsed.data.clientId.trim() || null)
          : current.clientId;
      if (!nextClientId) {
        throw new ValidationError(t('backend-api:admin.client_id_required'));
      }
    }
    const s = await upsertGoogleSettings(parsed.data, req.user!.email);
    res.json({
      clientId: s.clientId,
      active: s.active,
      updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
      updatedBy: s.updatedBy,
    });
  } catch (err) {
    next(err);
  }
});

function safeJsonParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s; // mantém como string se não for JSON válido
  }
}

// ── Financeiro: dashboard + faturas (admin) ─────────────────────────
type RawInvoice = {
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
  planId: number;
  workspaceId: number;
};

/** Enriquece faturas com nome do workspace, e-mail do dono e nome do plano. */
async function enrichInvoices(invoices: RawInvoice[]): Promise<InvoiceDTO[]> {
  const wsIds = [...new Set(invoices.map((i) => i.workspaceId))];
  const planIds = [...new Set(invoices.map((i) => i.planId))];
  const [workspaces, plans, users] = await Promise.all([
    prisma.workspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, name: true } }),
    prisma.plan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({
      where: { workspaceId: { in: wsIds } },
      select: { workspaceId: true, email: true },
      orderBy: { id: 'asc' },
    }),
  ]);
  const wsName = new Map(workspaces.map((w) => [w.id, w.name]));
  const planName = new Map(plans.map((p) => [p.id, p.name]));
  const emailByWs = new Map<number, string>();
  for (const u of users) if (!emailByWs.has(u.workspaceId)) emailByWs.set(u.workspaceId, u.email);
  return invoices.map((i) => ({
    publicId: i.publicId,
    number: i.number ?? i.publicId,
    status: i.status as InvoiceDTO['status'],
    amountCents: i.amountCents,
    currency: i.currency,
    description: i.description,
    periodStart: i.periodStart.toISOString(),
    periodEnd: i.periodEnd.toISOString(),
    dueDate: i.dueDate?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
    createdAt: i.createdAt.toISOString(),
    planName: planName.get(i.planId) ?? null,
    workspaceId: i.workspaceId,
    workspaceName: wsName.get(i.workspaceId) ?? null,
    userEmail: emailByWs.get(i.workspaceId) ?? null,
  }));
}

router.get('/billing/dashboard', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [activeSubs, statusGroups, paidInvoices, recent] = await Promise.all([
      prisma.workspaceSubscription.findMany({
        where: { status: 'active', lifetime: false },
        include: { plan: { select: { code: true, name: true, monthlyPriceCents: true } } },
      }),
      prisma.workspaceSubscription.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.invoice.findMany({ where: { status: 'paid' }, select: { amountCents: true, paidAt: true } }),
      prisma.invoice.findMany({ where: { status: 'paid' }, orderBy: { paidAt: 'desc' }, take: 10 }),
    ]);

    let mrr = 0;
    const byPlan = new Map<string, { code: string; name: string; count: number; mrrCents: number }>();
    for (const s of activeSubs) {
      const price = s.plan?.monthlyPriceCents ?? 0;
      mrr += price;
      const code = s.plan?.code ?? 'unknown';
      const cur = byPlan.get(code) ?? { code, name: s.plan?.name ?? code, count: 0, mrrCents: 0 };
      cur.count += 1;
      cur.mrrCents += price;
      byPlan.set(code, cur);
    }

    let total = 0;
    let month = 0;
    const monthMap = new Map<string, number>();
    for (const inv of paidInvoices) {
      total += inv.amountCents;
      const d = inv.paidAt;
      if (d) {
        if (d >= monthStart) month += inv.amountCents;
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        monthMap.set(k, (monthMap.get(k) ?? 0) + inv.amountCents);
      }
    }
    const revenueByMonth: { month: string; cents: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      revenueByMonth.push({ month: k, cents: monthMap.get(k) ?? 0 });
    }

    const counts = { active: 0, trialing: 0, pastDue: 0, canceled: 0 };
    for (const g of statusGroups) {
      const c = g._count._all;
      if (g.status === 'active') counts.active = c;
      else if (g.status === 'trialing') counts.trialing = c;
      else if (g.status === 'past_due') counts.pastDue = c;
      else if (g.status === 'canceled') counts.canceled = c;
    }

    const out: AdminFinanceDashboard = {
      mrrCents: mrr,
      totalRevenueCents: total,
      monthRevenueCents: month,
      subscriptions: counts,
      planBreakdown: [...byPlan.values()].sort((a, b) => b.mrrCents - a.mrrCents),
      revenueByMonth,
      recentInvoices: await enrichInvoices(recent),
    };
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/billing/invoices', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const wid = req.query.workspaceId ? Number(req.query.workspaceId) : undefined;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Number(req.query.offset) || 0;
    const where = {
      ...(status ? { status } : {}),
      ...(wid && Number.isFinite(wid) ? { workspaceId: wid } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.invoice.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit, skip: offset }),
      prisma.invoice.count({ where }),
    ]);
    const out: InvoiceListResponse = { invoices: await enrichInvoices(rows), total };
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get(
  '/billing/invoices/:publicId/pdf',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await loadInvoicePdfData(req.params.publicId!);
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
