/**
 * Middlewares de gating por plano/addon.
 *
 *   • requireFeature(code, opts?) — 402 se o workspace do request não tem
 *     a feature. Opcionalmente lê `serverId` da rota pra considerar
 *     addons per-server.
 *
 *   • enforceServerQuota — usa no POST /servers. 402 se já bateu o
 *     `maxServers` do plano. Não conta servers soft-deletados (futuro:
 *     hoje servers não têm soft delete — uso simples count).
 *
 * Os 402 carregam payload estruturado pro frontend renderizar o paywall:
 *   { error: 'plan_required', code: 'cpanel.upgrade', plan: 'free' }
 */

import type { NextFunction, Request, Response } from 'express';
import { prisma } from '@/lib/prisma';
import { getEntitlements, hasFeature } from '@/lib/entitlements';
import { HttpError } from '@/lib/errors';
import { t } from '@/lib/i18n';

class PaymentRequiredError extends HttpError {
  constructor(message: string, detail: Record<string, unknown>) {
    super(402, message, detail);
  }
}

interface RequireFeatureOpts {
  /** Nome do param na rota que contém o publicId/id do servidor.
   *  Default `serverId`. Quando informado, o middleware resolve o
   *  internal id e considera addons per-server.
   *  Passe `null` pra ignorar contexto de servidor (feature workspace-wide). */
  serverParam?: string | null;
}

export function requireFeature(code: string, opts: RequireFeatureOpts = {}) {
  const serverParam = opts.serverParam === undefined ? 'serverId' : opts.serverParam;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      next(new HttpError(401, t('backend-api:common.unauthenticated')));
      return;
    }
    try {
      const ent = await getEntitlements(req.user.wid);

      let serverIdInternal: number | undefined;
      if (serverParam) {
        const raw = req.params[serverParam];
        if (raw) {
          serverIdInternal = await resolveServerId(req.user.wid, raw);
        }
      }

      if (!hasFeature(ent, code, serverIdInternal)) {
        next(
          new PaymentRequiredError(t('backend-api:plans.feature_not_included', { feature: code }), {
            error: 'plan_required',
            code,
            plan: ent.plan.code,
            status: ent.status,
          }),
        );
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Permite mais de uma feature (OR — basta uma estar ativa). */
export function requireAnyFeature(codes: string[], opts: RequireFeatureOpts = {}) {
  const serverParam = opts.serverParam === undefined ? 'serverId' : opts.serverParam;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      next(new HttpError(401, t('backend-api:common.unauthenticated')));
      return;
    }
    try {
      const ent = await getEntitlements(req.user.wid);
      let serverIdInternal: number | undefined;
      if (serverParam) {
        const raw = req.params[serverParam];
        if (raw) serverIdInternal = await resolveServerId(req.user.wid, raw);
      }
      const ok = codes.some((c) => hasFeature(ent, c, serverIdInternal));
      if (!ok) {
        next(
          new PaymentRequiredError(t('backend-api:plans.none_of_features_included', { features: codes.join('|') }), {
            error: 'plan_required',
            codes,
            plan: ent.plan.code,
            status: ent.status,
          }),
        );
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Bloqueia criação de servidor quando o workspace já está no limite.
 * Lê `maxServers` do plano (null = ilimitado = founder).
 */
export async function enforceServerQuota(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.user) {
    next(new HttpError(401, t('backend-api:common.unauthenticated')));
    return;
  }
  try {
    const ent = await getEntitlements(req.user.wid);
    if (ent.plan.maxServers == null) {
      next();
      return;
    }
    const count = await prisma.server.count({ where: { workspaceId: req.user.wid } });
    if (count >= ent.plan.maxServers) {
      next(
        new PaymentRequiredError(
          t('backend-api:plans.server_limit_reached', { plan: ent.plan.name, limit: ent.plan.maxServers }),
          {
            error: 'plan_quota',
            plan: ent.plan.code,
            limit: ent.plan.maxServers,
            current: count,
          },
        ),
      );
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Resolve param de rota (publicId cuid OR numeric id como string) pro
 * internal id do servidor — escopado pelo workspaceId pra não vazar
 * cross-tenant. Devolve undefined se não achar (deixa a rota tratar 404
 * depois; o middleware NÃO bloqueia por isso).
 */
async function resolveServerId(workspaceId: number, raw: string): Promise<number | undefined> {
  const asInt = /^\d+$/.test(raw) ? parseInt(raw, 10) : null;
  const found = await prisma.server.findFirst({
    where: {
      workspaceId,
      OR: [{ publicId: raw }, ...(asInt != null ? [{ id: asInt }] : [])],
    },
    select: { id: true },
  });
  return found?.id;
}
