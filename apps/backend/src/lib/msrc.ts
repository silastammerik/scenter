/**
 * Vulnerabilidades do Windows a partir do MSRC (Microsoft Security
 * Response Center), API CVRF v3.0 — pública, sem chave.
 *
 *   GET /cvrf/v3.0/updates            → { value: [{ ID, InitialReleaseDate,
 *                                         CurrentReleaseDate, ... }] }
 *   GET /cvrf/v3.0/cvrf/<ID>          → documento do mês (~20 MB em JSON)
 *
 * Formato confirmado em chamada real (ver `__fixtures__/msrc-*.json`,
 * recortes de respostas reais). O que importa em cada `Vulnerability`:
 *
 *   • `CVE`, `Title.Value`
 *   • `Threats[]` com `Type: 3` → severidade por produto ("Critical",
 *     "Important", "Moderate", "Low").
 *   • `Remediations[]` com `Type: 2` (correção do fabricante):
 *     `Description.Value` = número do KB, `FixedBuild` = "10.0.20348.5870",
 *     `SubType` = "Security Update" | "Security Hotpatch Update" |
 *     "Monthly Rollup" | "Servicing Stack Update", `ProductID[]`.
 *     Remediações de outros tipos não têm `Description` nem `FixedBuild`.
 *
 * Como o Windows é cumulativo, a regra é simples: o servidor está
 * vulnerável a um CVE quando o build dele (versão + UBR) é MENOR que o
 * `FixedBuild` do produto dele. Não depende de o Windows Update já ter
 * oferecido a correção.
 *
 * Só o sistema operacional é coberto (produtos "Windows Server …" e
 * "Windows 10/11 …" com build 10.0.x). Office, SQL Server, Exchange, .NET
 * e afins ficam de fora: exigem comparar a versão de cada produto do
 * inventário, o que é outra etapa.
 *
 * Este arquivo é dividido em três partes: parser puro, avaliador puro e
 * a parte que fala com a rede e o banco (`syncMsrc`, `matchWindowsServer`).
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

export const MSRC_SOURCE = 'msrc';
/** Nome fixo do "pacote" nos achados de Windows (a correção é o próprio SO). */
export const WINDOWS_PACKAGE_NAME = 'windows';

const MSRC_API = 'https://api.msrc.microsoft.com/cvrf/v3.0';
const MSRC_ID_RE = /^[A-Za-z0-9-]{4,20}$/;
const BUILD_RE = /^10\.0\.(\d{4,6})\.(\d{1,6})$/;
const CVE_RE = /^CVE-\d{4}-\d{4,}$/;

// ── Tipos do documento (só o que usamos) ──────────────────────────────

interface CvrfValue {
  Value?: string | null;
}

interface CvrfRemediation {
  Description?: CvrfValue | null;
  URL?: string | null;
  ProductID?: string[] | null;
  Type?: number | null;
  SubType?: string | null;
  FixedBuild?: string | null;
}

interface CvrfThreat {
  Description?: CvrfValue | null;
  ProductID?: string[] | null;
  Type?: number | null;
}

interface CvrfVulnerability {
  Title?: CvrfValue | null;
  CVE?: string | null;
  Threats?: CvrfThreat[] | null;
  Remediations?: CvrfRemediation[] | null;
}

export interface CvrfDocument {
  DocumentTitle?: CvrfValue | null;
  DocumentTracking?: {
    Identification?: { ID?: CvrfValue | null } | null;
    InitialReleaseDate?: string | null;
    CurrentReleaseDate?: string | null;
  } | null;
  ProductTree?: { FullProductName?: Array<{ ProductID?: string; Value?: string }> | null } | null;
  Vulnerability?: CvrfVulnerability[] | null;
}

export interface MsrcUpdateEntry {
  ID: string;
  InitialReleaseDate?: string | null;
  CurrentReleaseDate?: string | null;
}

// ── Resultado do parser ───────────────────────────────────────────────

