/**
 * Regra pura de "está na hora?" de cada fonte (sem banco, testável).
 *
 * Intervalo efetivo = o maior entre o intervalo próprio da fonte e o
 * intervalo geral que o admin configurou. Uma execução que falhou é
 * tentada de novo no intervalo geral, sem esperar o ciclo inteiro.
 */

import type { VulnSourceKey } from '@repo/types';

/** Minutos entre execuções, por fonte. */
export const SOURCE_BASE_INTERVAL_MIN: Record<VulnSourceKey, number> = {
  // Delta por data de modificação: barato, vale rodar de hora em hora.
  nvd: 60,
  'cve-now': 60,
  // Arquivo completo (~1,5 MB) que a CISA atualiza poucas vezes por dia.
  'cisa-kev': 360,
  // Delta; só enriquece o catálogo.
  ghsa: 360,
  // USN/RHSA/DSA: algumas publicações por dia.
  distro: 180,
  // MSRC: um índice pequeno por checagem; os documentos mensais (~20 MB)
  // só são baixados quando a Microsoft publica ou revisa um.
  msrc: 360,
  // Re-checagem por servidor (inventário novo é checado na hora).
  osv: 360,
};

export function effectiveIntervalMin(key: VulnSourceKey, adminIntervalMin: number): number {
  return Math.max(SOURCE_BASE_INTERVAL_MIN[key], adminIntervalMin);
}

export interface LastRun {
  startedAt: Date;
  ok: boolean;
}

export function isDue(
  key: VulnSourceKey,
  last: LastRun | null,
  adminIntervalMin: number,
  now: Date = new Date(),
): boolean {
  if (!last) return true;
  const waitMin = last.ok ? effectiveIntervalMin(key, adminIntervalMin) : adminIntervalMin;
  return now.getTime() - last.startedAt.getTime() >= waitMin * 60_000;
}
