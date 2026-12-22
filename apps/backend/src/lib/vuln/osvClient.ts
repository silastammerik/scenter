/**
 * Cliente da API do OSV.dev.
 *
 * Fatos conferidos na documentação e em chamadas reais:
 *   • POST /v1/querybatch  body {queries:[{package:{name,ecosystem},version,page_token?}]}
 *     → {results:[{vulns?:[{id,modified}],next_page_token?}]} na ordem das queries.
 *     https://google.github.io/osv.dev/post-v1-querybatch/
 *   • Máximo de 1000 queries por lote (1001 → 400 "too many queries").
 *   • Paginação: uma query com mais de 1000 achados (ou o lote com mais
 *     de 3000) devolve `next_page_token`; reenvia-se SÓ essas queries,
 *     com `page_token`.
 *   • Ecossistema com prefixo inválido derruba o lote inteiro (400).
 *   • GET /v1/vulns/{id} devolve o registro completo.
 *     https://google.github.io/osv.dev/get-v1-vulns/
 *
 * O que sai daqui: ecossistema, nome do pacote e versão. Mais nada.
 */

import { cvss3BaseScore, normalizeSeverityLabel, severityFromScore } from '@/lib/vuln/cvss';
import { politeFetch, type PoliteFetchOptions } from '@/lib/vuln/http';

export const OSV_API_BASE = 'https://api.osv.dev';
export const OSV_MAX_BATCH = 1000;
/** Trava de segurança: nenhum pacote real passa disso (linux no Debian ≈ 4 páginas). */
const MAX_PAGES_PER_QUERY = 30;

export interface OsvQuery {
  ecosystem: string;
  name: string;
  version: string;
}

export interface OsvVulnRef {
  id: string;
  modified: string;
}

interface QueryBatchResponse {
  results?: Array<{
    vulns?: Array<{ id?: string; modified?: string }>;
    next_page_token?: string;
  }>;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function describeError(res: Response): Promise<string> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { message?: string };
      detail = parsed.message ?? text;
    } catch {
      detail = text;
    }
  } catch {
    /* sem corpo */
  }
  return `OSV HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`;
}

/**
 * Consulta N (pacote, versão) e devolve, na mesma ordem, a lista de
 * vulnerabilidades de cada um. Divide em lotes de até 1000 e segue a
 * paginação até o fim.
 */
export async function osvQueryBatch(
  queries: OsvQuery[],
  opts: PoliteFetchOptions = {},
): Promise<OsvVulnRef[][]> {
  const out: OsvVulnRef[][] = queries.map(() => []);
  const batches = chunk(
    queries.map((q, index) => ({ q, index })),
    OSV_MAX_BATCH,
  );

  for (const batch of batches) {
    let pending = batch.map((b) => ({ ...b, pageToken: null as string | null }));
    for (let page = 0; pending.length > 0; page++) {
      if (page >= MAX_PAGES_PER_QUERY) {
        throw new Error('OSV: paginação não terminou (limite de páginas atingido)');
      }
      const body = {
        queries: pending.map((p) => ({
          package: { name: p.q.name, ecosystem: p.q.ecosystem },
          version: p.q.version,
          ...(p.pageToken ? { page_token: p.pageToken } : {}),
        })),
      };
      const res = await politeFetch(
        `${OSV_API_BASE}/v1/querybatch`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        { timeoutMs: 60_000, ...opts },
      );
      if (!res.ok) throw new Error(await describeError(res));
      const json = (await res.json()) as QueryBatchResponse;
      const results = json.results ?? [];
      if (results.length !== pending.length) {
        throw new Error(
          `OSV: resposta com ${results.length} resultados pra ${pending.length} consultas`,
        );
      }
      const next: typeof pending = [];
      results.forEach((r, i) => {
        const p = pending[i]!;
        for (const v of r.vulns ?? []) {
          if (v.id) out[p.index]!.push({ id: v.id, modified: v.modified ?? '' });
        }
        if (r.next_page_token) next.push({ ...p, pageToken: r.next_page_token });
      });
      pending = next;
    }
  }

  // Uma mesma vuln pode repetir entre páginas — fica só a primeira.
  return out.map((list) => {
    const seen = new Set<string>();
    return list.filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)));
  });
}

// ─── Registro de vulnerabilidade ─────────────────────────────────────

/** Formato cru do OSV (só os campos que usamos). */
export interface OsvVulnRaw {
  id: string;
  modified?: string;
  withdrawn?: string;
  summary?: string;
  details?: string;
  aliases?: string[];
  upstream?: string[];
  related?: string[];
  severity?: Array<{ type?: string; score?: string }>;
  affected?: Array<{
    package?: { name?: string; ecosystem?: string };
    ranges?: Array<{
      type?: string;
      events?: Array<{ introduced?: string; fixed?: string; last_affected?: string }>;
    }>;
    ecosystem_specific?: {
      urgency?: string;
      binaries?: Array<Record<string, string>>;
    };
  }>;
  database_specific?: { severity?: string };
}

