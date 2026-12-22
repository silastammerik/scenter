/**
 * Distro security advisories — Ubuntu USN, Debian DSA, RedHat RHSA.
 *
 * Diferente do NVD (que descreve CVEs abstratos), advisories de distro
 * dizem **qual versão fixada cada release tem**. É o dado que evita
 * falso-positivo no matcher do Sprint 2.
 *
 * Cada source tem sua peculiaridade:
 *   • Ubuntu — API estruturada em JSON (Canonical). Delta via
 *     `published_after=YYYY-MM-DD`. Cada USN traz `release_packages`
 *     que mapeia release codename → lista de pacotes fixados.
 *   • RedHat — endpoint `hydra/rest/securitydata` cospe lista de RHSAs
 *     com CVEs e severity. Versões fixadas vêm em "released_packages"
 *     (string longa estilo nome-versão-arch — parsamos heuristicamente).
 *   • Debian — DSA list em texto plano no salsa (canonical source da
 *     security team). Parse linha a linha — formato estável há anos.
 *
 * Idempotência: upsert por (source, advisoryId).
 * Log: usa `CveIngestLog` (mesmo do NVD/KEV) com source = "ubuntu" |
 * "rhel" | "debian".
 */

import { politeFetch } from '@/lib/vuln/http';
import { prisma } from '@/lib/prisma';

const UBUNTU_API = 'https://ubuntu.com/security/notices.json';
const REDHAT_API = 'https://access.redhat.com/hydra/rest/securitydata/csaf.json';
const DEBIAN_DSA_LIST =
  'https://salsa.debian.org/security-tracker-team/security-tracker/-/raw/master/data/DSA/list';

interface IngestStats {
  fetched: number;
  inserted: number;
  updated: number;
  lastMod: Date | null;
}

function normalizeSeverity(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s === 'critical') return 'critical';
  if (s === 'important' || s === 'high') return 'high';
  if (s === 'moderate' || s === 'medium') return 'medium';
  if (s === 'low' || s === 'negligible') return 'low';
  return null;
}

// ── Ubuntu USN ────────────────────────────────────────────────────────
//
// API: https://ubuntu.com/security/notices.json?limit=50&offset=0
//      ?published_after=YYYY-MM-DD
// Returns: { notices: [...], offset, limit, total_results }
// Each notice: { id, title, summary, description, published, cves: ["CVE-..."],
//                release_packages: { "jammy": [{ name, version, ... }], ... } }

interface UbuntuNotice {
  id: string;
  title: string;
  summary?: string;
  description?: string;
  published: string;
  /** Array de objetos enriquecidos. Pra IDs simples preferir `cves_ids`. */
  cves?: Array<{ id: string }>;
  /** Array flat de strings "CVE-XXXX-YYYY". */
  cves_ids?: string[];
  release_packages?: Record<
    string,
    Array<{ name: string; version?: string; pocket?: string; source_link?: string }>
  >;
  notes?: string;
}

interface UbuntuNoticesResponse {
  notices: UbuntuNotice[];
  offset: number;
  limit: number;
  total_results: number;
}

