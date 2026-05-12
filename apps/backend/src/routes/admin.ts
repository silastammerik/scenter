import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AIChatReply, AIListModelsResult, AIProvider, AISettingsDTO, AITestResult } from '@repo/types';
import { prisma } from '@/lib/prisma';
import { requireAuth, requireRole } from '@/middlewares/requireAuth';
import { ValidationError } from '@/lib/errors';
import { aiChat, aiChatMessages, aiChatStream, listModels, mergeConfig } from '@/lib/ai';

const router = Router();

// Every route here requires an admin. requireAuth populates req.user first,
// then requireRole gates the role check.
router.use(requireAuth, requireRole('admin'));

const PROVIDERS = ['ollama', 'openai', 'anthropic', 'vllm'] as const;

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
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());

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
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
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
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());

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
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());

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
    next(new ValidationError('payload inválido', parsed.error.flatten()));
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

export default router;
