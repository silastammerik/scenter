/**
 * Matcher de segurança — cruza `Snapshot.packageUpdates` com o catálogo
 * de CVE/advisories e produz `SecurityFinding` rows.
 *
 * Pipeline pra cada servidor:
 *   1. Pega último snapshot do agent com `packageUpdatesJson` populado.
 *   2. Detecta distro + release do `osRelease` ("Ubuntu 22.04" → jammy).
 *   3. Pra cada update pendente, busca `DistroAdvisory` que tem o pacote
 *      fixado em release igual + nome igual + versão fixada ≤ available.
 *      Expande `advisory.cveIds[]` em findings (1 por CVE).
 *   4. Upsert por `(serverId, cveId, packageName)`. Re-scans bumpam
 *      `lastSeenAt`.
 *   5. Findings que não aparecem mais no scan atual → status `resolved`
 *      + `resolvedAt`.
 *
 * Sem fallback NVD-only nessa V1: matcher só dispara quando há advisory
 * (confiança alta). Match por CPE NVD vai pra Sprint 2.1 — gera muito
 * falso-positivo sem checagem de versão fixada.
 *
 * Performance: 1 query SQL por package update. ~100 updates/server →
 * ~100 queries. PostgreSQL handle isso sub-segundo com os índices de
 * DistroAdvisory.source + array_contains nos packages.
 */

import type { PackageUpdate, PackageUpdatesReport } from '@repo/types';
import { prisma } from '@/lib/prisma';
import { matchWindowsServer } from '@/lib/msrc';

interface DistroInfo {
  family: 'ubuntu' | 'rhel' | 'debian' | null;
  release: string | null; // codename (jammy, bookworm) ou elN
}

/**
 * Detecta família + release do `osRelease` retornado pelo agent.
 * Mapas embarcados — quando o Ubuntu/Debian lança release novo, adicionar
 * aqui.
 */
export function detectDistro(osRelease: string | null | undefined): DistroInfo {
  if (!osRelease) return { family: null, release: null };

  const ubuntu = /ubuntu\s+(\d+)\.(\d+)/i.exec(osRelease);
  if (ubuntu) {
    return {
      family: 'ubuntu',
      release: ubuntuCodename(parseInt(ubuntu[1]!, 10), parseInt(ubuntu[2]!, 10)),
    };
  }

  const debian = /debian(?:\s+gnu\/linux)?\s+(\d+)/i.exec(osRelease);
  if (debian) {
    return { family: 'debian', release: debianCodename(parseInt(debian[1]!, 10)) };
  }

  // RHEL family (Rocky / Alma / CentOS / Oracle / RHEL)
  const rhel = /(?:red\s*hat|rhel|almalinux|rocky|centos|oracle).*?(\d+)/i.exec(osRelease);
  if (rhel) {
    return { family: 'rhel', release: `el${rhel[1]}` };
  }

  return { family: null, release: null };
}

function ubuntuCodename(major: number, minor: number): string | null {
  // Codenames LTS + interim. Resolve a versão major.minor.
  const m: Record<string, string> = {
    '14.04': 'trusty',
    '16.04': 'xenial',
    '18.04': 'bionic',
    '20.04': 'focal',
    '22.04': 'jammy',
    '23.04': 'lunar',
    '23.10': 'mantic',
    '24.04': 'noble',
    '24.10': 'oracular',
    '25.04': 'plucky',
    '25.10': 'questing',
    '26.04': 'resolute',
  };
  return m[`${major}.${minor.toString().padStart(2, '0')}`] ?? null;
}

function debianCodename(major: number): string | null {
  const m: Record<number, string> = {
    9: 'stretch',
    10: 'buster',
    11: 'bullseye',
    12: 'bookworm',
    13: 'trixie',
    14: 'forky',
  };
  return m[major] ?? null;
}

/**
 * Comparador de versões pragmático — funciona em dpkg-style e rpm-style
 * em ~95% dos casos de hosting. Não é spec-compliant 100% (dpkg tem
 * casos com tilde, epoch, etc.), mas o pior caso é "trata como igual
 * quando deveria ser diferente" — gera no máximo finding redundante,
 * que o user pode marcar como ignored.
 *
 * Regras:
 *   • Epoch (`N:`) é stripado e comparado primeiro (numeric).
 *   • Resto é split em segmentos alternando dígitos/letras.
 *   • Dígitos comparam numericamente; letras lexicograficamente.
 *   • `~` é menor que tudo (Debian backports usam isso).
 */
