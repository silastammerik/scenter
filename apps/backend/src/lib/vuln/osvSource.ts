/**
 * OSV.dev como fonte de achados: cruza o inventário de pacotes de um
 * servidor com a base do OSV.
 *
 * Passos:
 *   1. Descobre o ecossistema pelo os-release (`osvEcosystemFor`).
 *   2. Monta consultas únicas (ecossistema, nome, versão). Distros deb e
 *      apk são consultadas pelo pacote-fonte; rpm por fonte E binário.
 *   3. Consulta só o que não está em cache dentro do TTL.
 *   4. Busca o detalhe de cada vulnerabilidade nova (ou cujo `modified`
 *      mudou) e guarda um resumo.
 *   5. Expande cada vulnerabilidade nos pacotes binários instalados que
 *      vêm daquele fonte — o achado fica no mesmo nível do matcher de
 *      advisories, então os dois se juntam por (CVE, pacote).
 *
 * Este módulo não conhece servidor nem banco: recebe o inventário e um
 * `OsvCacheStore`. Só ecossistema, pacote e versão saem pra rede.
 */

import { osvEcosystemFor } from '@/lib/vuln/ecosystem';
import {
  osvGetVuln,
  osvQueryBatch,
  type OsvQuery,
  type OsvVulnRef,
  type OsvVulnSummary,
} from '@/lib/vuln/osvClient';
import type {
  InstalledPackage,
  ServerInventory,
  VulnHit,
  VulnMatchResult,
  VulnSource,
} from '@/lib/vuln/types';
import { compareVersions } from '@/lib/vuln/versions';

export const OSV_SOURCE_KEY = 'osv';
export const OSV_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export function queryKey(q: OsvQuery): string {
  return `${q.ecosystem}\u0000${q.name}\u0000${q.version}`;
}

export interface OsvCacheStore {
  /** Consultas em cache checadas a partir de `freshAfter`. Chave = `queryKey`. */
  getQueries(queries: OsvQuery[], freshAfter: Date): Promise<Map<string, string[]>>;
  putQueries(entries: Array<{ query: OsvQuery; vulnIds: string[] }>, at: Date): Promise<void>;
  getVulns(ids: string[]): Promise<Map<string, OsvVulnSummary>>;
  putVuln(vuln: OsvVulnSummary): Promise<void>;
}

/** Cache em memória — usado nos testes e como exemplo mínimo do contrato. */
export class MemoryOsvCacheStore implements OsvCacheStore {
  readonly queries = new Map<string, { vulnIds: string[]; at: Date }>();
  readonly vulns = new Map<string, OsvVulnSummary>();

  async getQueries(queries: OsvQuery[], freshAfter: Date): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const q of queries) {
      const hit = this.queries.get(queryKey(q));
      if (hit && hit.at >= freshAfter) out.set(queryKey(q), hit.vulnIds);
    }
    return out;
  }

  async putQueries(
    entries: Array<{ query: OsvQuery; vulnIds: string[] }>,
    at: Date,
  ): Promise<void> {
    for (const e of entries) this.queries.set(queryKey(e.query), { vulnIds: e.vulnIds, at });
  }

  async getVulns(ids: string[]): Promise<Map<string, OsvVulnSummary>> {
    const out = new Map<string, OsvVulnSummary>();
    for (const id of ids) {
      const v = this.vulns.get(id);
      if (v) out.set(id, v);
    }
    return out;
  }

  async putVuln(vuln: OsvVulnSummary): Promise<void> {
    this.vulns.set(vuln.id, vuln);
  }
}

interface PlannedQuery {
  query: OsvQuery;
  /** Consulta feita pelo nome do pacote-fonte (vale pra todos os binários dele). */
  bySource: boolean;
  targets: InstalledPackage[];
}

/** Consultas únicas pro inventário. Exportado pra teste. */
export function planQueries(inventory: ServerInventory): PlannedQuery[] {
  const eco = osvEcosystemFor(inventory.os);
  if (!eco) return [];
  const planned = new Map<string, PlannedQuery>();
  const add = (query: OsvQuery, bySource: boolean, target: InstalledPackage) => {
    const key = queryKey(query);
    const existing = planned.get(key);
    if (existing) {
      existing.bySource = existing.bySource || bySource;
      if (!existing.targets.includes(target)) existing.targets.push(target);
    } else {
      planned.set(key, { query, bySource, targets: [target] });
    }
  };
  for (const pkg of inventory.packages) {
    if (!pkg.name || !pkg.version) continue;
    const sourceName = pkg.source || pkg.name;
    const sourceVersion = pkg.sourceVersion || pkg.version;
    for (const ecosystem of eco.ecosystems) {
      add({ ecosystem, name: sourceName, version: sourceVersion }, true, pkg);
      if (eco.names === 'both' && sourceName !== pkg.name) {
        add({ ecosystem, name: pkg.name, version: pkg.version }, false, pkg);
      }
    }
  }
  return [...planned.values()];
}

