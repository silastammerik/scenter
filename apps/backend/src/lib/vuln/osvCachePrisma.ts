/**
 * `OsvCacheStore` em Postgres: `OsvQueryCache` (resultado por
 * ecossistema+pacote+versão) e `OsvVuln` (resumo de cada registro).
 * O cache é global — servidores com os mesmos pacotes dividem as
 * mesmas consultas.
 */

import { prisma } from '@/lib/prisma';
import type { OsvAffected, OsvQuery, OsvVulnSummary } from '@/lib/vuln/osvClient';
import { queryKey, type OsvCacheStore } from '@/lib/vuln/osvSource';

const CHUNK = 2000;

export const prismaOsvCacheStore: OsvCacheStore = {
  async getQueries(queries: OsvQuery[], freshAfter: Date): Promise<Map<string, string[]>> {
    const wanted = new Set(queries.map(queryKey));
    const out = new Map<string, string[]>();
    const ecosystems = [...new Set(queries.map((q) => q.ecosystem))];
    const names = [...new Set(queries.map((q) => q.name))];
    for (let i = 0; i < names.length; i += CHUNK) {
      const rows = await prisma.osvQueryCache.findMany({
        where: {
          ecosystem: { in: ecosystems },
          name: { in: names.slice(i, i + CHUNK) },
          checkedAt: { gte: freshAfter },
        },
        select: { ecosystem: true, name: true, version: true, vulnIds: true },
      });
      for (const r of rows) {
        const key = queryKey(r);
        if (wanted.has(key)) out.set(key, r.vulnIds);
      }
    }
    return out;
  },

  async putQueries(entries, at): Promise<void> {
    for (let i = 0; i < entries.length; i += 200) {
      await prisma.$transaction(
        entries.slice(i, i + 200).map((e) =>
          prisma.osvQueryCache.upsert({
            where: {
              ecosystem_name_version: {
                ecosystem: e.query.ecosystem,
                name: e.query.name,
                version: e.query.version,
              },
            },
            create: { ...e.query, vulnIds: e.vulnIds, checkedAt: at },
            update: { vulnIds: e.vulnIds, checkedAt: at },
          }),
        ),
      );
    }
  },

  async getVulns(ids: string[]): Promise<Map<string, OsvVulnSummary>> {
    const out = new Map<string, OsvVulnSummary>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const rows = await prisma.osvVuln.findMany({
        where: { osvId: { in: ids.slice(i, i + CHUNK) } },
      });
      for (const r of rows) {
        let affected: OsvAffected[] = [];
        try {
          affected = JSON.parse(r.affectedJson) as OsvAffected[];
        } catch {
          continue; // linha corrompida → tratada como ausente, será rebuscada
        }
        out.set(r.osvId, {
          id: r.osvId,
          modified: r.modified,
          cveIds: r.cveIds,
          aliases: r.aliases,
          summary: r.summary,
          severity: r.severity,
          cvss3Score: r.cvss3Score,
          withdrawn: r.withdrawn,
          affected,
        });
      }
    }
    return out;
  },

  async putVuln(v: OsvVulnSummary): Promise<void> {
    const data = {
      modified: v.modified,
      cveIds: v.cveIds,
      aliases: v.aliases,
      summary: v.summary,
      severity: v.severity,
      cvss3Score: v.cvss3Score,
      withdrawn: v.withdrawn,
      affectedJson: JSON.stringify(v.affected),
      fetchedAt: new Date(),
    };
    await prisma.osvVuln.upsert({
      where: { osvId: v.id },
      create: { osvId: v.id, ...data },
      update: data,
    });
  },
};

/** Remove consultas vencidas há muito tempo (pacotes que ninguém mais tem). */
export async function pruneOsvQueryCache(olderThan: Date): Promise<number> {
  const r = await prisma.osvQueryCache.deleteMany({ where: { checkedAt: { lt: olderThan } } });
  return r.count;
}