/**
 * Correção de um CVE para uma linha do Windows. `release` separa servidor
 * de desktop porque o mesmo build base tem numeração de UBR diferente
 * (ex.: 26100 é Windows 11 24H2 e também Windows Server 2025).
 */
export interface MsrcFixedEntry {
  /** "server:10.0.20348" ou "client:10.0.26100" */
  release: string;
  name: typeof WINDOWS_PACKAGE_NAME;
  /** Build da atualização cumulativa que corrige ("10.0.20348.5870"). */
  version: string;
  /** "KB5131090" */
  kb: string | null;
  /** Build do hotpatch equivalente, quando existe. */
  hotpatch?: string;
  hotpatchKb?: string | null;
}

export interface MsrcAdvisory {
  cveId: string;
  title: string;
  severity: string | null;
  publishedAt: Date;
  modifiedAt: Date | null;
  documentId: string;
  affectedReleases: string[];
  fixed: MsrcFixedEntry[];
}

// ── Funções puras ─────────────────────────────────────────────────────

/** Compara dois builds "10.0.B.U". Retorna <0, 0 ou >0; null se algum for inválido. */
export function compareWindowsBuilds(a: string, b: string): number | null {
  const ma = BUILD_RE.exec(a);
  const mb = BUILD_RE.exec(b);
  if (!ma || !mb) return null;
  const da = parseInt(ma[1]!, 10) - parseInt(mb[1]!, 10);
  if (da !== 0) return da;
  return parseInt(ma[2]!, 10) - parseInt(mb[2]!, 10);
}

/** "server" | "client" a partir do nome do produto; null = não é o SO. */
export function windowsProductKind(productName: string): 'server' | 'client' | null {
  if (/^Windows Server \d{4}/.test(productName)) return 'server';
  if (/^Windows 1[01] /.test(productName)) return 'client';
  return null;
}

/** Chave da linha do Windows: "server:10.0.20348". */
export function windowsReleaseKey(
  isServer: boolean,
  build: string | null | undefined,
): string | null {
  const m = BUILD_RE.exec(build ?? '');
  if (!m) return null;
  return `${isServer ? 'server' : 'client'}:10.0.${m[1]}`;
}

function normalizeMsrcSeverity(raw: string | null | undefined): string | null {
  switch ((raw ?? '').toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'important':
      return 'high';
    case 'moderate':
      return 'medium';
    case 'low':
      return 'low';
    default:
      return null;
  }
}

const SEVERITY_RANK: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };

function parseDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 1990 ? null : d;
}

function kbLabel(raw: string | null | undefined): string | null {
  const m = /^(?:KB)?(\d{6,8})$/i.exec((raw ?? '').trim());
  return m ? `KB${m[1]}` : null;
}

/**
 * Extrai os CVEs que têm correção para alguma linha do Windows 10.0.x.
 * Pura: recebe o JSON do documento, devolve a lista. CVEs que só afetam
 * outros produtos são ignorados.
 */
