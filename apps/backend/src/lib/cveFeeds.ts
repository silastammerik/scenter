/**
 * Ingest dos feeds de CVE — NVD (NIST) e CISA KEV.
 *
 * **NVD API 2.0** (https://services.nvd.nist.gov/rest/json/cves/2.0)
 *   • Sem API key: 5 requests/30s. Com key: 50/30s.
 *   • Paginação: `startIndex` + `resultsPerPage` (max 2000).
 *   • Delta sync: `lastModStartDate` + `lastModEndDate` (max 120 dias por
 *     range). Para backfill maior, dividimos em janelas.
 *   • API key configurável via `NVD_API_KEY` (opcional — funciona sem,
 *     só mais lento).
 *
 * **CISA KEV** (https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json)
 *   • Download integral. ~2MB, ~1.2k items. Atualizado 1-2x/semana.
 *   • Sem rate limit relevante. Sem API key.
 *
 * Ordem: NVD primeiro (popula a tabela), depois KEV (marca a flag nos
 * existentes; cria stubs pros CVEs que não vieram do NVD ainda).
 *
 * Estado é logado em `CveIngestLog` (1 linha por execução por source).
 */

import { prisma } from '@/lib/prisma';
import { getCveSettings, recordLastSync } from '@/lib/cveSettings';

const NVD_BASE = 'https://services.nvd.nist.gov/rest/json/cves/2.0';
const CISA_KEV_URL =
  'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';

const NVD_PAGE_SIZE = 2000;
const NVD_MAX_WINDOW_DAYS = 120;
const NVD_RATE_DELAY_MS_NOKEY = 6500; // ~5 req / 30s = 6s entre — folga.
const NVD_RATE_DELAY_MS_KEY = 700;    // ~50 req / 30s = 600ms — folga.

interface NvdResponse {
  resultsPerPage: number;
  startIndex: number;
  totalResults: number;
  vulnerabilities: Array<{
    cve: {
      id: string;
      published: string;
      lastModified: string;
      descriptions: Array<{ lang: string; value: string }>;
      metrics?: {
        cvssMetricV31?: Array<{
          cvssData: {
            baseScore: number;
            baseSeverity: string;
            vectorString: string;
          };
        }>;
        cvssMetricV30?: Array<{
          cvssData: { baseScore: number; baseSeverity: string; vectorString: string };
        }>;
      };
      references?: Array<{ url: string }>;
      configurations?: Array<{
        nodes: Array<{
          cpeMatch?: Array<{
            criteria: string;
            vulnerable: boolean;
          }>;
        }>;
      }>;
    };
  }>;
}

