/**
 * Orquestra a checagem no OSV por servidor.
 *
 *   • `scheduleOsvCheck` — chamado quando o agent manda inventário novo;
 *     roda em fila (um servidor por vez), sem segurar a resposta HTTP.
 *   • `sweepOsv` — chamado pelo loop de sync; re-checa servidores cuja
 *     última checagem passou do TTL (vulnerabilidade nova pra pacote
 *     que não mudou).
 *
 * O servidor só existe DESTE lado: pra fonte vai apenas o inventário
 * (sistema, pacotes, versões).
 */

import { getCveSettings } from '@/lib/cveSettings';
import { prisma } from '@/lib/prisma';
import { applyHits, type ApplyResult } from '@/lib/vuln/findingStore';
import { loadInventory } from '@/lib/vuln/inventory';
import { prismaOsvCacheStore, pruneOsvQueryCache } from '@/lib/vuln/osvCachePrisma';
import { createOsvSource, OSV_CACHE_TTL_MS, OSV_SOURCE_KEY } from '@/lib/vuln/osvSource';

export interface OsvRunResult extends ApplyResult {
  serverId: number;
  skipped?: string;
  stats: Record<string, number>;
}

export async function runOsvForServer(serverId: number): Promise<OsvRunResult> {
  const empty: OsvRunResult = { serverId, opened: 0, updated: 0, resolved: 0, stats: {} };
  const settings = await getCveSettings();
  if (!settings.osvEnabled) return { ...empty, skipped: 'OSV desligado' };

  // Windows é coberto pelo MSRC (`lib/msrc.ts`); o OSV não tem
  // ecossistema pra ele e não deve tocar nos achados desses servidores.
  const server = await prisma.server.findUnique({
    where: { id: serverId },
    select: { osFamily: true },
  });
  if (server?.osFamily === 'windows') return { ...empty, skipped: 'servidor Windows' };

  const loaded = await loadInventory(serverId);
  if (!loaded) return { ...empty, skipped: 'sem inventário de pacotes' };

  const source = createOsvSource({
    store: prismaOsvCacheStore,
    includeUnfixed: settings.osvIncludeUnfixed,
  });
  const checkedAt = new Date();
  const result = source.supports(loaded.inventory)
    ? await source.match(loaded.inventory)
    : { skipped: 'distro sem ecossistema no OSV', hits: [], stats: {} };

  // Mesmo sem cobertura reconcilia com lista vazia: se o servidor mudou
  // de sistema, os achados antigos do OSV não ficam órfãos.
  const applied = await applyHits(serverId, OSV_SOURCE_KEY, result.hits, checkedAt);
  await prisma.serverPackageInventory.update({
    where: { serverId },
    data: { osvCheckedAt: checkedAt, osvCheckedHash: loaded.hash },
  });
  return { serverId, ...applied, skipped: result.skipped, stats: result.stats };
}

// ─── Fila em memória (inventário novo) ───────────────────────────────

const queue: number[] = [];
let draining = false;

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (queue.length > 0) {
      const serverId = queue.shift()!;
      try {
        const r = await runOsvForServer(serverId);
        if (!r.skipped) {
          console.log(
            `[osv] servidor ${serverId}: ${r.stats.hits ?? 0} achados ` +
              `(${r.opened} novos, ${r.resolved} resolvidos; ` +
              `${r.stats.apiQueries ?? 0} consultas, ${r.stats.cacheHits ?? 0} em cache)`,
          );
        }
      } catch (err) {
        console.warn(`[osv] servidor ${serverId} falhou:`, err instanceof Error ? err.message : err);
      }
    }
  } finally {
    draining = false;
  }
}

/** Enfileira a checagem de um servidor. Não espera terminar. */
export function scheduleOsvCheck(serverId: number): void {
  if (!queue.includes(serverId)) queue.push(serverId);
  void drain();
}

// ─── Varredura periódica ─────────────────────────────────────────────

export interface OsvSweepResult {
  servers: number;
  opened: number;
  updated: number;
  resolved: number;
  failed: number;
}

/**
 * Re-checa os servidores com checagem vencida (ou todos, com `force`).
 * Devolve null quando não havia nada a fazer. Registra 1 linha em
 * `CveIngestLog` (source "osv") por varredura com trabalho.
 */
export async function sweepOsv(opts: { force?: boolean } = {}): Promise<OsvSweepResult | null> {
  const staleBefore = new Date(Date.now() - OSV_CACHE_TTL_MS);
  const rows = await prisma.serverPackageInventory.findMany({
    where: {
      // Servidor Windows fica de fora (ver `runOsvForServer`). O `OR` é
      // por causa do NULL: `osFamily <> 'windows'` sozinho descartaria os
      // servidores antigos, que não têm a coluna preenchida.
      server: { OR: [{ osFamily: null }, { osFamily: { not: 'windows' } }] },
      ...(opts.force
        ? {}
        : { OR: [{ osvCheckedAt: null }, { osvCheckedAt: { lt: staleBefore } }] }),
    },
    select: { serverId: true },
    orderBy: { osvCheckedAt: { sort: 'asc', nulls: 'first' } },
  });
  if (rows.length === 0) return null;

  const log = await prisma.cveIngestLog.create({
    data: { source: OSV_SOURCE_KEY, startedAt: new Date() },
  });
  const total: OsvSweepResult = { servers: 0, opened: 0, updated: 0, resolved: 0, failed: 0 };
  let lastError: string | null = null;
  for (const { serverId } of rows) {
    try {
      const r = await runOsvForServer(serverId);
      total.servers++;
      total.opened += r.opened;
      total.updated += r.updated;
      total.resolved += r.resolved;
    } catch (err) {
      total.failed++;
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[osv] servidor ${serverId} falhou:`, lastError);
    }
  }
  // Consultas sem uso há 30 dias saem do cache.
  await pruneOsvQueryCache(new Date(Date.now() - 30 * 86_400_000)).catch(() => 0);
  await prisma.cveIngestLog.update({
    where: { id: log.id },
    data: {
      finishedAt: new Date(),
      ok: total.failed === 0,
      itemsFetched: total.servers,
      itemsInserted: total.opened,
      itemsUpdated: total.updated,
      error: lastError,
    },
  });
  if (total.failed > 0 && total.servers === 0) throw new Error(lastError ?? 'OSV falhou');
  return total;
}

/** Força nova checagem de todos no próximo ciclo (mudou a regra de achados). */
export async function invalidateOsvChecks(): Promise<void> {
  await prisma.serverPackageInventory.updateMany({ data: { osvCheckedAt: null } });
}