export function parseCvrfDocument(doc: CvrfDocument): MsrcAdvisory[] {
  const kinds = new Map<string, 'server' | 'client'>();
  for (const p of doc.ProductTree?.FullProductName ?? []) {
    if (!p?.ProductID || !p.Value) continue;
    const kind = windowsProductKind(p.Value);
    if (kind) kinds.set(p.ProductID, kind);
  }

  const documentId = doc.DocumentTracking?.Identification?.ID?.Value ?? '';
  const publishedAt = parseDate(doc.DocumentTracking?.InitialReleaseDate) ?? new Date(0);
  const modifiedAt = parseDate(doc.DocumentTracking?.CurrentReleaseDate);

  const out: MsrcAdvisory[] = [];
  for (const v of doc.Vulnerability ?? []) {
    const cveId = (v?.CVE ?? '').trim().toUpperCase();
    if (!CVE_RE.test(cveId)) continue;

    const byRelease = new Map<string, MsrcFixedEntry>();
    const relevantProducts = new Set<string>();
    for (const r of v.Remediations ?? []) {
      if (r?.Type !== 2) continue;
      const subType = r.SubType ?? '';
      // A pilha de serviço não corrige o CVE em si e tem build próprio.
      if (/servicing stack/i.test(subType)) continue;
      const m = BUILD_RE.exec(r.FixedBuild ?? '');
      if (!m) continue;
      const isHotpatch = /hotpatch/i.test(subType);
      const kb = kbLabel(r.Description?.Value);
      for (const pid of r.ProductID ?? []) {
        const kind = kinds.get(pid);
        if (!kind) continue;
        relevantProducts.add(pid);
        const release = `${kind}:10.0.${m[1]}`;
        let entry = byRelease.get(release);
        if (!entry) {
          entry = { release, name: WINDOWS_PACKAGE_NAME, version: '', kb: null };
          byRelease.set(release, entry);
        }
        const build = r.FixedBuild!;
        if (isHotpatch) {
          // Mais de um hotpatch para a mesma linha: fica o menor (o
          // primeiro que corrigiu).
          if (!entry.hotpatch || (compareWindowsBuilds(build, entry.hotpatch) ?? 0) < 0) {
            entry.hotpatch = build;
            entry.hotpatchKb = kb;
          }
        } else if (!entry.version || (compareWindowsBuilds(build, entry.version) ?? 0) > 0) {
          // Edições da mesma linha com builds diferentes: fica o maior,
          // que é o lado conservador (nunca esconde um achado).
          entry.version = build;
          entry.kb = kb;
        }
      }
    }

    const fixed: MsrcFixedEntry[] = [];
    for (const e of byRelease.values()) {
      if (!e.version) {
        // Só existe hotpatch publicado: ele vira a correção de referência.
        if (!e.hotpatch) continue;
        fixed.push({ release: e.release, name: e.name, version: e.hotpatch, kb: e.hotpatchKb ?? null });
        continue;
      }
      fixed.push(e);
    }
    if (fixed.length === 0) continue;
    fixed.sort((a, b) => a.release.localeCompare(b.release));

    let severity: string | null = null;
    for (const t of v.Threats ?? []) {
      if (t?.Type !== 3) continue;
      if (!(t.ProductID ?? []).some((p) => relevantProducts.has(p))) continue;
      const s = normalizeMsrcSeverity(t.Description?.Value);
      if (s && (!severity || SEVERITY_RANK[s]! > SEVERITY_RANK[severity]!)) severity = s;
    }

    out.push({
      cveId,
      title: (v.Title?.Value ?? cveId).slice(0, 1000),
      severity,
      publishedAt,
      modifiedAt,
      documentId,
      affectedReleases: fixed.map((f) => f.release),
      fixed,
    });
  }
  return out;
}

export interface WindowsFindingCandidate {
  cveId: string;
  fixedVersion: string;
  /** KB que corrige — vira `advisoryId` do achado. */
  kb: string | null;
  advisorySeverity: string | null;
}

/**
 * Decide, para um servidor, quais CVEs do catálogo ainda estão abertos.
 * Pura. Corrigido quando `build >= cumulativa` ou quando o build é
 * exatamente o do hotpatch (máquinas em hotpatch ficam num build menor
 * que o da cumulativa do mesmo mês).
 */
export function evaluateWindowsBuild(
  releaseKey: string,
  build: string,
  advisories: ReadonlyArray<{
    cveId: string;
    severity: string | null;
    fixed: ReadonlyArray<MsrcFixedEntry>;
  }>,
): WindowsFindingCandidate[] {
  const out = new Map<string, WindowsFindingCandidate>();
  for (const a of advisories) {
    const entry = a.fixed.find((f) => f.release === releaseKey && f.name === WINDOWS_PACKAGE_NAME);
    if (!entry) continue;
    const cmp = compareWindowsBuilds(build, entry.version);
    if (cmp === null || cmp >= 0) continue;
    if (entry.hotpatch) {
      const hp = compareWindowsBuilds(build, entry.hotpatch);
      if (hp !== null && hp >= 0) continue;
    }
    out.set(a.cveId, {
      cveId: a.cveId,
      fixedVersion: entry.version,
      kb: entry.kb,
      advisorySeverity: a.severity,
    });
  }
  return [...out.values()];
}

