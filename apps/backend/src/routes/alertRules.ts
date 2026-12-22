/**
 * GET  /api/alert-rules            → lista todas as regras com estado atual
 * PATCH /api/alert-rules/:ruleId   → atualiza enabled + params (per-workspace)
 *
 * Cada regra tem metadados estáticos no registry (label, description,
 * params com defaults). O override fica em `AlertRuleConfig` por workspace.
 * Quando não há linha no banco, a regra usa `defaultEnabled` + defaults
 * dos params (resolvido no `loadAlertRuleConfigs` no evaluator).
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { workspaceId } from '@/lib/tenant';
import { ValidationError } from '@/lib/errors';
import {
  ALERT_RULE_REGISTRY,
  localizeRuleDef,
  RULE_ORDER,
} from '@/lib/alertRuleRegistry';
import type { AlertRuleId, AlertRuleStateDTO } from '@repo/types';
import { t } from '@/lib/i18n';

const router = Router();
router.use(requireAuth);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const overrides = await prisma.alertRuleConfig.findMany({
      where: { workspaceId: wid },
      select: { ruleId: true, enabled: true, paramsJson: true, updatedBy: true, updatedAt: true },
    });
    const overrideMap = new Map(overrides.map((o) => [o.ruleId, o]));

    const rules: AlertRuleStateDTO[] = RULE_ORDER.map((id) => {
      const def = ALERT_RULE_REGISTRY[id];
      const ov = overrideMap.get(id);
      let params: Record<string, number> | null = null;
      if (ov?.paramsJson) {
        try {
          const parsed = JSON.parse(ov.paramsJson) as Record<string, unknown>;
          // Filtra só chaves válidas + tipo numérico (defensivo).
          const onlyValid: Record<string, number> = {};
          for (const key of Object.keys(def.params)) {
            if (typeof parsed[key] === 'number') onlyValid[key] = parsed[key] as number;
          }
          params = Object.keys(onlyValid).length > 0 ? onlyValid : null;
        } catch {
          params = null;
        }
      }
      return {
        def: localizeRuleDef(def),
        enabled: ov ? ov.enabled : null,
        params,
        updatedBy: ov?.updatedBy ?? null,
        updatedAt: ov?.updatedAt ? ov.updatedAt.toISOString() : null,
      };
    });

    res.json({ rules });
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
    const wid = workspaceId(req);
    const ruleId = String(req.params.ruleId ?? '') as AlertRuleId;
    const def = ALERT_RULE_REGISTRY[ruleId];
    if (!def) throw new ValidationError(t('backend-api:alert_rules.unknown_rule', { ruleId }));

    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    // Validação dos params: só aceita chaves declaradas no registry, com
    // bounds. Valores fora dos bounds são clampados (não rejeitamos —
    // experiência mais amigável).
    let paramsJson: string | null = null;
    if (parsed.data.params) {
      const cleaned: Record<string, number> = {};
      for (const [key, def_] of Object.entries(def.params)) {
        const v = parsed.data.params[key];
        if (typeof v !== 'number') continue;
        const clamped = Math.max(def_.min, Math.min(def_.max, v));
        cleaned[key] = clamped;
      }
      paramsJson = Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
    }

    const email = (req as Request & { user?: { email?: string } }).user?.email ?? null;

    // Se o user só mexeu em enabled, mantém paramsJson existente. Se só
    // mexeu em params, mantém enabled existente. Upsert lida com isso.
    const existing = await prisma.alertRuleConfig.findUnique({
      where: { workspaceId_ruleId: { workspaceId: wid, ruleId } },
    });
    const enabled =
      parsed.data.enabled !== undefined
        ? parsed.data.enabled
        : (existing?.enabled ?? def.defaultEnabled);
    const finalParamsJson =
      parsed.data.params !== undefined ? paramsJson : (existing?.paramsJson ?? null);

    await prisma.alertRuleConfig.upsert({
      where: { workspaceId_ruleId: { workspaceId: wid, ruleId } },
      update: { enabled, paramsJson: finalParamsJson, updatedBy: email },
      create: { workspaceId: wid, ruleId, enabled, paramsJson: finalParamsJson, updatedBy: email },
    });

    // Devolve o estado atualizado (mesmo shape do GET).
    const updated = await prisma.alertRuleConfig.findUnique({
      where: { workspaceId_ruleId: { workspaceId: wid, ruleId } },
    });
    let updatedParams: Record<string, number> | null = null;
    if (updated?.paramsJson) {
      try {
        updatedParams = JSON.parse(updated.paramsJson) as Record<string, number>;
      } catch {
        updatedParams = null;
      }
    }
    const state: AlertRuleStateDTO = {
      def,
      enabled: updated?.enabled ?? null,
      params: updatedParams,
      updatedBy: updated?.updatedBy ?? null,
      updatedAt: updated?.updatedAt ? updated.updatedAt.toISOString() : null,
    };
    res.json(state);
  } catch (err) {
    next(err);
  }
});

/** Reset = remove override do workspace, volta pros defaults do registry. */
router.delete('/:ruleId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const ruleId = String(req.params.ruleId ?? '');
    if (!ALERT_RULE_REGISTRY[ruleId as AlertRuleId]) {
      throw new ValidationError(t('backend-api:alert_rules.unknown_rule', { ruleId }));
    }
    await prisma.alertRuleConfig
      .delete({ where: { workspaceId_ruleId: { workspaceId: wid, ruleId } } })
      .catch(() => undefined);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