export function compareVersions(a: string, b: string): number {
  if (a === b) return 0;
  const [aEpoch, aRest] = splitEpoch(a);
  const [bEpoch, bRest] = splitEpoch(b);
  if (aEpoch !== bEpoch) return aEpoch < bEpoch ? -1 : 1;
  return compareSegments(aRest, bRest);
}

function splitEpoch(v: string): [number, string] {
  const m = /^(\d+):(.*)$/.exec(v);
  if (m) return [parseInt(m[1]!, 10), m[2]!];
  return [0, v];
}

function compareSegments(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    // Skip e cobrança especial de `~` — menor que tudo, inclusive vazio.
    const aChar = a[i];
    const bChar = b[j];
    if (aChar === '~' && bChar !== '~') return -1;
    if (bChar === '~' && aChar !== '~') return 1;

    // Block de dígitos
    if (aChar && /\d/.test(aChar) && bChar && /\d/.test(bChar)) {
      let aEnd = i;
      while (aEnd < a.length && /\d/.test(a[aEnd]!)) aEnd++;
      let bEnd = j;
      while (bEnd < b.length && /\d/.test(b[bEnd]!)) bEnd++;
      const aNum = parseInt(a.slice(i, aEnd), 10);
      const bNum = parseInt(b.slice(j, bEnd), 10);
      if (aNum !== bNum) return aNum < bNum ? -1 : 1;
      i = aEnd;
      j = bEnd;
      continue;
    }
    // Block de não-dígitos (separador ou alfa)
    if (aChar !== bChar) {
      if (!aChar) return -1;
      if (!bChar) return 1;
      return aChar < bChar ? -1 : 1;
    }
    i++;
    j++;
  }
  return 0;
}

/** Severity derivada com KEV override. */
function effectiveSeverity(
  cveSeverity: string | null,
  inKev: boolean,
  advisorySeverity: string | null,
): string {
  if (inKev) return 'critical';
  // Advisory vendor severity tem prioridade quando NVD não classificou.
  if (cveSeverity) return cveSeverity;
  if (advisorySeverity) return advisorySeverity;
  return 'unknown';
}

interface ParsedPackageEntry {
  release: string;
  name: string;
  version: string;
}

/**
 * Resultado do match pra um servidor — pra logging e endpoint manual.
 */
export interface MatchResult {
  serverId: number;
  serverLabel: string;
  distroFamily: string | null;
  distroRelease: string | null;
  scannedAt: Date;
  updatesScanned: number;
  findingsOpened: number;
  findingsUpdated: number;
  findingsResolved: number;
  /** Quando não rodou (sem snapshot, distro não suportada, etc). */
  skipped?: string;
}

/**
 * Roda o matcher pra UM servidor. Idempotente.
 */