/**
 * Quais documentos mensais buscar. Primeira carga: os publicados dentro
 * da janela. Depois: só os que a Microsoft revisou desde a última carga.
 * Devolve do mais antigo para o mais novo (o mais novo vence no upsert).
 */
export function selectMsrcDocuments(
  entries: ReadonlyArray<MsrcUpdateEntry>,
  opts: { since: Date | null; backfillFrom: Date },
): string[] {
  const picked: Array<{ id: string; at: number }> = [];
  for (const e of entries) {
    if (!e?.ID || !MSRC_ID_RE.test(e.ID)) continue;
    const initial = parseDate(e.InitialReleaseDate);
    const current = parseDate(e.CurrentReleaseDate) ?? initial;
    if (!initial || !current) continue;
    const wanted = opts.since
      ? current.getTime() > opts.since.getTime()
      : initial.getTime() >= opts.backfillFrom.getTime();
    if (wanted) picked.push({ id: e.ID, at: initial.getTime() });
  }
  picked.sort((a, b) => a.at - b.at);
  return picked.map((p) => p.id);
}

// ── Rede + banco ──────────────────────────────────────────────────────

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`MSRC HTTP ${res.status} em ${url}`);
  return (await res.json()) as T;
}

export interface MsrcIngestStats {
  fetched: number;
  inserted: number;
  updated: number;
}

/** Grava no catálogo os CVEs de um documento já baixado. */
export async function ingestCvrfDocument(doc: CvrfDocument): Promise<MsrcIngestStats> {
  const stats: MsrcIngestStats = { fetched: 0, inserted: 0, updated: 0 };
  await storeAdvisories(parseCvrfDocument(doc), stats);
  return stats;
}

async function storeAdvisories(list: MsrcAdvisory[], stats: MsrcIngestStats): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK);
    const existing = await prisma.distroAdvisory.findMany({
      where: { source: MSRC_SOURCE, advisoryId: { in: chunk.map((a) => a.cveId) } },
      select: { id: true, advisoryId: true, fixedPackagesJson: true, severity: true, title: true },
    });
    const byId = new Map(existing.map((e) => [e.advisoryId, e]));
    for (const a of chunk) {
      const fixedPackagesJson = JSON.stringify(a.fixed);
      const data = {
        title: a.title,
        summary: a.documentId ? `MSRC ${a.documentId}` : 'MSRC',
        severity: a.severity,
        publishedAt: a.publishedAt,
        modifiedAt: a.modifiedAt,
        affectedReleases: a.affectedReleases,
        fixedPackagesJson,
        cveIds: [a.cveId],
        sourceUrl: `https://msrc.microsoft.com/update-guide/vulnerability/${a.cveId}`,
      };
      const prev = byId.get(a.cveId);
      if (!prev) {
        await prisma.distroAdvisory.create({
          data: { source: MSRC_SOURCE, advisoryId: a.cveId, ...data },
        });
        stats.inserted++;
      } else if (
        prev.fixedPackagesJson !== fixedPackagesJson ||
        prev.severity !== a.severity ||
        prev.title !== a.title
      ) {
        await prisma.distroAdvisory.update({ where: { id: prev.id }, data });
        stats.updated++;
      }
      stats.fetched++;
    }
  }
}

/** Meses de histórico na primeira carga. */
const BACKFILL_MONTHS = 12;

/**
 * Sincroniza o catálogo MSRC. Não faz nada enquanto o painel não tiver
 * nenhum servidor Windows — cada documento mensal pesa ~20 MB.
 */
