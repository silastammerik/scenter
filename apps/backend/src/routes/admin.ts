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
  AdminStatsDTO,
} from '@repo/types';
import { prisma } from '@/lib/prisma';
import { requireAuth, requireRole } from '@/middlewares/requireAuth';
import { ValidationError } from '@/lib/errors';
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
      activity24h,
      topCustomersRaw,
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
      prisma.activity.count({ where: { occurredAt: { gte: c24h } } }),
      // Clientes (dono do workspace) por nº de servidores — top 15.
      prisma.$queryRaw<{ name: string | null; email: string | null; servers: number }[]>`
        SELECT u.name AS name, u.email AS email, COUNT(s.id)::int AS servers
        FROM "Workspace" w
        LEFT JOIN "User" u ON u."workspaceId" = w.id AND u.role = 'owner'
        LEFT JOIN "Server" s ON s."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
        GROUP BY w.id, u.name, u.email
        ORDER BY servers DESC, u.email ASC
        LIMIT 15`,
    ]);

    const topCustomers = topCustomersRaw.map((r) => ({
      name: r.name ?? '—',
      email: r.email ?? '',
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
      topCustomers,
      security: { cveOpen, cveCritical, cveKev },
      alerts: { open: alertOpen, critical: alertCritical },
      collection: {
        heartbeat24h,
        lastCollectedAt: lastSnap?.collectedAt ? lastSnap.collectedAt.toISOString() : null,
      },
      activity: { last24h: activity24h },
      generatedAt: now.toISOString(),
    };
    res.json(stats);
  } catch (err) {
    next(err);
  }
});

const PROVIDERS = ['ollama', 'openai', 'anthropic', 'vllm', 'gemini', 'xai'] as const;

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
  deployInviteEnabled: z.boolean().optional(),
  deployInviteScheduleDays: z.string().max(200).optional(),
  deployInviteRepeatDays: z.number().int().min(0).max(3650).optional(),
  deployInviteMaxCount: z.number().int().min(0).max(100).optional(),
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
import { testNvdApiKey } from '@/lib/cveFeeds';
import { matchAllServers, matchServer } from '@/lib/securityMatcher';
import { effectiveSources } from '@/lib/vuln/findingStore';
import { runOsvForServer, sweepOsv } from '@/lib/vuln/osvRunner';
import {
  getSourceStatuses,
  isSourceRunActive,
  onCveSettingsChanged,
  runSources,
} from '@/lib/vuln/sourceRegistry';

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
      sources: await getSourceStatuses(),
      syncRunning: isSourceRunActive(),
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

const secretField = z.string().max(400).nullable().optional();

const cveSettingsSchema = z.object({
  nvdApiKey: z.string().max(200).nullable().optional(),
  githubToken: secretField,
  cveNowApiKey: secretField,
  nvdEnabled: z.boolean().optional(),
  kevEnabled: z.boolean().optional(),
  cveNowEnabled: z.boolean().optional(),
  osvEnabled: z.boolean().optional(),
  ghsaEnabled: z.boolean().optional(),
  distroEnabled: z.boolean().optional(),
  msrcEnabled: z.boolean().optional(),
  osvIncludeUnfixed: z.boolean().optional(),
  syncEnabled: z.boolean().optional(),
  syncIntervalMin: z.number().int().min(15).max(1440).optional(),
  initialBackfillDays: z.number().int().min(1).max(730).optional(),
});

/** Segredo de escrita: string vazia = limpar; omitido = não tocar. */
function cleanSecret(value: string | null | undefined): string | null | undefined {
  return typeof value === 'string' ? value.trim() || null : value;
}

router.patch('/cve', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = cveSettingsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const before = await getCveSettings();
    await upsertCveSettings(
      {
        ...parsed.data,
        nvdApiKey: cleanSecret(parsed.data.nvdApiKey),
        githubToken: cleanSecret(parsed.data.githubToken),
        cveNowApiKey: cleanSecret(parsed.data.cveNowApiKey),
      },
      req.user?.email ?? 'unknown',
    );
    const fresh = await getCveSettings();
    // Ligar/desligar fonte mexe nos achados — em background, pode demorar.
    void onCveSettingsChanged(before, fresh).catch((err) =>
      console.warn('[admin /cve] ajuste de achados falhou:', err),
    );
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
    // Roda TODAS as fontes ligadas, ignorando o intervalo de cada uma.
    void runSources({ force: true }).catch((err) =>
      console.warn('[admin /cve/sync] falhou:', err),
    );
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
        sources: effectiveSources(r),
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
      // OSV em seguida (usa o inventário completo; cache torna barato).
      const osv = await runOsvForServer(id).catch((err) => ({
        skipped: err instanceof Error ? err.message : String(err),
      }));
      res.json({ ...r, osv });
      return;
    }
    // Sem serverId = match em todos (async fire-and-forget pra evitar
    // timeout em workspaces grandes).
    void matchAllServers()
      .then(() => sweepOsv({ force: true }))
      .catch((err) => console.warn('[admin /findings/match] global falhou:', err));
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
} from '@repo/types';
const usersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  role: z.enum(['admin', 'user']).optional(),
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
    const { q, role, activeOnly } = parsed.data;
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
              _count: { select: { servers: true } },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    const out: AdminUserDTO[] = rows.map((u) => {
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
          deletedAt: u.workspace.deletedAt ? u.workspace.deletedAt.toISOString() : null,
        },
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

export default router;
