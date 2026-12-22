import { localeMiddleware } from '@/lib/i18n';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import serversRouter from '@/routes/servers';
import agentRouter from '@/routes/agent';
import agentAssetsRouter from '@/routes/agent-assets';
import authRouter, { bootstrapAdmin } from '@/routes/auth';
import { ensureBillingCatalog } from '@/scripts/seedPlans';
import { startCveSyncLoop } from '@/jobs/cveSync';
import { startExpireTrialsLoop } from '@/jobs/expireTrials';
import { startPurgeSignupVerificationsLoop } from '@/jobs/purgeSignupVerifications';
import adminRouter from '@/routes/admin';
import eventsRouter from '@/routes/events';
import alertsRouter from '@/routes/alerts';
import alertRulesRouter from '@/routes/alertRules';
import serverAlertRulesRouter from '@/routes/serverAlertRules';
import installRouter from '@/routes/install';
import activitiesRouter from '@/routes/activities';
import monitoringRouter from '@/routes/monitoring';
import backupsRouter from '@/routes/backups';
import findingsRouter from '@/routes/findings';
import billingRouter from '@/routes/billing';
import billingWebhookRouter from '@/routes/billing-webhook';
import ticketsRouter from '@/routes/tickets';
import adminTicketsRouter from '@/routes/adminTickets';
import roadmapRouter from '@/routes/roadmap';
import v1Router from '@/routes/v1';
import apiKeysRouter from '@/routes/apiKeys';
import {
  adminLandingContentRouter,
  publicLandingContentRouter,
} from '@/routes/landingContent';
import { landingSsrRouter } from '@/routes/landingSsr';
import { searchRouter } from '@/routes/search';
import { cveAutoApplyRouter } from '@/routes/cveAutoApply';
import { changelogRouter } from '@/routes/changelog';
import {
  collectionQueue,
  proxyProbeQueue,
  startCollectionWorker,
  startProxyProbeWorker,
} from '@/jobs/queues';
import { startPurgeLoop } from '@/jobs/purgeActivities';
import { startScheduledShellLoop } from '@/jobs/scheduledShell';
import { startAgentOfflineSweepLoop } from '@/jobs/agentOfflineSweep';
import { startCveAutoApplyEngineLoop } from '@/jobs/cveAutoApplyEngine';
import { errorHandler } from '@/middlewares/errorHandler';
import { requireAuth, requireRole } from '@/middlewares/requireAuth';
import { isAdminPasswordStrong } from '@/lib/auth';

const app = express();
const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
const allowedOrigins = new Set(CORS_ORIGIN.split(',').map((o) => o.trim()));

// ── Validação de boot (fail fast) ────────────────────────────────────
// Segredos/credenciais malformados não podem mais subir o processo:
//   • JWT_SECRET vazio → tokens assinados com chave vazia = qualquer um
//     forja login. Antes dava warning e seguia rodando; agora falha.
//     No self-hosted, o compose gera e persiste um secret forte no
//     volume de dados (docker-compose.selfhosted.yml).
//   • ADMIN_PASSWORD fraco no 1º boot → admin inicial com senha fraca
//     é alvo fácil de brute-force. Só bloqueia quando o bootstrap vai
//     criar o admin (env setado) — signup público não é afetado.
function failBoot(msg: string): never {
  console.error(`FATAL (env): ${msg}`);
  process.exit(1);
}

if (!process.env.JWT_SECRET?.trim()) {
  failBoot(
    'JWT_SECRET não configurado. Gere um com: openssl rand -hex 32 ' +
      '(no self-hosted, deixe vazio que o compose gera e persiste sozinho).',
  );
}

const _adminEmail = (process.env.ADMIN_EMAIL ?? '').trim();
const _adminPassword = (process.env.ADMIN_PASSWORD ?? '').trim();
if (_adminEmail && _adminPassword && !isAdminPasswordStrong(_adminPassword)) {
  failBoot(
    'ADMIN_PASSWORD fraco para o 1º boot: mínimo 12 caracteres, com ' +
      'maiúscula, número e caractere especial.',
  );
}