export async function syncMsrc(opts: { force?: boolean } = {}): Promise<void> {
  if (!opts.force) {
    const anyWindows = await prisma.server.findFirst({
      where: { osFamily: 'windows' },
      select: { id: true },
    });
    if (!anyWindows) return;
  }
  const log = await prisma.cveIngestLog.create({
    data: { source: MSRC_SOURCE, startedAt: new Date() },
  });
  const stats: MsrcIngestStats = { fetched: 0, inserted: 0, updated: 0 };
  try {
    const lastOk = await prisma.cveIngestLog.findFirst({
      where: { source: MSRC_SOURCE, ok: true, lastModEndDate: { not: null } },
      orderBy: { startedAt: 'desc' },
    });
    const startedAt = new Date();
    const index = await fetchJson<{ value?: MsrcUpdateEntry[] }>(`${MSRC_API}/updates`, 30_000);
    const ids = selectMsrcDocuments(index.value ?? [], {
      // 1 dia de folga: a data de revisão do índice e o relógio local
      // não precisam bater.
      since: lastOk?.lastModEndDate ? new Date(lastOk.lastModEndDate.getTime() - 86400_000) : null,
      backfillFrom: new Date(Date.now() - BACKFILL_MONTHS * 31 * 86400_000),
    });
    for (const id of ids) {
      const doc = await fetchJson<CvrfDocument>(
        `${MSRC_API}/cvrf/${encodeURIComponent(id)}`,
        120_000,
      );
      await storeAdvisories(parseCvrfDocument(doc), stats);
    }
    await prisma.cveIngestLog.update({
      where: { id: log.id },
      data: {
        finishedAt: new Date(),
        ok: true,
        itemsFetched: stats.fetched,
        itemsInserted: stats.inserted,
        itemsUpdated: stats.updated,
        lastModEndDate: startedAt,
      },
    });
  } catch (err) {
    await prisma.cveIngestLog.update({
      where: { id: log.id },
      data: {
        finishedAt: new Date(),
        ok: false,
        itemsFetched: stats.fetched,
        itemsInserted: stats.inserted,
        itemsUpdated: stats.updated,
        error: err instanceof Error ? err.message : String(err),
      },
    });
    throw err;
  }
}

export interface WindowsMatchOutcome {
  releaseKey: string | null;
  build: string | null;
  advisoriesScanned: number;
  opened: number;
  updated: number;
  resolved: number;
  skipped?: string;
}

/**
 * Reconcilia os achados de um servidor Windows com o catálogo MSRC.
 * Idempotente; escreve só o que mudou (um servidor atrasado pode ter
 * centenas de CVEs abertos e o heartbeat chega toda hora).
 */