interface CisaKevPayload {
  catalogVersion?: string;
  dateReleased?: string;
  count?: number;
  vulnerabilities: Array<{
    cveID: string;
    vendorProject: string;
    product: string;
    vulnerabilityName: string;
    dateAdded: string;
    shortDescription: string;
    requiredAction?: string;
    dueDate?: string;
    knownRansomwareCampaignUse?: string;
    notes?: string;
  }>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function deriveSeverity(score: number | null): string | null {
  if (score == null) return null;
  if (score >= 9.0) return 'critical';
  if (score >= 7.0) return 'high';
  if (score >= 4.0) return 'medium';
  if (score > 0) return 'low';
  return 'none';
}

/**
 * Extrai o `product` de um CPE URI cpe:2.3:[part]:[vendor]:[product]:...
 * Ex: "cpe:2.3:a:openbsd:openssh:8.9p1:..." → "openssh"
 * Retorna null pra strings que não batem o formato.
 */
function cpeProduct(cpe: string): string | null {
  const m = /^cpe:2\.3:[aoh]:[^:]+:([^:]+):/i.exec(cpe);
  return m ? m[1]!.toLowerCase() : null;
}

function extractCpes(item: NvdResponse['vulnerabilities'][number]): {
  raw: string[];
  packages: string[];
} {
  const raw: string[] = [];
  const products = new Set<string>();
  for (const cfg of item.cve.configurations ?? []) {
    for (const node of cfg.nodes ?? []) {
      for (const m of node.cpeMatch ?? []) {
        if (!m.vulnerable) continue;
        raw.push(m.criteria);
        const p = cpeProduct(m.criteria);
        if (p) products.add(p);
      }
    }
  }
  return { raw, packages: [...products] };
}

function pickDescription(item: NvdResponse['vulnerabilities'][number]): string {
  const en = item.cve.descriptions?.find((d) => d.lang === 'en')?.value;
  return en?.slice(0, 4000) ?? '';
}

function pickCvss(item: NvdResponse['vulnerabilities'][number]): {
  score: number | null;
  vector: string | null;
} {
  const v31 = item.cve.metrics?.cvssMetricV31?.[0]?.cvssData;
  if (v31) return { score: v31.baseScore, vector: v31.vectorString };
  const v30 = item.cve.metrics?.cvssMetricV30?.[0]?.cvssData;
  if (v30) return { score: v30.baseScore, vector: v30.vectorString };
  return { score: null, vector: null };
}

// ── NVD ───────────────────────────────────────────────────────────────

interface FetchOpts {
  lastModStartDate?: Date;
  lastModEndDate?: Date;
  apiKey?: string;
}

async function fetchNvdPage(
  startIndex: number,
  opts: FetchOpts,
): Promise<NvdResponse> {
  const url = new URL(NVD_BASE);
  url.searchParams.set('startIndex', String(startIndex));
  url.searchParams.set('resultsPerPage', String(NVD_PAGE_SIZE));
  if (opts.lastModStartDate) {
    url.searchParams.set('lastModStartDate', toNvdDate(opts.lastModStartDate));
  }
  if (opts.lastModEndDate) {
    url.searchParams.set('lastModEndDate', toNvdDate(opts.lastModEndDate));
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.apiKey) headers.apiKey = opts.apiKey;

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    // NVD coloca a mensagem de erro no HEADER `message`, não no body
    // (body fica vazio). Ex: HTTP 404 + message="Invalid apiKey."
    const text = await res.text().catch(() => '');
    const msg = res.headers.get('message') || text.slice(0, 300) || res.statusText;
    throw new Error(`NVD HTTP ${res.status}: ${msg}`);
  }
  return (await res.json()) as NvdResponse;
}

/**
 * NVD exige formato YYYY-MM-DDTHH:mm:ss.sss (sem timezone — assume UTC).
 */
function toNvdDate(d: Date): string {
  return d.toISOString().replace('Z', '').slice(0, 23);
}

interface IngestStats {
  fetched: number;
  inserted: number;
  updated: number;
  lastMod: Date | null;
}

/**
 * Ingere uma janela do NVD. Para janelas > 120 dias, divide em sub-janelas
 * (o NVD recusa intervalo maior).
 */
export async function ingestNvd(
  windowStart: Date,
  windowEnd: Date = new Date(),
  opts: { apiKeyOverride?: string | null } = {},
): Promise<IngestStats> {
  // Prioridade da API key: override explícito > banco > env. Env fica
  // como fallback dev (compat com a primeira versão da feature).
  const settings = await getCveSettings();
  const apiKey =
    opts.apiKeyOverride?.trim() ||
    settings.nvdApiKey?.trim() ||
    process.env.NVD_API_KEY?.trim() ||
    undefined;
  const rateDelayMs = apiKey ? NVD_RATE_DELAY_MS_KEY : NVD_RATE_DELAY_MS_NOKEY;

  // Quebra em janelas de até 120 dias.
  const slices: Array<{ start: Date; end: Date }> = [];
  let cursor = new Date(windowStart);
  while (cursor < windowEnd) {
    const next = new Date(cursor);
    next.setUTCDate(next.getUTCDate() + NVD_MAX_WINDOW_DAYS);
    slices.push({
      start: new Date(cursor),
      end: next > windowEnd ? windowEnd : new Date(next),
    });
    cursor = next;
  }

  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };

  for (const slice of slices) {
    let startIndex = 0;
    while (true) {
      const page = await fetchNvdPage(startIndex, {
        lastModStartDate: slice.start,
        lastModEndDate: slice.end,
        apiKey,
      });
      for (const item of page.vulnerabilities) {
        await upsertNvdItem(item, stats);
      }
      stats.fetched += page.vulnerabilities.length;
      const nextIndex = startIndex + page.resultsPerPage;
      if (nextIndex >= page.totalResults) break;
      startIndex = nextIndex;
      await sleep(rateDelayMs);
    }
    stats.lastMod = slice.end;
  }
  return stats;
}