app.use((req, res, next) => {
  const origin = req.headers.origin ?? '';
  if (allowedOrigins.has(origin) || allowedOrigins.has('*')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

app.set('trust proxy', 1);

// Webhook do AbacatePay tem que ler o body raw antes de qualquer
// JSON-middleware (precisamos da string exata pra computar HMAC).
// Por isso a rota é montada ANTES do `express.json()` global, com
// um body parser local em modo `raw`.
app.use(
  '/api/billing/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  billingWebhookRouter,
);

// Heartbeats do agent podem ser grandes (whmRaw com 100+ contas + lista de
// pacotes pode passar de 1MB). Default do body-parser é 100KB — aumentamos
// pra 10MB pra absorver isso com folga.
app.use(express.json({ limit: '10mb' }));
// Cookie parser pra Fase B (sct_access + sct_refresh em cookies HttpOnly).
// Não precisa de secret pra cookies não-signed.
app.use(cookieParser());
// Idioma do request (Accept-Language) disponível pra `t()` em qualquer handler.
app.use(localeMiddleware);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Brand público (não autenticado) — landing + login screen leem isso pra
// aplicar accent/font configurados pelo admin. Não expõe nada sensível.
app.get('/api/brand', async (_req, res, next) => {
  try {
    const { getSystemSettings } = await import('@/lib/systemSettings');
    const s = await getSystemSettings();
    res.json({
      brandAccent: s.brandAccent,
      brandFont: s.brandFont,
      brandThemeDefault: s.brandThemeDefault,
    });
  } catch (err) {
    next(err);
  }
});

// Auth lives unprotected — login + me + preferences. requireAuth is enforced
// inside the routes that need it.
app.use('/api/auth', authRouter);
// Server CRUD requires a logged-in user. The agent endpoints under /api/agent
// authenticate via X-Scenter-Agent token (different mechanism), so they stay
// outside requireAuth.
// IMPORTANTE: rotas MAIS ESPECÍFICAS devem vir ANTES das menos específicas.
// `/api/servers` é um catch-all (delega tudo abaixo pro serversRouter, que
// devolve 404 se a sub-rota não bater). Se montarmos `/api/servers/:id/foo`
// depois, ele nunca é alcançado. Logo, ANTES de `/api/servers` montamos
// todas as sub-rotas específicas (alert-rules etc.).
app.use('/api/servers/:id/alert-rules', serverAlertRulesRouter);
app.use('/api/install', installRouter);
app.use('/api/search', requireAuth, searchRouter);
app.use('/api/cve-auto-apply', requireAuth, cveAutoApplyRouter);
app.use('/api/changelog', requireAuth, changelogRouter);
app.use('/api/servers', requireAuth, serversRouter);
app.use('/api/agent', agentRouter);
app.use('/agent', agentAssetsRouter);
// Landing content overrides — pública pra GET por locale (sem auth),
// admin gateado pra GET/PUT/DELETE. Montar a admin ANTES do adminRouter
// genérico pra que /api/admin/landing-content não caia no catch-all.
app.use('/api/landing-content', publicLandingContentRouter);
app.use('/api/admin/landing-content', adminLandingContentRouter);
// Tickets de suporte (admin/staff) — gateado internamente por requireRole.
// Montado ANTES do adminRouter genérico pra não cair no catch-all.
app.use('/api/admin/tickets', adminTicketsRouter);
// SSR leve da landing (hero pré-pintado). nginx do front faz proxy do `/` do
// marketing host pra cá. Público, sem auth.
app.use('/_render/landing', landingSsrRouter);
// Admin routes — every handler is gated by requireRole('admin') inside.
app.use('/api/admin', adminRouter);
app.use('/api/alerts', alertsRouter);
app.use('/api/alert-rules', alertRulesRouter);
app.use('/api/findings', findingsRouter);
app.use('/api/activities', activitiesRouter);
app.use('/api/monitoring', requireAuth, monitoringRouter);
app.use('/api/backups', requireAuth, backupsRouter);
// /plans e /addons são públicos (página de pricing sem login); /me é
// gated dentro do router. Sem requireAuth aqui.
app.use('/api/billing', billingRouter);
// Tickets de suporte (usuário) — todos os endpoints exigem login.
app.use('/api/tickets', requireAuth, ticketsRouter);
// Roadmap público — board global votável. Todos os endpoints exigem login;
// os de admin (moderação, mover coluna, excluir) são gateados por
// requireRole('admin') dentro do próprio router.
app.use('/api/roadmap', requireAuth, roadmapRouter);
// SSE: auth lives inside the handler via ?token (EventSource can't set headers)
app.use('/api/events', eventsRouter);

// API pública v1 — autentica via X-API-Key. Spec OpenAPI em /api/v1/openapi.json,
// UI navegável em /api/v1/docs.
app.use('/api/v1', v1Router);

// Gerenciamento de API keys pelo usuário logado (JWT). Mostra keys do
// workspace + permite criar/revogar.
app.use('/api/account/api-keys', requireAuth, apiKeysRouter);


// Bull Board — operational view of the queue. Atrás de login admin
// (obrigatório: o pacote tem CSRF conhecido — CVE-2025-24897 — que
// permitia adicionar jobs arbitrários sem autenticação).
const bullBoardAdapter = new ExpressAdapter();
bullBoardAdapter.setBasePath('/admin/queues');
createBullBoard({
  queues: [new BullMQAdapter(collectionQueue), new BullMQAdapter(proxyProbeQueue)],
  serverAdapter: bullBoardAdapter,
});
app.use('/admin/queues', requireAuth, requireRole('admin'), bullBoardAdapter.getRouter());

app.use(errorHandler);

app.listen(PORT, async () => {
  console.log(`✓ sCenter backend listening on http://localhost:${PORT}`);
  // Garante que o catálogo de planos/addons existe + DDBR está como
  // founder. Idempotente — pode rodar a cada boot sem efeito colateral.
  // ANTES do bootstrapAdmin: em banco novo, o bootstrap precisa do plano
  // 'free' existir pra criar a subscription do admin.
  try {
    await ensureBillingCatalog();
  } catch (err) {
    console.warn('[boot] ensureBillingCatalog falhou:', err);
  }
  await bootstrapAdmin();
  await startCollectionWorker();
  await startProxyProbeWorker();
  startPurgeLoop();
  startScheduledShellLoop();
  startAgentOfflineSweepLoop();
  startCveAutoApplyEngineLoop();
  startCveSyncLoop();
  startExpireTrialsLoop();
  startPurgeSignupVerificationsLoop();
});

