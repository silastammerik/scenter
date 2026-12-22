/**
 * GET     /api/servers/:id/alert-rules            → estado efetivo por regra
 * PATCH   /api/servers/:id/alert-rules/:ruleId    → cria/atualiza override per-server
 * DELETE  /api/servers/:id/alert-rules/:ruleId    → remove override (volta pro workspace)
 *
 * Hierarquia de resolução: server > workspace > registry default.
 * Cada item retornado vem com `origin` indicando de onde veio a config
 * vigente — UI usa pra mostrar "personalizado neste servidor" vs
 * "vindo do workspace" vs "default global".
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { workspaceId } from '@/lib/tenant';
import { NotFoundError, ValidationError } from '@/lib/errors';
import {
  ALERT_RULE_REGISTRY,
  localizeRuleDef,
  RULE_ORDER,
} from '@/lib/alertRuleRegistry';
import type { AlertRuleId, ServerAlertRuleStateDTO } from '@repo/types';
import { t } from '@/lib/i18n';

const router = Router({ mergeParams: true });
router.use(requireAuth);

async function loadServer(req: Request) {
  const wid = workspaceId(req);
  const publicId = String(req.params.id ?? '').trim();
  if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
  const server = await prisma.server.findFirst({
    where: { publicId, workspaceId: wid },
    select: { id: true, workspaceId: true, publicId: true, label: true },
  });
  if (!server) throw new NotFoundError(t('backend-api:servers.server_missing'));
  return server;
}

function parseParams(json: string | null): Record<string, number> | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number') out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req);
    // Carrega WORKSPACE e SERVER configs simultaneamente.
    const [wsRows, srvRows] = await Promise.all([
      prisma.alertRuleConfig.findMany({
        where: { workspaceId: server.workspaceId },
        select: { ruleId: true, enabled: true, paramsJson: true, updatedBy: true, updatedAt: true },
      }),
      prisma.serverAlertRuleConfig.findMany({
        where: { serverId: server.id },
        select: { ruleId: true, enabled: true, paramsJson: true, updatedBy: true, updatedAt: true },
      }),
    ]);
    const wsMap = new Map(wsRows.map((r) => [r.ruleId, r]));
    const srvMap = new Map(srvRows.map((r) => [r.ruleId, r]));

    const rules: ServerAlertRuleStateDTO[] = RULE_ORDER.map((id) => {
      const def = ALERT_RULE_REGISTRY[id];
      const srv = srvMap.get(id);
      const ws = wsMap.get(id);
      // Origin do que está VALENDO efetivamente pra esse server:
      const origin: 'server' | 'workspace' | 'default' = srv
        ? 'server'
        : ws
          ? 'workspace'
          : 'default';
      const effectiveEnabled = srv?.enabled ?? ws?.enabled ?? def.defaultEnabled;
      const effectiveParams =
        parseParams(srv?.paramsJson ?? null) ?? parseParams(ws?.paramsJson ?? null);
      // Snapshots por fonte pra UI mostrar "antes/depois" se o user quiser.
      const workspaceState = ws
        ? {
            enabled: ws.enabled,
            params: parseParams(ws.paramsJson),
            updatedBy: ws.updatedBy ?? null,
            updatedAt: ws.updatedAt.toISOString(),
          }
        : null;
      const serverState = srv
        ? {
            enabled: srv.enabled,
            params: parseParams(srv.paramsJson),
            updatedBy: srv.updatedBy ?? null,
            updatedAt: srv.updatedAt.toISOString(),
          }
        : null;
      return {
        def: localizeRuleDef(def),
        origin,
        effectiveEnabled,
        effectiveParams,
        workspaceState,
        serverState,
      };
    });

    res.json({ rules, server: { id: server.publicId, label: server.label } });
  } catch (err) {
    next(err);
  }
});

const updateSchema = z.object({
  enabled: z.boolean().optional(),
  params: z.record(z.string(), z.number()).optional(),
});

router.patch('/:ruleId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req);
    const ruleId = String(req.params.ruleId ?? '') as AlertRuleId;
    const def = ALERT_RULE_REGISTRY[ruleId];
    if (!def) throw new ValidationError(t('backend-api:alert_rules.unknown_rule', { ruleId }));

    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    // Sanitiza params: só chaves válidas + clamp pros bounds do registry.
    let paramsJson: string | null = null;
    if (parsed.data.params) {
      const cleaned: Record<string, number> = {};
      for (const [key, defParam] of Object.entries(def.params)) {
        const v = parsed.data.params[key];
        if (typeof v !== 'number') continue;
        cleaned[key] = Math.max(defParam.min, Math.min(defParam.max, v));
      }
      paramsJson = Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
    }

    const existing = await prisma.serverAlertRuleConfig.findUnique({
      where: { serverId_ruleId: { serverId: server.id, ruleId } },
    });
    const enabled =
      parsed.data.enabled !== undefined
        ? parsed.data.enabled
        : (existing?.enabled ?? def.defaultEnabled);
    const finalParamsJson =
      parsed.data.params !== undefined ? paramsJson : (existing?.paramsJson ?? null);
    const email = (req as Request & { user?: { email?: string } }).user?.email ?? null;

    await prisma.serverAlertRuleConfig.upsert({
      where: { serverId_ruleId: { serverId: server.id, ruleId } },
      update: { enabled, paramsJson: finalParamsJson, updatedBy: email },
      create: {
        workspaceId: server.workspaceId,
        serverId: server.id,
        ruleId,
        enabled,
        paramsJson: finalParamsJson,
        updatedBy: email,
      },
    });

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.delete('/:ruleId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req);
    const ruleId = String(req.params.ruleId ?? '');
    if (!ALERT_RULE_REGISTRY[ruleId as AlertRuleId]) {
      throw new ValidationError(t('backend-api:alert_rules.unknown_rule', { ruleId }));
    }
    await prisma.serverAlertRuleConfig
      .delete({ where: { serverId_ruleId: { serverId: server.id, ruleId } } })
      .catch(() => undefined);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