export interface OsvAffected {
  /** Ecossistema, ex. "Debian:12". */
  e: string;
  /** Nome do pacote como o OSV registra (fonte ou binário, depende da distro). */
  n: string;
  /** Versões que corrigem (eventos `fixed`). Vazio = sem correção conhecida. */
  fixed: string[];
  /** Binários corrigidos, quando o registro lista (Ubuntu, SUSE). */
  binaries?: Array<{ name: string; version: string }>;
}

export interface OsvVulnSummary {
  id: string;
  modified: string;
  cveIds: string[];
  aliases: string[];
  summary: string | null;
  severity: string | null;
  cvss3Score: number | null;
  withdrawn: boolean;
  affected: OsvAffected[];
}

const CVE_RE = /^CVE-\d{4}-\d{4,}$/;
/** Ids de distro que embutem o CVE: DEBIAN-CVE-2023-5678, UBUNTU-CVE-…, ALPINE-CVE-… */
const EMBEDDED_CVE_RE = /^[A-Z]+-(CVE-\d{4}-\d{4,})$/;

function cveOf(id: string): string | null {
  const v = id.trim().toUpperCase();
  if (CVE_RE.test(v)) return v;
  return EMBEDDED_CVE_RE.exec(v)?.[1] ?? null;
}

/**
 * CVEs de um registro OSV. Ordem de confiança: o próprio id, `aliases`
 * (mesma vulnerabilidade em outra base) e `upstream` (de onde o
 * advisory de distro deriva). `related` só entra como último recurso,
 * porque pode apontar vulnerabilidade parecida, não a mesma.
 */
export function extractCveIds(v: Pick<OsvVulnRaw, 'id' | 'aliases' | 'upstream' | 'related'>): string[] {
  const out = new Set<string>();
  for (const id of [v.id, ...(v.aliases ?? []), ...(v.upstream ?? [])]) {
    const cve = cveOf(id);
    if (cve) out.add(cve);
  }
  if (out.size === 0) {
    for (const id of v.related ?? []) {
      const cve = cveOf(id);
      if (cve) out.add(cve);
    }
  }
  return [...out].sort();
}

function parseBinaries(
  raw: Array<Record<string, string>> | undefined,
): Array<{ name: string; version: string }> | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: Array<{ name: string; version: string }> = [];
  for (const b of raw) {
    if (!b || typeof b !== 'object') continue;
    if (typeof b.binary_name === 'string') {
      // Ubuntu: {binary_name, binary_version}
      out.push({ name: b.binary_name, version: String(b.binary_version ?? '') });
    } else {
      // SUSE: {nomeDoBinário: versão, …}
      for (const [name, version] of Object.entries(b)) {
        if (typeof version === 'string') out.push({ name, version });
      }
    }
  }
  return out.length > 0 ? out : undefined;
}

export function summarizeOsvVuln(raw: OsvVulnRaw): OsvVulnSummary {
  let cvss3Score: number | null = null;
  let label: string | null = null;
  for (const s of raw.severity ?? []) {
    if (s.type === 'CVSS_V3' && cvss3Score === null) cvss3Score = cvss3BaseScore(s.score);
    else if (s.type && !s.type.startsWith('CVSS') && !label) label = normalizeSeverityLabel(s.score);
  }
  if (!label) label = normalizeSeverityLabel(raw.database_specific?.severity);

  const affected: OsvAffected[] = [];
  for (const a of raw.affected ?? []) {
    const e = a.package?.ecosystem;
    const n = a.package?.name;
    if (!e || !n) continue;
    const fixed: string[] = [];
    for (const r of a.ranges ?? []) {
      if (r.type !== 'ECOSYSTEM') continue;
      for (const ev of r.events ?? []) if (ev.fixed) fixed.push(ev.fixed);
    }
    const binaries = parseBinaries(a.ecosystem_specific?.binaries);
    affected.push({ e, n, fixed, ...(binaries ? { binaries } : {}) });
  }

  const aliases = [...new Set([...(raw.aliases ?? []), ...(raw.upstream ?? [])])];
  return {
    id: raw.id,
    modified: raw.modified ?? '',
    cveIds: extractCveIds(raw),
    aliases,
    summary: (raw.summary ?? raw.details ?? '').slice(0, 500) || null,
    severity: severityFromScore(cvss3Score) ?? label,
    cvss3Score,
    withdrawn: !!raw.withdrawn,
    affected,
  };
}

/** GET /v1/vulns/{id}. null quando o registro não existe mais (404). */
export async function osvGetVuln(
  id: string,
  opts: PoliteFetchOptions = {},
): Promise<OsvVulnSummary | null> {
  const res = await politeFetch(`${OSV_API_BASE}/v1/vulns/${encodeURIComponent(id)}`, {}, opts);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await describeError(res));
  return summarizeOsvVuln((await res.json()) as OsvVulnRaw);
}
