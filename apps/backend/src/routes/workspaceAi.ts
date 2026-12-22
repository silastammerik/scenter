// /api/workspace/ai-keys — chaves de IA do próprio workspace (uma por
// provedor). requireAuth é montado no index.ts; tudo é escopado por
// `workspaceId` do token.
//
//   GET    /                    → estado dos 4 provedores (nunca a chave)
//   PUT    /:provider           → salva/substitui a chave { apiKey, model? }
//   PATCH  /:provider           → { model?, active?, isDefault? }
//   DELETE /:provider           → remove a chave
//   POST   /:provider/test      → testa a chave salva (lista modelos)
//   GET    /:provider/models    → modelos disponíveis pra chave salva
//
// Leitura: qualquer usuário do workspace. Todo o resto: só quem gerencia o
// workspace (papel 'owner' ou 'admin' no banco; 'user' é somente leitura).
//
// A chave é só de escrita: nenhum handler devolve, loga ou repassa a chave.

import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { WorkspaceAiKeysResponse, WorkspaceAiProvider } from '@repo/types';
import { HttpError, ValidationError } from '@/lib/errors';
import { t } from '@/lib/i18n';
import { createRateLimiter, type RateLimiter } from '@/lib/rateLimit';
import { secretBoxStatus } from '@/lib/secretBox';
import { workspaceId } from '@/lib/tenant';
import {
  API_KEY_PATTERN,
  MODEL_PATTERN,
  isWorkspaceAiProvider,
  type WorkspaceAiService,
} from '@/lib/workspaceAi';

export interface WorkspaceAiRouterDeps {
  service: WorkspaceAiService;
  /** Papel do usuário no workspace ('owner' | 'admin' | 'user'), ou null. */
  getUserRole: (userId: number, workspaceId: number) => Promise<string | null>;
  /** Limite das rotas que chamam o provedor (teste e lista de modelos). */
  limiter?: RateLimiter;
}

const MANAGER_ROLES = new Set(['owner', 'admin']);

const modelSchema = z
  .string()
  .trim()
  .regex(MODEL_PATTERN, 'backend-api:workspace_ai.invalid_model')
  .nullable()
  .optional();

const saveSchema = z
  .object({
    apiKey: z.string().trim().regex(API_KEY_PATTERN, 'backend-api:workspace_ai.invalid_key_format'),
    model: modelSchema,
  })
  .strict();

const updateSchema = z
  .object({
    model: modelSchema,
    active: z.boolean().optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'backend-api:validation.nothing_to_update');

/**
 * Detalhes de validação SEM os valores recebidos: só nome do campo e
 * mensagem. O `flatten()` do Zod não ecoa o input, e aqui garantimos isso
 * de forma explícita porque o payload contém a chave.
 */
function safeIssues(error: z.ZodError): Array<{ field: string; message: string }> {
  return error.issues.map((i) => ({
    field: i.path.join('.') || '(body)',
    message: i.message.startsWith('backend-') ? i.message : 'backend-api:common.invalid_payload',
  }));
}

export function createWorkspaceAiRouter(deps: WorkspaceAiRouterDeps): Router {
  const router = Router();
  const { service } = deps;
  const limiter = deps.limiter ?? createRateLimiter({ windowMs: 60_000, max: 10 });

  async function canManage(req: Request): Promise<boolean> {
    const wid = workspaceId(req); // 401 se não houver usuário autenticado
    const uid = req.user?.uid;
    if (typeof uid !== 'number') return false;
    const role = await deps.getUserRole(uid, wid);
    return role !== null && MANAGER_ROLES.has(role);
  }

  const requireManager: RequestHandler = (req, _res, next) => {
    canManage(req)
      .then((ok) => next(ok ? undefined : new HttpError(403, t('backend-api:workspace_ai.forbidden'))))
      .catch(next);
  };

  const rateLimited: RequestHandler = (req, res, next) => {
    try {
      const hit = limiter.hit(`ws:${workspaceId(req)}`);
      if (!hit.allowed) {
        res.setHeader('Retry-After', String(hit.retryAfterSec));
        next(new HttpError(429, t('backend-api:workspace_ai.rate_limited', { seconds: hit.retryAfterSec })));
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };

  function providerParam(req: Request): WorkspaceAiProvider {
    const p = req.params.provider;
    if (!isWorkspaceAiProvider(p)) throw new ValidationError(t('backend-api:workspace_ai.unknown_provider'));
    return p;
  }

  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const wid = workspaceId(req);
      const body: WorkspaceAiKeysResponse = {
        providers: await service.listKeys(wid),
        canManage: await canManage(req),
        encryptionReady: secretBoxStatus() === null,
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.put('/:provider', requireManager, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const provider = providerParam(req);
      const parsed = saveSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(t('backend-api:common.invalid_payload'), safeIssues(parsed.error));
      }
      const dto = await service.saveKey(workspaceId(req), provider, parsed.data, req.user?.email ?? null);
      res.json(dto);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:provider', requireManager, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const provider = providerParam(req);
      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(t('backend-api:common.invalid_payload'), safeIssues(parsed.error));
      }
      const dto = await service.updateKey(workspaceId(req), provider, parsed.data, req.user?.email ?? null);
      res.json(dto);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:provider', requireManager, async (req: Request, res: Response, next: NextFunction) => {
    try {
      await service.deleteKey(workspaceId(req), providerParam(req));
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:provider/test',
    requireManager,
    rateLimited,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        res.json(await service.testKey(workspaceId(req), providerParam(req)));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:provider/models',
    requireManager,
    rateLimited,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        res.json(await service.listProviderModels(workspaceId(req), providerParam(req)));
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
