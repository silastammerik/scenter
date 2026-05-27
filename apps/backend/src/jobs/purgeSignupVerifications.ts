/**
 * Purga registros antigos de SignupVerification.
 *
 * Regras:
 *   • Expirados há mais de 1h    → DELETE
 *   • Consumidos há mais de 1h   → DELETE (histórico curto, suficiente
 *                                  pra debug pós-signup)
 *
 * Loop interno (setInterval) a cada 30min — barato.
 */

import { prisma } from '@/lib/prisma';

const TICK_INTERVAL_MS = 30 * 60_000;
const KEEP_AFTER_MS = 60 * 60_000; // 1h pós expiração/consumo

export async function runPurgeSignupVerificationsOnce(): Promise<{ removed: number }> {
  const cutoff = new Date(Date.now() - KEEP_AFTER_MS);
  const result = await prisma.signupVerification.deleteMany({
    where: {
      OR: [
        { consumedAt: { lt: cutoff } },
        // expiresAt < cutoff = expirou há mais de 1h (e nunca foi consumido)
        { AND: [{ consumedAt: null }, { expiresAt: { lt: cutoff } }] },
      ],
    },
  });
  return { removed: result.count };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startPurgeSignupVerificationsLoop(): void {
  if (timer) return;
  void runPurgeSignupVerificationsOnce()
    .then((r) => {
      if (r.removed > 0) console.log(`[purgeSignupVerifications] ${r.removed} removida(s)`);
    })
    .catch((err) => console.warn('[purgeSignupVerifications] boot:', err));
  timer = setInterval(() => {
    void runPurgeSignupVerificationsOnce()
      .then((r) => {
        if (r.removed > 0) console.log(`[purgeSignupVerifications] ${r.removed} removida(s)`);
      })
      .catch((err) => console.warn('[purgeSignupVerifications] tick:', err));
  }, TICK_INTERVAL_MS);
}