async function upsertNvdItem(
  item: NvdResponse['vulnerabilities'][number],
  stats: IngestStats,
): Promise<void> {
  const cveId = item.cve.id;
  const { score, vector } = pickCvss(item);
  const cpes = extractCpes(item);
  const data = {
    publishedAt: new Date(item.cve.published),
    modifiedAt: new Date(item.cve.lastModified),
    description: pickDescription(item),
    cvss3Score: score,
    cvss3Vector: vector,
    severity: deriveSeverity(score),
    cpesAffected: cpes.raw,
    packagesNormalized: cpes.packages,
    references: (item.cve.references ?? []).map((r) => r.url).slice(0, 20),
    sources: { push: 'nvd' as const },
  };

  const existing = await prisma.cve.findUnique({ where: { cveId }, select: { id: true, sources: true } });
  if (existing) {
    const sources = existing.sources.includes('nvd')
      ? existing.sources
      : [...existing.sources, 'nvd'];
    await prisma.cve.update({
      where: { cveId },
      data: {
        publishedAt: data.publishedAt,
        modifiedAt: data.modifiedAt,
        description: data.description,
        cvss3Score: data.cvss3Score,
        cvss3Vector: data.cvss3Vector,
        severity: data.severity,
        cpesAffected: data.cpesAffected,
        packagesNormalized: data.packagesNormalized,
        references: data.references,
        sources,
      },
    });
    stats.updated++;
  } else {
    await prisma.cve.create({
      data: {
        cveId,
        publishedAt: data.publishedAt,
        modifiedAt: data.modifiedAt,
        description: data.description,
        cvss3Score: data.cvss3Score,
        cvss3Vector: data.cvss3Vector,
        severity: data.severity,
        cpesAffected: data.cpesAffected,
        packagesNormalized: data.packagesNormalized,
        references: data.references,
        sources: ['nvd'],
      },
    });
    stats.inserted++;
  }
}

// ── CISA KEV ──────────────────────────────────────────────────────────

/**
 * Ingere o catálogo completo do CISA KEV. Para cada CVE, marca a flag
 * `inCisaKev=true` + popula `kevAddedAt`/`kevDueDate`. Se o CVE ainda não
 * existe local (NVD não ingeriu ainda), cria um stub com os dados que o
 * KEV carrega (sem CVSS — o NVD enriquece depois).
 *
 * Limpeza: também desmarca CVEs que SAÍRAM do KEV (CISA remove
 * ocasionalmente quando o vendor admite que não é mais explorável).
 */
export async function ingestCisaKev(): Promise<IngestStats> {
  const res = await fetch(CISA_KEV_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`CISA KEV HTTP ${res.status}`);
  }
  const payload = (await res.json()) as CisaKevPayload;

  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };
  const currentKevIds = new Set<string>();

  for (const v of payload.vulnerabilities ?? []) {
    currentKevIds.add(v.cveID);
    stats.fetched++;

    const kevAddedAt = v.dateAdded ? new Date(v.dateAdded) : null;
    const kevDueDate = v.dueDate ? new Date(v.dueDate) : null;

    const existing = await prisma.cve.findUnique({
      where: { cveId: v.cveID },
      select: { id: true, sources: true },
    });

    if (existing) {
      const sources = existing.sources.includes('cisa-kev')
        ? existing.sources
        : [...existing.sources, 'cisa-kev'];
      await prisma.cve.update({
        where: { cveId: v.cveID },
        data: { inCisaKev: true, kevAddedAt, kevDueDate, sources },
      });
      stats.updated++;
    } else {
      // Stub — o NVD enriquece quando passar pelo CVE.
      await prisma.cve.create({
        data: {
          cveId: v.cveID,
          publishedAt: kevAddedAt ?? new Date(),
          modifiedAt: kevAddedAt ?? new Date(),
          description: v.shortDescription?.slice(0, 4000) ?? '',
          inCisaKev: true,
          kevAddedAt,
          kevDueDate,
          packagesNormalized: [v.product?.toLowerCase()].filter(Boolean) as string[],
          cpesAffected: [],
          references: [],
          sources: ['cisa-kev'],
        },
      });
      stats.inserted++;
    }
  }

  // Limpa CVEs que saíram do KEV — desmarca a flag.
  const removedFromKev = await prisma.cve.findMany({
    where: {
      inCisaKev: true,
      cveId: { notIn: [...currentKevIds] },
    },
    select: { cveId: true },
  });
  if (removedFromKev.length > 0) {
    await prisma.cve.updateMany({
      where: { cveId: { in: removedFromKev.map((r) => r.cveId) } },
      data: { inCisaKev: false, kevAddedAt: null, kevDueDate: null },
    });
  }

  stats.lastMod = payload.dateReleased ? new Date(payload.dateReleased) : new Date();
  return stats;
}

