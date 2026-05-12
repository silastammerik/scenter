import express from 'express';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import serversRouter from '@/routes/servers';
import agentRouter from '@/routes/agent';
import agentAssetsRouter from '@/routes/agent-assets';
import authRouter, { bootstrapAdmin } from '@/routes/auth';
import adminRouter from '@/routes/admin';
import eventsRouter from '@/routes/events';
import alertsRouter from '@/routes/alerts';
import { collectionQueue, startCollectionWorker } from '@/jobs/queues';
import { errorHandler } from '@/middlewares/errorHandler';
import { requireAuth } from '@/middlewares/requireAuth';

const app = express();
const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
const allowedOrigins = new Set(CORS_ORIGIN.split(',').map((o) => o.trim()));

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
// Heartbeats do agent podem ser grandes (whmRaw com 100+ contas + lista de
// pacotes pode passar de 1MB). Default do body-parser é 100KB — aumentamos
// pra 10MB pra absorver isso com folga.
app.use(express.json({ limit: '10mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Auth lives unprotected — login + me + preferences. requireAuth is enforced
// inside the routes that need it.
app.use('/api/auth', authRouter);
// Server CRUD requires a logged-in user. The agent endpoints under /api/agent
// authenticate via X-Scenter-Agent token (different mechanism), so they stay
// outside requireAuth.
app.use('/api/servers', requireAuth, serversRouter);
app.use('/api/agent', agentRouter);
app.use('/agent', agentAssetsRouter);
// Admin routes — every handler is gated by requireRole('admin') inside.
app.use('/api/admin', adminRouter);
app.use('/api/alerts', alertsRouter);
// SSE: auth lives inside the handler via ?token (EventSource can't set headers)
app.use('/api/events', eventsRouter);

// Bull Board — operational view of the queue. PoC has no auth; in prod this
// goes behind admin login.
const bullBoardAdapter = new ExpressAdapter();
bullBoardAdapter.setBasePath('/admin/queues');
createBullBoard({
  queues: [new BullMQAdapter(collectionQueue)],
  serverAdapter: bullBoardAdapter,
});
app.use('/admin/queues', bullBoardAdapter.getRouter());

app.use(errorHandler);

app.listen(PORT, async () => {
  console.log(`✓ sCenter backend listening on http://localhost:${PORT}`);
  if (!process.env.JWT_SECRET) {
    console.warn('⚠  JWT_SECRET não configurado. Login não vai funcionar.');
  }
  await bootstrapAdmin();
  await startCollectionWorker();
});