export async function matchServer(serverId: number): Promise<MatchResult> {
  const server = await prisma.server.findUnique({
    where: { id: serverId },
    select: { id: true, label: true, workspaceId: true, osFamily: true },
  });
  if (!server) {
    return makeSkipped(serverId, 'unknown', 'server não encontrado');
  }

  // Windows não tem "pacote com versão corrigida": o catálogo é o MSRC e
  // a comparação é pelo build do sistema (ver lib/msrc.ts).
  if (server.osFamily === 'windows') {
    const w = await matchWindowsServer(server);
    return {
      serverId,
      serverLabel: server.label,
      distroFamily: 'windows',
      distroRelease: w.releaseKey,
      scannedAt: new Date(),
      updatesScanned: w.advisoriesScanned,
      findingsOpened: w.opened,
      findingsUpdated: w.updated,
      findingsResolved: w.resolved,
      ...(w.skipped ? { skipped: w.skipped } : {}),
    };
  }

  // Último snapshot com packageUpdates populado.
  const snap = await prisma.snapshot.findFirst({
    where: {
      serverId,
      source: 'agent',
      packageUpdatesJson: { not: null },
    },
    orderBy: { collectedAt: 'desc' },
    select: { osRelease: true, packageUpdatesJson: true, collectedAt: true },
  });
  if (!snap?.packageUpdatesJson) {
    return makeSkipped(serverId, server.label, 'sem packageUpdates ainda');
  }

  const distro = detectDistro(snap.osRelease);
  if (!distro.family || !distro.release) {
    return makeSkipped(
      serverId,
      server.label,
      `distro não suportada: ${snap.osRelease ?? '?'}`,
    );
  }

  let report: PackageUpdatesReport;
  try {
    report = JSON.parse(snap.packageUpdatesJson) as PackageUpdatesReport;
  } catch {
    return makeSkipped(serverId, server.label, 'packageUpdatesJson inválido');
  }

  const updates = report.updates ?? [];
  const result: MatchResult = {
    serverId,
    serverLabel: server.label,
    distroFamily: distro.family,
    distroRelease: distro.release,
    scannedAt: new Date(),
    updatesScanned: updates.length,
    findingsOpened: 0,
    findingsUpdated: 0,
    findingsResolved: 0,
  };

  // Coleta os findings que estavam ativos antes — vamos resolver os
  // que sumiram do scan atual.
  const previouslyOpen = await prisma.securityFinding.findMany({
    where: { serverId, status: 'open' },
    select: { id: true, cveId: true, packageName: true },
  });
  const previousSet = new Set(previouslyOpen.map((f) => `${f.cveId}|${f.packageName}`));
  const seenInThisScan = new Set<string>();

  // Processa updates em pequenos lotes pra não estourar memória — mas
  // tipicamente é < 200 packages.
  for (const update of updates) {
    const matched = await findAdvisoriesFor(distro.family, distro.release, update);
    for (const m of matched) {
      // Expande cada CVE em finding separado.
      for (const cveId of m.advisory.cveIds) {
        const cve = await prisma.cve.findUnique({
          where: { cveId },
          select: { severity: true, cvss3Score: true, inCisaKev: true },
        });
        const sev = effectiveSeverity(
          cve?.severity ?? null,
          cve?.inCisaKev ?? false,
          m.advisory.severity,
        );
        const key = `${cveId}|${update.name}`;
        seenInThisScan.add(key);
        const wasPreviouslyOpen = previousSet.has(key);
        await prisma.securityFinding.upsert({
          where: {
            serverId_cveId_packageName: {
              serverId,
              cveId,
              packageName: update.name,
            },
          },
          create: {
            workspaceId: server.workspaceId,
            serverId,
            cveId,
            severity: sev,
            cvss3Score: cve?.cvss3Score ?? null,
            inCisaKev: cve?.inCisaKev ?? false,
            packageName: update.name,
            installedVersion: update.current ?? '',
            fixedVersion: m.fixedVersion,
            advisorySource: m.advisory.source,
            advisoryId: m.advisory.advisoryId,
            status: 'open',
            lastSeenAt: result.scannedAt,
          },
          update: {
            severity: sev,
            cvss3Score: cve?.cvss3Score ?? null,
            inCisaKev: cve?.inCisaKev ?? false,
            installedVersion: update.current ?? '',
            fixedVersion: m.fixedVersion,
            advisorySource: m.advisory.source,
            advisoryId: m.advisory.advisoryId,
            status: 'open',
            resolvedAt: null,
            lastSeenAt: result.scannedAt,
          },
        });
        if (wasPreviouslyOpen) result.findingsUpdated++;
        else result.findingsOpened++;
      }
    }
  }

  // Resolve findings que sumiram do scan (pacote foi atualizado).
  const toResolve = previouslyOpen.filter(
    (f) => !seenInThisScan.has(`${f.cveId}|${f.packageName}`),
  );
  if (toResolve.length > 0) {
    await prisma.securityFinding.updateMany({
      where: { id: { in: toResolve.map((f) => f.id) } },
      data: { status: 'resolved', resolvedAt: result.scannedAt },
    });
    result.findingsResolved = toResolve.length;
  }

  return result;
}

function makeSkipped(serverId: number, label: string, reason: string): MatchResult {
  return {
    serverId,
    serverLabel: label,
    distroFamily: null,
    distroRelease: null,
    scannedAt: new Date(),
    updatesScanned: 0,
    findingsOpened: 0,
    findingsUpdated: 0,
    findingsResolved: 0,
    skipped: reason,
  };
}

