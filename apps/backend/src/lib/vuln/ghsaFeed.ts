/**
 * GitHub Advisory Database (GHSA) — feed leve que ENRIQUECE o catálogo
 * de CVE. Não é fonte de achados.
 *
 * Por que só enriquecer:
 *   • A API global (GET /advisories) só conhece ecossistemas de
 *     linguagem (npm, pip, maven, go, …). Não há como cruzar com o
 *     inventário de pacotes do sistema (deb/rpm/apk).
 *   • O OSV.dev já republica as faixas de versão do GHSA. Ingerir as
 *     faixas aqui seria trabalho dobrado.
 * O que fica: o id GHSA ligado ao CVE (`Cve.ghsaIds`), a marca "ghsa"
 * em `Cve.sources` e a severidade/CVSS quando o NVD ainda não
 * classificou.
 *
 * API (https://docs.github.com/en/rest/security-advisories/global-advisories):
 *   • `type=reviewed`, `sort=updated`, `direction=asc`, `per_page` ≤ 100,
 *     `modified=>=<ISO>` pro delta.
 *   • Paginação por cursor: header `Link: <…>; rel="next"`.
 *   • Sem token: 60 req/h por IP. Com token: 5000 req/h.
 */

import { getCveSettings } from '@/lib/cveSettings';
import { prisma } from '@/lib/prisma';
import { normalizeSeverityLabel, severityFromScore } from '@/lib/vuln/cvss';
import { politeFetch } from '@/lib/vuln/http';

export const GHSA_API = 'https://api.github.com/advisories';
const INITIAL_WINDOW_DAYS = 30;
/** Páginas por execução: cabe folgado nos 60 req/h sem token. */
const MAX_PAGES_ANON = 10;
const MAX_PAGES_TOKEN = 100;

export interface GhsaAdvisory {
  ghsa_id: string;
  cve_id: string | null;
  html_url?: string;
  summary?: string | null;
  severity?: string | null;
  published_at?: string | null;
  updated_at?: string | null;
  withdrawn_at?: string | null;
  cvss?: { vector_string?: string | null; score?: number | null } | null;
  cvss_severities?: {
    cvss_v3?: { vector_string?: string | null; score?: number | null } | null;
  } | null;
}

/** URL do `rel="next"` no header Link, ou null na última página. */
export function parseNextLink(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (m) return m[1]!;
  }
  return null;
}

export function ghsaFirstPageUrl(since: Date): string {
  const url = new URL(GHSA_API);
  url.searchParams.set('type', 'reviewed');
  url.searchParams.set('sort', 'updated');
  url.searchParams.set('direction', 'asc');
  url.searchParams.set('per_page', '100');
  url.searchParams.set('modified', `>=${since.toISOString().replace(/\.\d{3}Z$/, 'Z')}`);
  return url.toString();
}

export async function fetchGhsaPage(
  url: string,
  token: string | null,
): Promise<{ items: GhsaAdvisory[]; next: string | null }> {
  // O `next` vem do header da própria API — só seguimos se continuar nela.
  if (!url.startsWith(`${GHSA_API}?`)) throw new Error('GHSA: URL de paginação inesperada');
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await politeFetch(url, { headers });
  if (!res.ok) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    if ((res.status === 403 || res.status === 429) && remaining === '0') {
      throw new Error(
        `GHSA: limite de requisições atingido${token ? '' : ' (sem token: 60 por hora)'}`,
      );
    }
    if (res.status === 401) throw new Error('GHSA: token do GitHub inválido');
    const text = await res.text().catch(() => '');
    throw new Error(`GHSA HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`);
  }
  const items = (await res.json()) as GhsaAdvisory[];
  return { items: Array.isArray(items) ? items : [], next: parseNextLink(res.headers.get('link')) };
}

export interface GhsaEnrichment {
  ghsaId: string;
  cveId: string;
  severity: string | null;
  cvss3Score: number | null;
  cvss3Vector: string | null;
  summary: string;
  publishedAt: Date;
  updatedAt: Date;
}

/** Advisory → dado de enriquecimento. null quando não há CVE ou foi retirado. */
export function toEnrichment(a: GhsaAdvisory): GhsaEnrichment | null {
  if (!a.ghsa_id || !a.cve_id || a.withdrawn_at) return null;
  if (!/^CVE-\d{4}-\d{4,}$/.test(a.cve_id)) return null;
  const v3 = a.cvss_severities?.cvss_v3;
  const vector = v3?.vector_string ?? null;
  // A API manda score 0.0 com vetor null quando não há CVSS v3.
  const score = vector && typeof v3?.score === 'number' && v3.score > 0 ? v3.score : null;
  const updatedAt = a.updated_at ? new Date(a.updated_at) : new Date();
  return {
    ghsaId: a.ghsa_id,
    cveId: a.cve_id,
    severity: severityFromScore(score) ?? normalizeSeverityLabel(a.severity),
    cvss3Score: score,
    cvss3Vector: score !== null ? vector : null,
    summary: (a.summary ?? '').slice(0, 2000),
    publishedAt: a.published_at ? new Date(a.published_at) : updatedAt,
    updatedAt,
  };
}

