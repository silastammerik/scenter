/**
 * Expira trials que passaram da data.
 *
 * Quando `WorkspaceSubscription.status='trialing'` e `trialEndsAt < now`,
 * marcamos como `canceled`. A lib `getEntitlements` já trata esse status
 * fazendo soft-downgrade pra Free — então o workspace continua
 * funcional, só perde as features Pro.
 *
 * Idempotente — pode rodar quantas vezes quiser. O `invalidate()` por
 * workspace garante que o cache Redis reflete a mudança no próximo
 * fetch.
 *
 * Roda em loop interno (setInterval), igual ao purgeActivities — não
 * precisa de queue porque é uma UPDATE só, escala trivialmente.
 */

import { prisma } from '@/lib/prisma';
import { invalidate } from '@/lib/entitlements';

const TICK_INTERVAL_MS = 15 * 60_000; // 15min

export async function runExpireTrialsOnce(): Promise<{ expired: number }> {
  const now = new Date();
  // Pega os ids primeiro pra invalidar o cache de cada workspace
  // depois do update. updateMany não devolve as rows afetadas.
  const subs = await prisma.workspaceSubscription.findMany({
    where: {
      status: 'trialing',
      lifetime: false,
      trialEndsAt: { lt: now },
    },
    select: { id: true, workspaceId: true },
  });
  if (subs.length === 0) return { expired: 0 };

  await prisma.workspaceSubscription.updateMany({
    where: { id: { in: subs.map((s) => s.id) } },
    data: { status: 'canceled', canceledAt: now },
  });

  // Cache bust — o próximo /me/entitlements vê o estado novo.
  await Promise.all(subs.map((s) => invalidate(s.workspaceId)));

  return { expired: subs.length };
}

/**
 * Rebaixa pro Free as assinaturas com cancelamento agendado
 * (`cancelAtPeriodEnd=true`) cujo período já venceu — o "fim do período
 * pago". Hardening: muda planId pra free, sincroniza Workspace.plan e
 * marca status=canceled. Idempotente.
 */
export async function runExpirePeriodEndCancelsOnce(): Promise<{ downgraded: number }> {
  const now = new Date();
  const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
  if (!freePlan) return { downgraded: 0 };

  const subs = await prisma.workspaceSubscription.findMany({
    where: {
      cancelAtPeriodEnd: true,
      lifetime: false,
      currentPeriodEnd: { lt: now },
      planId: { not: freePlan.id },
    },
    select: { id: true, workspaceId: true },
  });
  if (subs.length === 0) return { downgraded: 0 };

  for (const s of subs) {
    await prisma.$transaction([
      prisma.workspaceSubscription.update({
        where: { id: s.id },
        data: { planId: freePlan.id, status: 'canceled', cancelAtPeriodEnd: false },
      }),
      prisma.workspace.update({
        where: { id: s.workspaceId },
        data: { plan: freePlan.code, serverLimit: freePlan.maxServers },
      }),
    ]);
  }
  await Promise.all(subs.map((s) => invalidate(s.workspaceId)));
  return { downgraded: subs.length };
}

let timer: ReturnType<typeof setInterval> | null = null;

async function tick(): Promise<void> {
  const [t, c] = await Promise.all([runExpireTrialsOnce(), runExpirePeriodEndCancelsOnce()]);
  if (t.expired > 0) console.log(`[billingSweep] ${t.expired} trial(s) expirado(s)`);
  if (c.downgraded > 0) console.log(`[billingSweep] ${c.downgraded} cancelamento(s) no fim do período → free`);
}

export function startExpireTrialsLoop(): void {
  if (timer) return;
  void tick().catch((err) => console.warn('[billingSweep] boot:', err));
  timer = setInterval(() => {
    void tick().catch((err) => console.warn('[billingSweep] tick:', err));
  }, TICK_INTERVAL_MS);
}