/**
 * Busca advisories que cobrem o `update` pendente. Retorna 0+ matches
 * com a versão fixada extraída do `fixedPackagesJson`.
 *
 * Critério: advisory.source = distro.family AND existe entrada em
 * fixedPackages com release+name iguais E versão fixada ≤ available
 * (assumindo apt/dnf nos manda a versão patcheable).
 */
async function findAdvisoriesFor(
  family: NonNullable<DistroInfo['family']>,
  release: string,
  update: PackageUpdate,
): Promise<
  Array<{
    advisory: {
      source: string;
      advisoryId: string;
      severity: string | null;
      cveIds: string[];
    };
    fixedVersion: string;
  }>
> {
  // Filtra advisories da source + release que mencionam o pacote. Como
  // `fixedPackagesJson` é JSON dentro de uma string, fazemos contains
  // pela substring `"name":"<pkg>"` — barato e seletivo o suficiente.
  // Refinamos no JS depois.
  const candidates = await prisma.distroAdvisory.findMany({
    where: {
      source: family,
      affectedReleases: { has: release },
      fixedPackagesJson: { contains: `"name":"${update.name}"` },
      cveIds: { isEmpty: false },
    },
    select: {
      source: true,
      advisoryId: true,
      severity: true,
      cveIds: true,
      fixedPackagesJson: true,
    },
    take: 50, // safety cap — raríssimo passar de 5 advisories por pacote
  });

  const out: Array<{
    advisory: {
      source: string;
      advisoryId: string;
      severity: string | null;
      cveIds: string[];
    };
    fixedVersion: string;
  }> = [];

  for (const c of candidates) {
    let entries: ParsedPackageEntry[];
    try {
      entries = JSON.parse(c.fixedPackagesJson) as ParsedPackageEntry[];
    } catch {
      continue;
    }
    // Busca a entry exata (release+name).
    const match = entries.find((e) => e.release === release && e.name === update.name);
    if (!match) continue;
    // Regra de vulnerabilidade real:
    //   installed < fixed ≤ available
    //
    // • `fixed ≤ available` — o repo da distro já oferece a versão
    //   corrigida (apt/dnf consegue aplicar).
    // • `installed < fixed` — o servidor AINDA não chegou nessa versão
    //   corrigida (caso contrário a vulnerabilidade já foi patcheada
    //   por uma atualização anterior).
    //
    // Sem o segundo check, advisories antigas — válidas mas já cobertas
    // por updates aplicados — viram findings fantasmas e o número
    // explode (cada pacote acumula histórico de USNs/RHSAs).
    //
    // Edge case: agent reporta `current: null` (visto em dnf/RHEL pra
    // alguns pacotes). Tratamos como "sem info → considera vulnerável"
    // pra não esconder findings reais.
    if (compareVersions(match.version, update.available) > 0) continue;
    if (update.current && compareVersions(update.current, match.version) >= 0) {
      continue;
    }
    out.push({
      advisory: {
        source: c.source,
        advisoryId: c.advisoryId,
        severity: c.severity,
        cveIds: c.cveIds,
      },
      fixedVersion: match.version,
    });
  }
  return out;
}

/**
 * Roda o matcher em TODOS os servers do workspace 1 (founder/DDBR) +
 * qualquer workspace que tenha servidor com snapshot. Usado pelo
 * cveSync ao final do tick — quando catálogo muda, vale revisitar
 * tudo.
 */
export async function matchAllServers(): Promise<{ scanned: number; results: MatchResult[] }> {
  const servers = await prisma.server.findMany({
    select: { id: true },
    where: {
      OR: [
        { snapshots: { some: { packageUpdatesJson: { not: null } } } },
        { osFamily: 'windows' },
      ],
    },
  });
  const results: MatchResult[] = [];
  for (const s of servers) {
    try {
      results.push(await matchServer(s.id));
    } catch (err) {
      console.warn(`[matcher] server ${s.id} falhou:`, err instanceof Error ? err.message : err);
    }
  }
  return { scanned: servers.length, results };
}