// ── Orquestração com log ──────────────────────────────────────────────

export async function syncNvd(opts: { sinceDaysBack?: number } = {}): Promise<void> {
  const settings = await getCveSettings();
  const log = await prisma.cveIngestLog.create({
    data: { source: 'nvd', startedAt: new Date() },
  });
  try {
    let start: Date;
    if (opts.sinceDaysBack != null) {
      start = new Date(Date.now() - opts.sinceDaysBack * 24 * 3600 * 1000);
    } else {
      // Pega o último run ok + 1h de overlap (NVD pode atrasar publish).
      const lastOk = await prisma.cveIngestLog.findFirst({
        where: { source: 'nvd', ok: true, lastModEndDate: { not: null } },
        orderBy: { startedAt: 'desc' },
      });
      start = lastOk?.lastModEndDate
        ? new Date(lastOk.lastModEndDate.getTime() - 3600_000)
        : new Date(Date.now() - settings.initialBackfillDays * 24 * 3600 * 1000);
    }
    const stats = await ingestNvd(start, new Date());
    await prisma.cveIngestLog.update({
      where: { id: log.id },
      data: {
        finishedAt: new Date(),
        ok: true,
        itemsFetched: stats.fetched,
        itemsInserted: stats.inserted,
        itemsUpdated: stats.updated,
        lastModEndDate: stats.lastMod,
      },
    });
    await recordLastSync(new Date());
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

/**
 * Valida uma API key contra o NVD fazendo 1 request mínima (1 resultado).
 * Devolve `{ ok, rateLimit, latencyMs, error? }`. Não persiste nada.
 * Útil pro botão "Testar" no admin antes de salvar.
 */
export async function testNvdApiKey(apiKey: string | null): Promise<{
  ok: boolean;
  rateLimit: string;
  latencyMs: number;
  totalResults?: number;
  error?: string;
}> {
  const t0 = Date.now();
  const url = new URL(NVD_BASE);
  url.searchParams.set('resultsPerPage', '1');
  // Janela curta pra resposta vir rápida + bate no rate limit real.
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  url.searchParams.set('lastModStartDate', toNvdDate(since));
  url.searchParams.set('lastModEndDate', toNvdDate(new Date()));

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey && apiKey.trim()) headers.apiKey = apiKey.trim();

  try {
    const res = await fetch(url.toString(), { headers });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      // NVD coloca o motivo no header `message` (body vazio). Sem isso
      // o user vê "HTTP 404:" sozinho — inútil pra diagnóstico.
      const text = await res.text().catch(() => '');
      const upstreamMsg = res.headers.get('message') || text.slice(0, 200) || res.statusText;
      // Mensagem amigável pros 2 casos mais comuns.
      let friendly = `HTTP ${res.status}: ${upstreamMsg}`;
      if (res.status === 404 && /invalid api ?key/i.test(upstreamMsg)) {
        friendly = 'API key inválida — verifique o valor copiado do email do NIST.';
      } else if (res.status === 403) {
        friendly = 'Rate limit ou API key bloqueada. Aguarde 30s ou revise a chave.';
      }
      return {
        ok: false,
        rateLimit: apiKey ? '50 req/30s' : '5 req/30s',
        latencyMs,
        error: friendly,
      };
    }
    const body = (await res.json()) as { totalResults?: number };
    return {
      ok: true,
      rateLimit: apiKey ? '50 req/30s' : '5 req/30s',
      latencyMs,
      totalResults: body.totalResults,
    };
  } catch (err) {
    return {
      ok: false,
      rateLimit: apiKey ? '50 req/30s' : '5 req/30s',
      latencyMs: Date.now() - t0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function syncCisaKev(): Promise<void> {
  const log = await prisma.cveIngestLog.create({
    data: { source: 'cisa-kev', startedAt: new Date() },
  });
  try {
    const stats = await ingestCisaKev();
    await prisma.cveIngestLog.update({
      where: { id: log.id },
      data: {
        finishedAt: new Date(),
        ok: true,
        itemsFetched: stats.fetched,
        itemsInserted: stats.inserted,
        itemsUpdated: stats.updated,
        lastModEndDate: stats.lastMod,
      },
    });
    await recordLastSync(new Date());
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
