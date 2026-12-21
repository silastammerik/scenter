/**
 * Entitlements — fonte de verdade pra "esse workspace pode usar X?".
 *
 * Cruza `WorkspaceSubscription` + `Plan` + `ServerAddon` + `Addon` e
 * devolve um struct denormalizado. Cache em Redis (60s) pra não bater
 * no DB em toda request — o invalidate é manual via `invalidate()` (a
 * subscription mudou? chama isso e o próximo `get` reconstrói).
 *
 * Wildcards: o plano `founder` recebe `features: ['*']`; o helper
 * `hasFeature()` reconhece e libera tudo. Pra qualquer outro plano a
 * lista é literal.
 *
 * Sem subscription = tratado como `free` implícito. Isso evita 500 em
 * workspace recém-criado (signup público da Fase 2) que ainda não tem
 * registro de subscription escrito.
 */

import type { Addon, Plan, WorkspaceSubscription } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { redis } from '@/lib/redis';

export interface Entitlements {
  workspaceId: number;
  plan: {
    code: string;
    name: string;
    maxServers: number | null;
    monthlyPriceCents: number;
  };
  status: string; // 'trialing' | 'active' | 'past_due' | 'canceled' | 'none'
  trialEndsAt: string | null;
  lifetime: boolean;
  features: string[]; // features do plano (sem addons)
  /** Map serverId → lista de feature codes vindos dos addons ativos nele. */
  addonsByServer: Record<number, string[]>;
  /** Códigos dos addons (per_server) ativos em pelo menos 1 servidor. */
  activeAddonCodes: string[];
}

const CACHE_TTL_SEC = 60;
const cacheKey = (wsId: number) => `entitlements:v1:${wsId}`;

/**
 * Self-hosted (build open source): não existe paywall. O workspace é
 * tratado como "tudo liberado" — wildcard de features + sem limite de
 * servidores + lifetime — sem tocar Redis/DB. Ativado pelo env
 * `SELF_HOSTED=true` (docker-compose.selfhosted.yml). O SaaS
 * (docker-compose.yml) roda sem o env e mantém o paywall normal.
 *
 * Esse é o ponto único de verdade pra gating: `requireFeature`,
 * `enforceServerQuota` e o DTO de `/me/entitlements` (sidebar,
 * PlanRibbon, FeatureGate) passam por aqui.
 */
function selfHostedEntitlements(workspaceId: number): Entitlements {
  return {
    workspaceId,
    plan: {
      code: 'selfhosted',
      name: 'Self-hosted',
      maxServers: null,
      monthlyPriceCents: 0,
    },
    status: 'active',
    trialEndsAt: null,
    lifetime: true,
    features: ['*'],
    addonsByServer: {},
    activeAddonCodes: [],
  };
}

export function isSelfHosted(): boolean {
  return process.env.SELF_HOSTED === 'true';
}

/**
 * Carrega entitlements do workspace. Usa cache Redis (60s) — pra
 * mutations chamar `invalidate(wsId)` logo após.
 */
export async function getEntitlements(workspaceId: number): Promise<Entitlements> {
  if (isSelfHosted()) return selfHostedEntitlements(workspaceId);
  const cached = await redis.get(cacheKey(workspaceId));
  if (cached) {
    try {
      return JSON.parse(cached) as Entitlements;
    } catch {
      // Cache corrompido — segue pro DB.
    }
  }
  const ent = await loadFromDb(workspaceId);
  await redis.set(cacheKey(workspaceId), JSON.stringify(ent), 'EX', CACHE_TTL_SEC);
  return ent;
}

export async function invalidate(workspaceId: number): Promise<void> {
  await redis.del(cacheKey(workspaceId));
}

async function loadFromDb(workspaceId: number): Promise<Entitlements> {
  const [sub, freePlan, serverAddons] = await Promise.all([
    prisma.workspaceSubscription.findUnique({
      where: { workspaceId },
      include: { plan: true },
    }),
    prisma.plan.findUnique({ where: { code: 'free' } }),
    prisma.serverAddon.findMany({
      where: { workspaceId },
      include: { addon: true },
    }),
  ]);

  const plan: Plan = sub?.plan ?? freePlan!;
  const status = effectiveStatus(sub);

  // Se o trial expirou ou status é "canceled"/"past_due" (sem lifetime),
  // o user fica com features do plano FREE até reativar — soft-downgrade.
  const usingPlan: Plan = shouldFallbackToFree(sub) ? freePlan! : plan;

  const addonsByServer: Record<number, string[]> = {};
  const activeAddonCodes = new Set<string>();
  for (const sa of serverAddons) {
    const addon = sa.addon as Addon;
    if (!addon.active) continue;
    const list = addonsByServer[sa.serverId] ?? [];
    for (const f of addon.features) list.push(f);
    addonsByServer[sa.serverId] = list;
    activeAddonCodes.add(addon.code);
  }

  return {
    workspaceId,
    plan: {
      code: usingPlan.code,
      name: usingPlan.name,
      maxServers: usingPlan.maxServers,
      monthlyPriceCents: usingPlan.monthlyPriceCents,
    },
    status,
    trialEndsAt: sub?.trialEndsAt ? sub.trialEndsAt.toISOString() : null,
    lifetime: sub?.lifetime ?? false,
    features: usingPlan.features,
    addonsByServer,
    activeAddonCodes: [...activeAddonCodes],
  };
}

function effectiveStatus(sub: WorkspaceSubscription | null): string {
  if (!sub) return 'none';
  if (sub.lifetime) return 'active';
  if (sub.status !== 'trialing') return sub.status;
  // Trialing: já expirou? marca implicitamente como canceled.
  if (sub.trialEndsAt && sub.trialEndsAt.getTime() < Date.now()) {
    return 'canceled';
  }
  return 'trialing';
}

function shouldFallbackToFree(sub: (WorkspaceSubscription & { plan: Plan }) | null): boolean {
  if (!sub) return true;
  if (sub.lifetime) return false;
  // Cancelamento agendado cujo período já venceu → Free (mesmo que o sweep
  // ainda não tenha rebaixado o planId).
  if (sub.cancelAtPeriodEnd && sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now()) {
    return true;
  }
  const status = effectiveStatus(sub);
  return status === 'canceled' || status === 'past_due' || status === 'none';
}

/**
 * Checa se o workspace tem acesso à feature. Aceita wildcard `*` no
 * plano (founder). Se `serverId` informado, considera também addons
 * ativos naquele servidor.
 */
export function hasFeature(
  ent: Entitlements,
  code: string,
  serverId?: number,
): boolean {
  if (ent.features.includes('*')) return true;
  if (ent.features.includes(code)) return true;
  if (serverId != null) {
    const addonFeatures = ent.addonsByServer[serverId] ?? [];
    if (addonFeatures.includes(code)) return true;
  }
  return false;
}

/** Mesma lógica do `hasFeature`, mas async via wid. Conveniência. */
export async function checkFeature(
  workspaceId: number,
  code: string,
  serverId?: number,
): Promise<boolean> {
  const ent = await getEntitlements(workspaceId);
  return hasFeature(ent, code, serverId);
}
