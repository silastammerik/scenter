/**
 * Ingest dos feeds de CVE — NVD (NIST), CISA KEV e cve.now.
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
 * **cve.now** (https://cve.now)
 *   • Catálogo gratuito que mergeia CVE List, GHSA, OSV, NVD, EUVD,
 *     CISA KEV, EPSS e Exploit-DB em 1 entrada deduplicada por CVE.
 *     Valor: cobre advisories de pacotes (GHSA/OSV) mais rápido que o
 *     NVD e traz flag `kev`/score consolidados na linha da listagem.
 *   • Polling: GET /api/v1/cves?since=<iso>&limit=200 →
 *     { items, next_cursor, next_since, has_more }.
 *   • `next_since` é o limite assentado da walk: só é salvo depois de
 *     processar TODAS as páginas. Falhou no meio → próximo run repete.
 *   • 429/503 → retry do MESMO URL após Retry-After. Nunca avança
 *     `since` em walk falho/partial.
 *   • `since_too_old` (400) → re-base no `max_since` que a API devolve.
 *   • Sem key: janela de 3 dias. Com chave (free) — campo no admin ou
 *     env `CVE_NOW_API_KEY` —: 30 dias.
 *
 * Ordem: NVD primeiro (popula a tabela), depois KEV (marca a flag nos
 * existentes; cria stubs pros CVEs que não vieram do NVD ainda), depois
 * cve.now (enriquece + cria stubs com headline/cvss/KEV).
 *
 * Estado é logado em `CveIngestLog` (1 linha por execução por source).
 */

import { prisma } from '@/lib/prisma';
import { getCveSettings, recordLastSync, resolveCveNowApiKey } from '@/lib/cveSettings';
import { politeFetch } from '@/lib/vuln/http';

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

  // NVD pede ~6s entre chamadas sem chave: o backoff parte daí.
  const res = await politeFetch(
    url.toString(),
    { headers },
    { timeoutMs: 60_000, retries: 2, baseDelayMs: 6000 },
  );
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
  const res = await politeFetch(
    CISA_KEV_URL,
    { headers: { Accept: 'application/json' } },
    { timeoutMs: 60_000 },
  );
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

// ── cve.now ───────────────────────────────────────────────────────────

const CVE_NOW_BASE = 'https://cve.now';
const CVE_NOW_PAGE_SIZE = 200;
const CVE_NOW_PAGE_DELAY_MS = 500; // ~120 reads/min sem key — folga.
const CVE_NOW_ANON_WINDOW_DAYS = 3;
const CVE_NOW_KEY_WINDOW_DAYS = 30;

interface CveNowRow {
  type: string;
  kind?: string;
  id: string;
  url?: string;
  title?: string;
  /** Tombstone (entrada retirada/mergiada upstream) — status marcado. */
  status?: string;
  publishedAt?: string;
  modifiedAt?: string;
  cvss?: number | null;
  statedSeverity?: string | null;
  kev?: boolean;
  /** "vendor product" (minúsculas), ex: "thephpleague league/commonmark". */
  product?: string | null;
  fix?: string[];
  updatedAt?: string;
}

interface CveNowPage {
  items: CveNowRow[];
  next_cursor: string | null;
  next_since?: string;
  has_more: boolean;
}

async function fetchCveNowPage(
  params: { since?: string; cursor?: string },
  apiKey: string | undefined,
): Promise<CveNowPage> {
  const url = new URL(`${CVE_NOW_BASE}/api/v1/cves`);
  if (params.since) url.searchParams.set('since', params.since);
  if (params.cursor) url.searchParams.set('cursor', params.cursor);
  url.searchParams.set('limit', String(CVE_NOW_PAGE_SIZE));
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  // Sem retry aqui: `syncCveNow` já repete a MESMA página respeitando
  // o Retry-After e o orçamento de tentativas.
  const res = await politeFetch(url.toString(), { headers }, { retries: 0 });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(`cve.now HTTP ${res.status}: ${text.slice(0, 300) || res.statusText}`), {
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      body: text,
    });
  }
  return (await res.json()) as CveNowPage;
}

/** "vendor product" → product (o matcher faz join com o nome do pacote). */
function cveNowProduct(row: CveNowRow): string | null {
  const p = (row.product ?? '').trim().toLowerCase();
  if (!p) return null;
  const parts = p.split(/\s+/);
  return parts[parts.length - 1] ?? null;
}

/**
 * Upsert de 1 linha do cve.now. Regras de mesclagem com as outras fontes:
 *   • description — a listagem só traz o headline (title). Mantemos o
 *     texto completo do NVD/KEV; usamos o title só quando o campo está
 *     vazio (stub que ainda não foi enriquecido).
 *   • cvss3Score — o NVD é o classificador canônico: só preenchemos
 *     quando está nulo. Se o NVD já classificou, o score dele manda.
 *   • inCisaKev — o cve.now espelha a lista CISA: marcamos quando a
 *     linha diz `kev: true`. DESMARCAR é papel exclusivo do sync CISA
 *     KEV (fonte primária), que faz a limpeza do catálogo inteiro.
 *   • tombstones (withdrawn/merged) — ignoramos: não há coluna de
 *     status no modelo, e remover CVE do catálogo local pode quebrar
 *     findings históricos que a UI ainda referencia.
 */