export async function ingestUbuntuUsn(opts: {
  publishedAfter?: Date;
} = {}): Promise<IngestStats> {
  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };
  // Ubuntu API limita `limit` em 20. Não tem filtro de data — iteramos
  // newest-first e cortamos quando passa do cutoff.
  const limit = 20;
  const cutoff = opts.publishedAfter?.getTime() ?? null;
  let offset = 0;
  let stop = false;

  while (!stop) {
    const url = new URL(UBUNTU_API);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('order', 'newest');
    const res = await politeFetch(
      url.toString(),
      { headers: { Accept: 'application/json' } },
      { timeoutMs: 60_000 },
    );
    if (!res.ok) {
      throw new Error(`Ubuntu USN HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const body = (await res.json()) as UbuntuNoticesResponse;
    if (body.notices.length === 0) break;

    for (const n of body.notices) {
      const ts = new Date(n.published).getTime();
      if (cutoff != null && ts < cutoff) {
        // Já passou do cutoff — encerra paginação. Notice tem `published`
        // estável (não muda em update), então é seguro cortar aqui.
        stop = true;
        break;
      }
      await upsertUbuntuNotice(n, stats);
      stats.fetched++;
    }

    const next = offset + body.notices.length;
    if (next >= body.total_results) break;
    offset = next;
  }

  stats.lastMod = new Date();
  return stats;
}

async function upsertUbuntuNotice(n: UbuntuNotice, stats: IngestStats): Promise<void> {
  // Aplaina `release_packages` em [{release, name, version}]
  const fixedPackages: Array<{ release: string; name: string; version: string }> = [];
  const releases = new Set<string>();
  for (const [release, pkgs] of Object.entries(n.release_packages ?? {})) {
    releases.add(release);
    for (const p of pkgs ?? []) {
      if (!p.name || !p.version) continue;
      fixedPackages.push({ release, name: p.name, version: p.version });
    }
  }
  // Ubuntu retorna `cves_ids` (array flat) e também `cves` (objetos
  // enriquecidos). Preferimos `cves_ids` quando presente; fallback
  // pega o `.id` dos objetos. Ambos os formatos aparecem em prod.
  const cveIds = (n.cves_ids ?? (n.cves ?? []).map((c) => c?.id).filter((x): x is string => !!x))
    .filter((c) => /^CVE-\d{4}-\d+$/i.test(c));
  const data = {
    title: n.title?.slice(0, 1000) ?? '',
    summary: (n.summary ?? n.description ?? '').slice(0, 4000),
    severity: null as string | null, // USN não tem severity própria — derivamos do CVE depois.
    publishedAt: new Date(n.published),
    modifiedAt: new Date(n.published),
    affectedReleases: [...releases],
    fixedPackagesJson: JSON.stringify(fixedPackages),
    cveIds,
    sourceUrl: `https://ubuntu.com/security/notices/${n.id}`,
  };
  const existing = await prisma.distroAdvisory.findUnique({
    where: { source_advisoryId: { source: 'ubuntu', advisoryId: n.id } },
    select: { id: true },
  });
  if (existing) {
    await prisma.distroAdvisory.update({
      where: { id: existing.id },
      data,
    });
    stats.updated++;
  } else {
    await prisma.distroAdvisory.create({
      data: { source: 'ubuntu', advisoryId: n.id, ...data },
    });
    stats.inserted++;
  }
}

// ── RedHat RHSA ───────────────────────────────────────────────────────
//
// API: https://access.redhat.com/hydra/rest/securitydata/cvrf.json
//      ?per_page=1000&after=YYYY-MM-DD
// Each item:
//   { RHSA, severity, released_on, CVEs: ["CVE-..."], bugzilla,
//     released_packages: "name1-vers-rel.arch.rpm name2-...",
//     resource_url }
// Releases afetadas vêm embutidas no NVR (name-version-release) — ex:
// "openssh-server-8.9p1-3.el9_3.x86_64.rpm". Extraímos `el9` via regex.

interface RedHatAdv {
  RHSA: string;
  severity?: string;
  released_on?: string;
  CVEs?: string[];
  bugzillas?: string[];
  /** Array de strings NVR (name-epoch:version.release.arch). */
  released_packages?: string[];
  resource_url?: string;
  synopsis?: string;
}

export async function ingestRedHatErrata(opts: {
  afterDate?: Date;
} = {}): Promise<IngestStats> {
  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };
  const perPage = 1000;
  let page = 1;
  while (true) {
    const url = new URL(REDHAT_API);
    url.searchParams.set('per_page', String(perPage));
    url.searchParams.set('page', String(page));
    if (opts.afterDate) {
      url.searchParams.set('after', opts.afterDate.toISOString().slice(0, 10));
    }
    const res = await politeFetch(
      url.toString(),
      { headers: { Accept: 'application/json' } },
      { timeoutMs: 60_000 },
    );
    if (!res.ok) {
      throw new Error(`RedHat HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const items = (await res.json()) as RedHatAdv[];
    if (!Array.isArray(items) || items.length === 0) break;
    for (const it of items) {
      await upsertRedHatAdv(it, stats);
    }
    stats.fetched += items.length;
    if (items.length < perPage) break;
    page++;
  }
  stats.lastMod = new Date();
  return stats;
}

/**
 * Extrai release (el8/el9/...) + nome + versão do NVR.
 *
 * Formato RHSA: `name-EPOCH:version-release.arch`
 * Ex: `kernel-0:6.12.0-211.7.el10nv.aarch64`
 *   • name    = `kernel`
 *   • epoch   = `0`
 *   • version = `6.12.0`
 *   • release = `211.7.el10nv`  (carrega o `elN`)
 *   • arch    = `aarch64`
 *
 * Filtra ruído: debuginfo, debugsource, devel-matched (não interessam
 * pra matching contra packages do agent).
 */
function parseRedHatPackages(raw: string[] | undefined): {
  releases: string[];
  packages: Array<{ release: string; name: string; version: string }>;
} {
  const releases = new Set<string>();
  const packages: Array<{ release: string; name: string; version: string }> = [];
  if (!raw) return { releases: [], packages: [] };
  const seen = new Set<string>(); // dedupe por (release|name|version)
  for (const token of raw) {
    // Skip noise — debuginfo/debugsource/src não interessam pro matcher.
    if (/-debug(info|source)?-/.test(token)) continue;
    if (token.endsWith('.src')) continue;
    // Parse: name-EPOCH:version-release.arch
    const m = /^(.+?)-(\d+):([^-]+)-(.+)\.([^.]+)$/.exec(token);
    if (!m) continue;
    const name = m[1]!;
    const version = m[3]!;
    const release = m[4]!;
    // Release contém algo tipo `211.7.el10nv` ou `1.el9_3` — pega o elN.
    const relMatch = /\.(el|rhel)(\d+)/i.exec(release);
    const releaseKey = relMatch ? `el${relMatch[2]}` : 'unknown';
    releases.add(releaseKey);
    const dedupeKey = `${releaseKey}|${name}|${version}-${release}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    packages.push({ release: releaseKey, name, version: `${version}-${release}` });
  }
  return { releases: [...releases], packages };
}

async function upsertRedHatAdv(it: RedHatAdv, stats: IngestStats): Promise<void> {
  const { releases, packages } = parseRedHatPackages(it.released_packages);
  const cveIds = (it.CVEs ?? []).filter((c) => /^CVE-\d{4}-\d+$/i.test(c));
  const data = {
    title: it.synopsis?.slice(0, 1000) ?? it.RHSA,
    summary: (it.synopsis ?? '').slice(0, 4000),
    severity: normalizeSeverity(it.severity),
    publishedAt: it.released_on ? new Date(it.released_on) : new Date(),
    modifiedAt: it.released_on ? new Date(it.released_on) : null,
    affectedReleases: releases,
    fixedPackagesJson: JSON.stringify(packages),
    cveIds,
    sourceUrl: it.resource_url ?? `https://access.redhat.com/errata/${it.RHSA}`,
  };
  const existing = await prisma.distroAdvisory.findUnique({
    where: { source_advisoryId: { source: 'rhel', advisoryId: it.RHSA } },
    select: { id: true },
  });
  if (existing) {
    await prisma.distroAdvisory.update({ where: { id: existing.id }, data });
    stats.updated++;
  } else {
    await prisma.distroAdvisory.create({
      data: { source: 'rhel', advisoryId: it.RHSA, ...data },
    });
    stats.inserted++;
  }
}

// ── Debian DSA ────────────────────────────────────────────────────────
//
// Source: text file maintained pelo security-tracker team.
// Formato (cada bloco):
//   [DD Mon YYYY] DSA-NNNN-N package-name - short text
//        {CVE-XXXX-YYYY CVE-XXXX-ZZZZ}
//        [bookworm] - package-name version
//        [bullseye] - package-name version
//
// Parse linha-a-linha. Formato estável há mais de uma década.

interface ParsedDsa {
  id: string;          // "DSA-5876-1"
  publishedAt: Date;
  package: string;
  title: string;
  cveIds: string[];
  fixed: Array<{ release: string; name: string; version: string }>;
  releases: string[];
}

export async function ingestDebianDsa(): Promise<IngestStats> {
  const stats: IngestStats = { fetched: 0, inserted: 0, updated: 0, lastMod: null };
  const res = await politeFetch(
    DEBIAN_DSA_LIST,
    { headers: { Accept: 'text/plain, */*' } },
    { timeoutMs: 60_000 },
  );
  if (!res.ok) {
    throw new Error(`Debian DSA HTTP ${res.status}`);
  }
  const text = await res.text();
  const advisories = parseDebianDsaList(text);
  for (const a of advisories) {
    await upsertDebianDsa(a, stats);
  }
  stats.fetched = advisories.length;
  stats.lastMod = new Date();
  return stats;
}

function parseDebianDsaList(text: string): ParsedDsa[] {
  const out: ParsedDsa[] = [];
  // Header de cada DSA começa coluna 0: "[01 Jan 2026] DSA-NNNN-N pkg - title"
  // Continuações começam com tab/espaço.
  const headerRe = /^\[(\d{1,2}\s+\w{3}\s+\d{4})\]\s+(DSA-\d+(?:-\d+)?)\s+(\S+)\s+-\s+(.+)$/;
  const cveRe = /CVE-\d{4}-\d+/g;
  const fixedRe = /^\s+\[(\S+)\]\s+-\s+(\S+)\s+(\S+)/;

  let current: ParsedDsa | null = null;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const h = headerRe.exec(line);
    if (h) {
      if (current) out.push(current);
      current = {
        id: h[2]!,
        publishedAt: parseDebianDate(h[1]!),
        package: h[3]!,
        title: h[4]!.trim(),
        cveIds: [],
        fixed: [],
        releases: [],
      };
      continue;
    }
    if (!current) continue;
    // CVEs entre { }
    const cveMatches = line.match(cveRe);
    if (cveMatches) {
      for (const c of cveMatches) {
        if (!current.cveIds.includes(c)) current.cveIds.push(c);
      }
    }
    // Fixed: "    [bookworm] - package version"
    const f = fixedRe.exec(line);
    if (f) {
      const release = f[1]!;
      if (!current.releases.includes(release)) current.releases.push(release);
      current.fixed.push({ release, name: f[2]!, version: f[3]! });
    }
  }
  if (current) out.push(current);
  return out;
}

function parseDebianDate(s: string): Date {
  // "01 Jan 2026" — Date.parse aceita esse formato em todos os engines modernos.
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return new Date();
  return new Date(t);
}

async function upsertDebianDsa(a: ParsedDsa, stats: IngestStats): Promise<void> {
  const data = {
    title: `${a.package}: ${a.title}`.slice(0, 1000),
    summary: a.title.slice(0, 4000),
    severity: null,
    publishedAt: a.publishedAt,
    modifiedAt: a.publishedAt,
    affectedReleases: a.releases,
    fixedPackagesJson: JSON.stringify(a.fixed),
    cveIds: a.cveIds,
    sourceUrl: `https://www.debian.org/security/${a.publishedAt.getUTCFullYear()}/${a.id.toLowerCase()}`,
  };
  const existing = await prisma.distroAdvisory.findUnique({
    where: { source_advisoryId: { source: 'debian', advisoryId: a.id } },
    select: { id: true },
  });
  if (existing) {
    await prisma.distroAdvisory.update({ where: { id: existing.id }, data });
    stats.updated++;
  } else {
    await prisma.distroAdvisory.create({
      data: { source: 'debian', advisoryId: a.id, ...data },
    });
    stats.inserted++;
  }
}

// ── Orquestração com log ──────────────────────────────────────────────

export async function syncUbuntu(opts: { sinceDaysBack?: number } = {}): Promise<void> {
  const log = await prisma.cveIngestLog.create({
    data: { source: 'ubuntu', startedAt: new Date() },
  });
  try {
    const lastOk = await prisma.cveIngestLog.findFirst({
      where: { source: 'ubuntu', ok: true, lastModEndDate: { not: null } },
      orderBy: { startedAt: 'desc' },
    });
    const publishedAfter =
      opts.sinceDaysBack != null
        ? new Date(Date.now() - opts.sinceDaysBack * 86400_000)
        : lastOk?.lastModEndDate
          ? new Date(lastOk.lastModEndDate.getTime() - 86400_000)
          : new Date(Date.now() - 365 * 86400_000);
    const stats = await ingestUbuntuUsn({ publishedAfter });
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

export async function syncRedHat(opts: { sinceDaysBack?: number } = {}): Promise<void> {
  const log = await prisma.cveIngestLog.create({
    data: { source: 'rhel', startedAt: new Date() },
  });
  try {
    const lastOk = await prisma.cveIngestLog.findFirst({
      where: { source: 'rhel', ok: true, lastModEndDate: { not: null } },
      orderBy: { startedAt: 'desc' },
    });
    const afterDate =
      opts.sinceDaysBack != null
        ? new Date(Date.now() - opts.sinceDaysBack * 86400_000)
        : lastOk?.lastModEndDate
          ? new Date(lastOk.lastModEndDate.getTime() - 86400_000)
          : new Date(Date.now() - 365 * 86400_000);
    const stats = await ingestRedHatErrata({ afterDate });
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

export async function syncDebian(): Promise<void> {
  const log = await prisma.cveIngestLog.create({
    data: { source: 'debian', startedAt: new Date() },
  });
  try {
    // Debian é always-full — arquivo pequeno (~500KB), upsert idempotente.
    const stats = await ingestDebianDsa();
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