export async function matchWindowsServer(server: {
  id: number;
  workspaceId: number;
}): Promise<WindowsMatchOutcome> {
  const empty: WindowsMatchOutcome = {
    releaseKey: null,
    build: null,
    advisoriesScanned: 0,
    opened: 0,
    updated: 0,
    resolved: 0,
  };
  const snap = await prisma.snapshot.findFirst({
    where: { serverId: server.id, source: 'agent', windowsJson: { not: null } },
    orderBy: { collectedAt: 'desc' },
    select: { windowsJson: true, kernel: true },
  });
  if (!snap?.windowsJson) return { ...empty, skipped: 'sem dados do Windows ainda' };
  let info: { build?: string | null; isServer?: boolean };
  try {
    info = JSON.parse(snap.windowsJson) as typeof info;
  } catch {
    return { ...empty, skipped: 'windowsJson inválido' };
  }
  const build = info.build ?? snap.kernel ?? null;
  const releaseKey = windowsReleaseKey(info.isServer !== false, build);
  if (!build || !releaseKey) {
    return { ...empty, build, skipped: `build não reconhecido: ${build ?? '?'}` };
  }

  const rows = await prisma.distroAdvisory.findMany({
    where: { source: MSRC_SOURCE, affectedReleases: { has: releaseKey } },
    select: { advisoryId: true, severity: true, fixedPackagesJson: true },
  });
  if (rows.length === 0) {
    // Catálogo ainda não carregado (ou linha sem suporte): não mexe nos
    // achados existentes — "sem dados" não é "corrigido".
    return { ...empty, build, releaseKey, skipped: 'catálogo MSRC sem esta linha do Windows' };
  }
  const advisories = rows.flatMap((r) => {
    try {
      return [
        {
          cveId: r.advisoryId,
          severity: r.severity,
          fixed: JSON.parse(r.fixedPackagesJson) as MsrcFixedEntry[],
        },
      ];
    } catch {
      return [];
    }
  });
  const candidates = evaluateWindowsBuild(releaseKey, build, advisories);

  const cves = candidates.length
    ? await prisma.cve.findMany({
        where: { cveId: { in: candidates.map((c) => c.cveId) } },
        select: { cveId: true, severity: true, cvss3Score: true, inCisaKev: true },
      })
    : [];
  const cveById = new Map(cves.map((c) => [c.cveId, c]));

  const existing = await prisma.securityFinding.findMany({
    where: { serverId: server.id, packageName: WINDOWS_PACKAGE_NAME },
    select: {
      id: true,
      cveId: true,
      status: true,
      severity: true,
      cvss3Score: true,
      inCisaKev: true,
      installedVersion: true,
      fixedVersion: true,
      advisoryId: true,
    },
  });
  const existingByCve = new Map(existing.map((f) => [f.cveId, f]));
  const now = new Date();
  const outcome: WindowsMatchOutcome = {
    ...empty,
    build,
    releaseKey,
    advisoriesScanned: advisories.length,
  };

  const creates: Prisma.SecurityFindingCreateManyInput[] = [];
  const unchangedIds: number[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    seen.add(c.cveId);
    const cve = cveById.get(c.cveId);
    const inKev = cve?.inCisaKev ?? false;
    const severity = inKev ? 'critical' : (cve?.severity ?? c.advisorySeverity ?? 'unknown');
    const fields = {
      severity,
      cvss3Score: cve?.cvss3Score ?? null,
      inCisaKev: inKev,
      installedVersion: build,
      fixedVersion: c.fixedVersion,
      advisorySource: MSRC_SOURCE,
      advisoryId: c.kb,
    };
    const prev = existingByCve.get(c.cveId);
    if (!prev) {
      creates.push({
        workspaceId: server.workspaceId,
        serverId: server.id,
        cveId: c.cveId,
        packageName: WINDOWS_PACKAGE_NAME,
        status: 'open',
        lastSeenAt: now,
        ...fields,
      });
      continue;
    }
    // Achado que o usuário marcou (ignorado etc.) mantém o status.
    const reopen = prev.status === 'resolved';
    const changed =
      reopen ||
      prev.severity !== fields.severity ||
      prev.cvss3Score !== fields.cvss3Score ||
      prev.inCisaKev !== fields.inCisaKev ||
      prev.installedVersion !== fields.installedVersion ||
      prev.fixedVersion !== fields.fixedVersion ||
      prev.advisoryId !== fields.advisoryId;
    if (changed) {
      await prisma.securityFinding.update({
        where: { id: prev.id },
        data: {
          ...fields,
          lastSeenAt: now,
          ...(reopen ? { status: 'open', resolvedAt: null } : {}),
        },
      });
      if (reopen) outcome.opened++;
      else outcome.updated++;
    } else {
      unchangedIds.push(prev.id);
      outcome.updated++;
    }
  }
  if (creates.length > 0) {
    await prisma.securityFinding.createMany({ data: creates, skipDuplicates: true });
    outcome.opened += creates.length;
  }
  if (unchangedIds.length > 0) {
    await prisma.securityFinding.updateMany({
      where: { id: { in: unchangedIds } },
      data: { lastSeenAt: now },
    });
  }
  const toResolve = existing.filter((f) => f.status === 'open' && !seen.has(f.cveId));
  if (toResolve.length > 0) {
    await prisma.securityFinding.updateMany({
      where: { id: { in: toResolve.map((f) => f.id) } },
      data: { status: 'resolved', resolvedAt: now },
    });
    outcome.resolved = toResolve.length;
  }
  return outcome;
}
