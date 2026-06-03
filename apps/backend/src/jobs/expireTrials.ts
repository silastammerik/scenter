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

let timer: ReturnType<typeof setInterval> | null = null;

export function startExpireTrialsLoop(): void {
  if (timer) return;
  void runExpireTrialsOnce()
    .then((r) => {
      if (r.expired > 0) console.log(`[expireTrials] ${r.expired} trial(s) expirado(s)`);
    })
    .catch((err) => console.warn('[expireTrials] boot:', err));
  timer = setInterval(() => {
    void runExpireTrialsOnce()
      .then((r) => {
        if (r.expired > 0) console.log(`[expireTrials] ${r.expired} trial(s) expirado(s)`);
      })
      .catch((err) => console.warn('[expireTrials] tick:', err));
  }, TICK_INTERVAL_MS);
}