async function upsertCveNowRow(row: CveNowRow, stats: IngestStats): Promise<void> {
  const cveId = row.id;
  if (!/^CVE-\d{4}-\d{4,}$/.test(cveId)) return;
  if (row.status === 'withdrawn' || row.status === 'merged') return;

  const publishedAt = row.publishedAt ? new Date(row.publishedAt) : new Date();
  const modifiedAt = row.modifiedAt ? new Date(row.modifiedAt) : new Date();
  const score = typeof row.cvss === 'number' ? row.cvss : null;
  const product = cveNowProduct(row);
  const url = row.url ?? `${CVE_NOW_BASE}/${cveId}`;
  const headline = (row.title ?? '').slice(0, 4000);

  const existing = await prisma.cve.findUnique({
    where: { cveId },
    select: {
      id: true,
      sources: true,
      cvss3Score: true,
      description: true,
      packagesNormalized: true,
      references: true,
    },
  });

  if (existing) {
    const sources = existing.sources.includes('cve-now')
      ? existing.sources
      : [...existing.sources, 'cve-now'];
    const fromNvd = existing.sources.includes('nvd');
    const packagesNormalized =
      product && !existing.packagesNormalized.includes(product)
        ? [...existing.packagesNormalized, product]
        : existing.packagesNormalized;
    const references = existing.references.includes(url)
      ? existing.references
      : [...existing.references, url].slice(0, 30);
    await prisma.cve.update({
      where: { cveId },
      data: {
        // `modifiedAt` do cve.now se move quando o catálogo atualiza a
        // entrada (KEV, fix, score) — vale registrar mesmo sem score novo.
        modifiedAt,
        description:
          fromNvd || existing.description ? existing.description : headline,
        ...(score != null && existing.cvss3Score == null
          ? { cvss3Score: score, severity: deriveSeverity(score) }
          : {}),
        ...(row.kev ? { inCisaKev: true } : {}),
        packagesNormalized,
        references,
        sources,
      },
    });
    stats.updated++;
  } else {
    // Stub — NVD/KEV enriquecem quando passarem pelo CVE.
    await prisma.cve.create({
      data: {
        cveId,
        publishedAt,
        modifiedAt,
        description: headline,
        cvss3Score: score,
        severity: deriveSeverity(score),
        inCisaKev: !!row.kev,
        packagesNormalized: product ? [product] : [],
        cpesAffected: [],
        references: [url],
        sources: ['cve-now'],
      },
    });
    stats.inserted++;
  }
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
    const res = await politeFetch(url.toString(), { headers }, { retries: 0, timeoutMs: 20_000 });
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

// ── cve.now: orquestração com log ─────────────────────────────────────

/**
 * Walk completa do delta do cve.now: pagina `?since=<último next_since>`
 * até `has_more = false`, upserta tudo e só então salva o `next_since`
 * assentado (em `CveIngestLog.lastModEndDate`, fonte 'cve-now').
 *
 * 1º run: backfill de até 3 dias (anon) / 30 dias (com key) — o resto
 * da história fica com o NVD (janela de 120 dias por slice).
 */
export async function syncCveNow(): Promise<void> {
  const apiKey = resolveCveNowApiKey(await getCveSettings())?.trim() || undefined;
  const windowDays = apiKey ? CVE_NOW_KEY_WINDOW_DAYS : CVE_NOW_ANON_WINDOW_DAYS;

  const log = await prisma.cveIngestLog.create({
    data: { source: 'cve-now', startedAt: new Date() },
  });

  const lastOk = await prisma.cveIngestLog.findFirst({
    where: { source: 'cve-now', ok: true, lastModEndDate: { not: null } },
    orderBy: { startedAt: 'desc' },
  });
  let since = lastOk?.lastModEndDate ?? new Date(Date.now() - windowDays * 86_400_000);

  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };
  let cursor: string | undefined;
  let settledSince: string | undefined;
  let retryBudget = 5;

  try {
    for (let page = 0; page < 1000; page++) {
      let res: CveNowPage;
      try {
        res = await fetchCveNowPage({ since: since.toISOString(), cursor }, apiKey);
        retryBudget = 5; // página ok — reseta o orçamento de retry
      } catch (err) {
        const e = err as { status?: number; retryAfter?: string; body?: string };
        if ((e.status === 429 || e.status === 503) && retryBudget > 0) {
          // Retryable: espera o Retry-After e repete a MESMA página.
          // Nunca avança `since` no meio de uma walk.
          retryBudget--;
          const waitMs = Math.max(1, Number(e.retryAfter) || 5) * 1000;
          console.warn(`[cveFeeds] cve.now HTTP ${e.status} — retry em ${Math.round(waitMs / 1000)}s`);
          await sleep(waitMs);
          continue;
        }
        if (e.status === 400 && /"since_too_old"/.test(e.body ?? '')) {
          // Nosso `since` ficou mais velho que a janela da API (servidor
          // parado dias): re-base no `max_since` que ela devolve e
          // reinicia a walk do zero.
          const m = /"max_since"\s*:\s*"([^"]+)"/.exec(e.body ?? '');
          const maxSince = m?.[1]
            ? new Date(m[1])
            : new Date(Date.now() - windowDays * 86_400_000);
          console.warn(`[cveFeeds] cve.now since_too_old — rebasing pra ${maxSince.toISOString()}`);
          since = maxSince;
          cursor = undefined;
          continue;
        }
        throw err;
      }

      for (const row of res.items ?? []) {
        await upsertCveNowRow(row, stats);
      }
      stats.fetched += (res.items ?? []).length;
      if (res.next_since) settledSince = res.next_since;

      if (!res.has_more || !res.next_cursor) break;
      cursor = res.next_cursor;
      await sleep(CVE_NOW_PAGE_DELAY_MS);
    }

    // Limites assentados só com walk completa. Erro no meio → log ok=false,
    // nenhum avanço: o próximo run repete a partir do último ok (linhas já
    // processadas voltam e o upsert é idempotente).
    stats.lastMod = settledSince ? new Date(settledSince) : new Date();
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
    console.log(
      `[cveFeeds] cve.now: ${stats.fetched} lidas · ${stats.inserted} novas · ${stats.updated} atualizadas`,
    );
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