interface IngestStats {
  fetched: number;
  inserted: number;
  updated: number;
  lastMod: Date | null;
}

async function upsertEnrichment(e: GhsaEnrichment, stats: IngestStats): Promise<void> {
  const existing = await prisma.cve.findUnique({
    where: { cveId: e.cveId },
    select: { sources: true, ghsaIds: true, cvss3Score: true, severity: true },
  });
  if (!existing) {
    // Stub: o NVD preenche CPE/descrição completa quando publicar.
    await prisma.cve.create({
      data: {
        cveId: e.cveId,
        publishedAt: e.publishedAt,
        modifiedAt: e.updatedAt,
        description: e.summary,
        cvss3Score: e.cvss3Score,
        cvss3Vector: e.cvss3Vector,
        severity: e.severity,
        cpesAffected: [],
        packagesNormalized: [],
        references: [],
        sources: ['ghsa'],
        ghsaIds: [e.ghsaId],
      },
    });
    stats.inserted++;
    return;
  }
  const hasId = existing.ghsaIds.includes(e.ghsaId);
  const hasSource = existing.sources.includes('ghsa');
  // NVD manda no score: o GHSA só preenche o que está vazio.
  const fillScore = existing.cvss3Score === null && e.cvss3Score !== null;
  const fillSeverity = existing.severity === null && e.severity !== null;
  if (hasId && hasSource && !fillScore && !fillSeverity) return;
  await prisma.cve.update({
    where: { cveId: e.cveId },
    data: {
      ...(hasId ? {} : { ghsaIds: [...existing.ghsaIds, e.ghsaId] }),
      ...(hasSource ? {} : { sources: [...existing.sources, 'ghsa'] }),
      ...(fillScore ? { cvss3Score: e.cvss3Score, cvss3Vector: e.cvss3Vector } : {}),
      ...(fillScore || fillSeverity ? { severity: e.severity } : {}),
    },
  });
  stats.updated++;
}

/**
 * Anda o delta a partir de `since`. Para no fim ou no teto de páginas;
 * como a ordem é por `updated` crescente, `lastMod` é sempre um ponto
 * seguro pra retomar na próxima execução.
 */
export async function ingestGhsa(opts: {
  since: Date;
  token: string | null;
  maxPages?: number;
}): Promise<IngestStats> {
  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };
  const maxPages = opts.maxPages ?? (opts.token ? MAX_PAGES_TOKEN : MAX_PAGES_ANON);
  let url: string | null = ghsaFirstPageUrl(opts.since);
  for (let page = 0; url && page < maxPages; page++) {
    const { items, next } = await fetchGhsaPage(url, opts.token);
    for (const item of items) {
      stats.fetched++;
      const e = toEnrichment(item);
      if (e) await upsertEnrichment(e, stats);
      const updated = item.updated_at ? new Date(item.updated_at) : null;
      if (updated && (!stats.lastMod || updated > stats.lastMod)) stats.lastMod = updated;
    }
    url = next;
  }
  return stats;
}

export async function syncGhsa(): Promise<void> {
  const settings = await getCveSettings();
  const log = await prisma.cveIngestLog.create({
    data: { source: 'ghsa', startedAt: new Date() },
  });
  try {
    const lastOk = await prisma.cveIngestLog.findFirst({
      where: { source: 'ghsa', ok: true, lastModEndDate: { not: null } },
      orderBy: { startedAt: 'desc' },
    });
    const since =
      lastOk?.lastModEndDate ?? new Date(Date.now() - INITIAL_WINDOW_DAYS * 86_400_000);
    const stats = await ingestGhsa({ since, token: settings.githubToken });
    await prisma.cveIngestLog.update({
      where: { id: log.id },
      data: {
        finishedAt: new Date(),
        ok: true,
        itemsFetched: stats.fetched,
        itemsInserted: stats.inserted,
        itemsUpdated: stats.updated,
        // Sem novidade: mantém o ponto de retomada anterior.
        lastModEndDate: stats.lastMod ?? since,
      },
    });
  } catch (err) {
    await prisma.cveIngestLog.update({
      where: { id: log.id },
      data: {
        finishedAt: new Date(),
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
    });
    throw err;
  }
}
