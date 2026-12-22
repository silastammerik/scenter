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
 *   4. Entrega os achados pro `findingStore.applyHits` como fonte
 *      "distro": upsert por `(serverId, cveId, packageName)`, juntando
 *      com as outras fontes (OSV).
 *   5. Achado que não aparece mais no scan perde a fonte "distro" e só
 *      vira `resolved` quando nenhuma outra fonte o confirma.
 *
 * Servidor Windows segue outro caminho: o build do sistema é comparado
 * com o catálogo MSRC (`lib/msrc.ts`) e os achados entram como fonte
 * "msrc".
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
import { getCveSettings } from '@/lib/cveSettings';
import { matchWindowsServer } from '@/lib/msrc';
import { applyHits, DISTRO_SOURCE_KEY } from '@/lib/vuln/findingStore';
import type { VulnHit } from '@/lib/vuln/types';
import { compareVersions, detectDistro, type DistroInfo } from '@/lib/vuln/versions';

export { compareVersions, detectDistro } from '@/lib/vuln/versions';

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
  const settings = await getCveSettings();

  // Windows não tem "pacote com versão corrigida": o catálogo é o MSRC e
  // a comparação é pelo build do sistema (ver lib/msrc.ts).
  if (server.osFamily === 'windows') {
    if (!settings.msrcEnabled) {
      return makeSkipped(serverId, server.label, 'MSRC desligado');
    }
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

  if (!settings.distroEnabled) {
    return makeSkipped(serverId, server.label, 'advisories de distro desligados');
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

  // Junta os achados do scan e entrega pro `applyHits`, que reconcilia
  // só a parte desta fonte ("distro"): um achado que o OSV também
  // confirma continua aberto mesmo quando o advisory some daqui.
  const hits: VulnHit[] = [];
  for (const update of updates) {
    const matched = await findAdvisoriesFor(distro.family, distro.release, update);
    for (const m of matched) {
      // Expande cada CVE em finding separado.
      for (const cveId of m.advisory.cveIds) {
        hits.push({
          cveId,
          packageName: update.name,
          installedVersion: update.current ?? '',
          fixedVersion: m.fixedVersion,
          severity: m.advisory.severity,
          cvss3Score: null,
          advisorySource: m.advisory.source,
          advisoryId: m.advisory.advisoryId,
        });
      }
    }
  }

  const applied = await applyHits(serverId, DISTRO_SOURCE_KEY, hits, result.scannedAt);
  result.findingsOpened = applied.opened;
  result.findingsUpdated = applied.updated;
  result.findingsResolved = applied.resolved;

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