/** Menor versão corrigida que ainda é maior que a instalada. */
function pickFixed(fixed: string[], installed: string): string | null {
  let best: string | null = null;
  for (const f of fixed) {
    if (compareVersions(f, installed) <= 0) continue;
    if (best === null || compareVersions(f, best) < 0) best = f;
  }
  return best;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export interface OsvSourceOptions {
  store: OsvCacheStore;
  /** Também devolver vulnerabilidade sem versão corrigida no ecossistema. */
  includeUnfixed?: boolean;
  ttlMs?: number;
  /** Buscas de detalhe em paralelo. Default 6. */
  concurrency?: number;
  now?: () => Date;
}

export function createOsvSource(options: OsvSourceOptions): VulnSource {
  const ttlMs = options.ttlMs ?? OSV_CACHE_TTL_MS;
  const now = options.now ?? (() => new Date());
  const { store } = options;

  return {
    key: OSV_SOURCE_KEY,

    supports(inventory: ServerInventory): boolean {
      return osvEcosystemFor(inventory.os) !== null;
    },

    async match(inventory: ServerInventory): Promise<VulnMatchResult> {
      const stats: Record<string, number> = {
        packages: inventory.packages.length,
        queries: 0,
        cacheHits: 0,
        apiQueries: 0,
        vulnsFetched: 0,
        withoutCve: 0,
        unfixed: 0,
        hits: 0,
      };
      const planned = planQueries(inventory);
      if (planned.length === 0) {
        return {
          skipped: osvEcosystemFor(inventory.os) ? 'inventário vazio' : 'distro sem ecossistema no OSV',
          hits: [],
          stats,
        };
      }
      stats.queries = planned.length;
      const at = now();

      // 1. Cache de consultas.
      const cached = await store.getQueries(
        planned.map((p) => p.query),
        new Date(at.getTime() - ttlMs),
      );
      const missing = planned.filter((p) => !cached.has(queryKey(p.query)));
      stats.cacheHits = planned.length - missing.length;
      stats.apiQueries = missing.length;

      // 2. Consulta o que falta. `modified` novo decide se o detalhe é rebuscado.
      const freshModified = new Map<string, string>();
      const idsByQuery = new Map<string, string[]>(cached);
      if (missing.length > 0) {
        const results: OsvVulnRef[][] = await osvQueryBatch(missing.map((p) => p.query));
        const entries = missing.map((p, i) => {
          const refs = results[i] ?? [];
          for (const r of refs) freshModified.set(r.id, r.modified);
          const vulnIds = refs.map((r) => r.id);
          idsByQuery.set(queryKey(p.query), vulnIds);
          return { query: p.query, vulnIds };
        });
        await store.putQueries(entries, at);
      }

      // 3. Detalhes: busca só o que é novo ou mudou.
      const allIds = [...new Set([...idsByQuery.values()].flat())];
      const vulns = await store.getVulns(allIds);
      const toFetch = allIds.filter((id) => {
        const known = vulns.get(id);
        if (!known) return true;
        const fresh = freshModified.get(id);
        return fresh !== undefined && fresh !== '' && fresh !== known.modified;
      });
      await mapLimit(toFetch, options.concurrency ?? 6, async (id) => {
        const vuln = await osvGetVuln(id);
        if (!vuln) return;
        stats.vulnsFetched!++;
        vulns.set(id, vuln);
        await store.putVuln(vuln);
      });

      // 4. Expande em achados por pacote binário instalado.
      const best = new Map<string, VulnHit>();
      for (const p of planned) {
        for (const id of idsByQuery.get(queryKey(p.query)) ?? []) {
          const vuln = vulns.get(id);
          if (!vuln || vuln.withdrawn) continue;
          if (vuln.cveIds.length === 0) {
            stats.withoutCve!++;
            continue;
          }
          const affected = vuln.affected.filter(
            (a) => a.e === p.query.ecosystem && a.n === p.query.name,
          );
          const fixed = pickFixed(
            affected.flatMap((a) => a.fixed),
            p.query.version,
          );
          if (fixed === null && !options.includeUnfixed) {
            stats.unfixed!++;
            continue;
          }
          const binaries = affected.flatMap((a) => a.binaries ?? []);
          for (const target of p.targets) {
            let fixedForTarget = fixed;
            if (p.bySource && binaries.length > 0) {
              const bin = binaries.find((b) => b.name === target.name);
              // O registro lista os binários afetados e este não está entre eles.
              if (!bin) continue;
              if (fixed !== null && bin.version) fixedForTarget = bin.version;
            }
            if (fixedForTarget !== null && compareVersions(target.version, fixedForTarget) >= 0) {
              continue;
            }
            for (const cveId of vuln.cveIds) {
              const key = `${cveId}|${target.name}`;
              const prev = best.get(key);
              // Vários registros pro mesmo CVE: vale a maior versão corrigida
              // (só ali todos os registros deixam de afetar o pacote).
              if (
                prev &&
                (fixedForTarget === null ||
                  (prev.fixedVersion !== null &&
                    compareVersions(prev.fixedVersion, fixedForTarget) >= 0))
              ) {
                continue;
              }
              best.set(key, {
                cveId,
                packageName: target.name,
                installedVersion: target.version,
                fixedVersion: fixedForTarget,
                severity: vuln.severity,
                cvss3Score: vuln.cvss3Score,
                advisorySource: OSV_SOURCE_KEY,
                advisoryId: vuln.id,
              });
            }
          }
        }
      }
      const hits = [...best.values()];
      stats.hits = hits.length;
      return { hits, stats };
    },
  };
}
