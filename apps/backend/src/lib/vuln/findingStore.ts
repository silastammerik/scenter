/**
 * Grava os achados de UMA fonte num servidor, juntando com as outras.
 *
 * Regra de de-duplicação: mesmo servidor + mesmo CVE + mesmo pacote =
 * um `SecurityFinding` só, com `sources` listando quem confirma
 * ("distro" = advisories USN/DSA/RHSA, "osv" = OSV.dev, "msrc" =
 * catálogo da Microsoft, só em servidor Windows).
 *
 *   • Fonte confirma → entra em `sources` (abre ou reabre o achado).
 *   • Fonte deixa de confirmar → sai de `sources`. O achado só vira
 *     `resolved` quando nenhuma fonte sobra.
 *   • `ignored` é decisão do usuário: nunca é reaberto nem resolvido aqui.
 *
 * `planReconcile` é puro (testável sem banco); `applyHits` executa.
 */

import { prisma } from '@/lib/prisma';
import type { VulnHit } from '@/lib/vuln/types';
import { compareVersions } from '@/lib/vuln/versions';

export const DISTRO_SOURCE_KEY = 'distro';
export const MSRC_SOURCE_KEY = 'msrc';

/**
 * Fonte de uma linha aberta de antes da coluna `sources` existir. Só
 * havia dois matchers: o de advisories de distro e o do MSRC (Windows),
 * e o do MSRC sempre gravou `advisorySource = "msrc"`.
 */
function legacySource(advisorySource: string | null | undefined): string {
  return advisorySource === MSRC_SOURCE_KEY ? MSRC_SOURCE_KEY : DISTRO_SOURCE_KEY;
}

export interface ExistingFinding {
  id: number;
  cveId: string;
  packageName: string;
  status: string;
  sources: string[];
  installedVersion: string;
  fixedVersion: string | null;
  advisorySource: string | null;
  advisoryId: string | null;
}

/**
 * Fontes que sustentam o achado agora. Linhas abertas de antes desta
 * coluna existir vieram do matcher de advisories ("distro") ou, em
 * servidor Windows, do matcher do MSRC ("msrc").
 */
export function effectiveSources(
  f: Pick<ExistingFinding, 'status' | 'sources'> & { advisorySource?: string | null },
): string[] {
  if (f.status === 'resolved') return [];
  if (f.sources.length > 0) return f.sources;
  return f.status === 'open' ? [legacySource(f.advisorySource)] : [];
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** Um achado por (CVE, pacote); em empate fica a maior versão corrigida. */
export function dedupeHits(hits: VulnHit[]): VulnHit[] {
  const best = new Map<string, VulnHit>();
  for (const h of hits) {
    const key = `${h.cveId}|${h.packageName}`;
    const prev = best.get(key);
    if (!prev) {
      best.set(key, h);
      continue;
    }
    if (prev.fixedVersion === null && h.fixedVersion !== null) best.set(key, h);
    else if (
      prev.fixedVersion !== null &&
      h.fixedVersion !== null &&
      compareVersions(h.fixedVersion, prev.fixedVersion) > 0
    ) {
      best.set(key, h);
    }
  }
  return [...best.values()];
}

export interface FindingPatch {
  id: number;
  sources: string[];
  /** Presente quando o status muda. */
  status?: 'open' | 'resolved';
  /** Presente quando esta fonte passa a ditar versão/advisory do achado. */
  details?: VulnHit;
  /** Hit desta fonte (pra recalcular severidade), quando houver. */
  hit?: VulnHit;
}

export interface ReconcilePlan {
  create: VulnHit[];
  update: FindingPatch[];
  /** Achados confirmados sem nenhuma mudança além do `lastSeenAt`. */
  touch: number[];
  opened: number;
  updated: number;
  resolved: number;
}

export function planReconcile(
  existing: ExistingFinding[],
  rawHits: VulnHit[],
  source: string,
): ReconcilePlan {
  const hits = dedupeHits(rawHits);
  const byKey = new Map(existing.map((f) => [`${f.cveId}|${f.packageName}`, f]));
  const seen = new Set<string>();
  const plan: ReconcilePlan = { create: [], update: [], touch: [], opened: 0, updated: 0, resolved: 0 };

  for (const hit of hits) {
    const key = `${hit.cveId}|${hit.packageName}`;
    seen.add(key);
    const cur = byKey.get(key);
    if (!cur) {
      plan.create.push(hit);
      plan.opened++;
      continue;
    }
    const before = effectiveSources(cur);
    const sources = before.includes(source) ? before : [...before, source].sort();
    // Advisory de distro é o dado mais preciso (versão que o repositório
    // oferece), então ele manda. O OSV só preenche quando está sozinho.
    // O MSRC é a única fonte dos achados de Windows e manda nos dele.
    const owns =
      source === DISTRO_SOURCE_KEY ||
      source === MSRC_SOURCE_KEY ||
      !sources.includes(DISTRO_SOURCE_KEY) ||
      cur.advisorySource === null;
    const detailsChanged =
      owns &&
      (cur.installedVersion !== hit.installedVersion ||
        cur.fixedVersion !== hit.fixedVersion ||
        cur.advisorySource !== hit.advisorySource ||
        cur.advisoryId !== hit.advisoryId);
    const reopen = cur.status === 'resolved';
    const sourcesChanged = !sameSet(cur.sources, sources);

    if (!reopen && !sourcesChanged && !detailsChanged) {
      plan.touch.push(cur.id);
      plan.updated++;
      continue;
    }
    plan.update.push({
      id: cur.id,
      sources,
      hit,
      ...(reopen ? { status: 'open' as const } : {}),
      ...(detailsChanged || reopen ? { details: hit } : {}),
    });
    if (reopen) plan.opened++;
    else plan.updated++;
  }

  // O que esta fonte sustentava e não confirmou mais.
  for (const cur of existing) {
    if (seen.has(`${cur.cveId}|${cur.packageName}`)) continue;
    const before = effectiveSources(cur);
    if (!before.includes(source)) continue;
    const sources = before.filter((s) => s !== source);
    if (sources.length === 0 && cur.status === 'open') {
      plan.update.push({ id: cur.id, sources: [], status: 'resolved' });
      plan.resolved++;
    } else {
      plan.update.push({ id: cur.id, sources });
    }
  }
  return plan;
}

export interface ApplyResult {
  opened: number;
  updated: number;
  resolved: number;
}

function effectiveSeverity(
  cve: { severity: string | null; inCisaKev: boolean } | undefined,
  hit: VulnHit,
): string {
  if (cve?.inCisaKev) return 'critical';
  // O catálogo (NVD) tem prioridade; a severidade da fonte cobre o que
  // o NVD ainda não classificou.
  return cve?.severity ?? hit.severity ?? 'unknown';
}

const EXISTING_SELECT = {
  id: true,
  cveId: true,
  packageName: true,
  status: true,
  sources: true,
  installedVersion: true,
  fixedVersion: true,
  advisorySource: true,
  advisoryId: true,
} as const;

/**
 * Reconcilia os achados de `source` no servidor. Passe a lista COMPLETA
 * do que a fonte confirma agora: o que ela sustentava e não veio é
 * retirado dela.
 */
export async function applyHits(
  serverId: number,
  source: string,
  hits: VulnHit[],
  at: Date = new Date(),
): Promise<ApplyResult> {
  const server = await prisma.server.findUnique({
    where: { id: serverId },
    select: { workspaceId: true },
  });
  if (!server) return { opened: 0, updated: 0, resolved: 0 };

  const existing = await prisma.securityFinding.findMany({
    where: { serverId },
    select: EXISTING_SELECT,
  });
  const plan = planReconcile(existing, hits, source);

  const cveIds = [
    ...new Set([...plan.create, ...plan.update.flatMap((u) => (u.hit ? [u.hit] : []))].map((h) => h.cveId)),
  ];
  const cves = new Map<string, { severity: string | null; cvss3Score: number | null; inCisaKev: boolean }>();
  for (let i = 0; i < cveIds.length; i += 5000) {
    const rows = await prisma.cve.findMany({
      where: { cveId: { in: cveIds.slice(i, i + 5000) } },
      select: { cveId: true, severity: true, cvss3Score: true, inCisaKev: true },
    });
    for (const r of rows) cves.set(r.cveId, r);
  }

  for (let i = 0; i < plan.create.length; i += 500) {
    await prisma.securityFinding.createMany({
      data: plan.create.slice(i, i + 500).map((h) => {
        const cve = cves.get(h.cveId);
        return {
          workspaceId: server.workspaceId,
          serverId,
          cveId: h.cveId,
          severity: effectiveSeverity(cve, h),
          cvss3Score: cve?.cvss3Score ?? h.cvss3Score ?? null,
          inCisaKev: cve?.inCisaKev ?? false,
          packageName: h.packageName,
          installedVersion: h.installedVersion,
          fixedVersion: h.fixedVersion,
          advisorySource: h.advisorySource,
          advisoryId: h.advisoryId,
          sources: [source],
          status: 'open',
          lastSeenAt: at,
        };
      }),
      skipDuplicates: true,
    });
  }

  for (const u of plan.update) {
    const cve = u.hit ? cves.get(u.hit.cveId) : undefined;
    await prisma.securityFinding.update({
      where: { id: u.id },
      data: {
        sources: u.sources,
        ...(u.hit
          ? {
              lastSeenAt: at,
              inCisaKev: cve?.inCisaKev ?? false,
              ...(cve?.severity || cve?.inCisaKev || u.details
                ? { severity: effectiveSeverity(cve, u.hit) }
                : {}),
              ...(cve?.cvss3Score != null || u.details
                ? { cvss3Score: cve?.cvss3Score ?? u.hit.cvss3Score ?? null }
                : {}),
            }
          : {}),
        ...(u.details
          ? {
              installedVersion: u.details.installedVersion,
              fixedVersion: u.details.fixedVersion,
              advisorySource: u.details.advisorySource,
              advisoryId: u.details.advisoryId,
            }
          : {}),
        ...(u.status === 'open' ? { status: 'open', resolvedAt: null } : {}),
        ...(u.status === 'resolved' ? { status: 'resolved', resolvedAt: at } : {}),
      },
    });
  }

  for (let i = 0; i < plan.touch.length; i += 5000) {
    await prisma.securityFinding.updateMany({
      where: { id: { in: plan.touch.slice(i, i + 5000) } },
      data: { lastSeenAt: at },
    });
  }

  return { opened: plan.opened, updated: plan.updated, resolved: plan.resolved };
}

/**
 * Tira uma fonte de todos os achados (fonte desligada no admin, ou
 * servidor que deixou de ser coberto por ela). `serverId` omitido =
 * todos os servidores.
 */
export async function dropSource(source: string, serverId?: number): Promise<number> {
  const rows = await prisma.securityFinding.findMany({
    where: {
      ...(serverId !== undefined ? { serverId } : {}),
      status: { not: 'resolved' },
      // Linhas antigas (sources vazio) contam como "distro" — ou como
      // "msrc" quando foi o matcher do Windows que gravou.
      ...(source === DISTRO_SOURCE_KEY
        ? {
            OR: [
              { sources: { has: source } },
              {
                sources: { isEmpty: true },
                status: 'open',
                OR: [{ advisorySource: null }, { advisorySource: { not: MSRC_SOURCE_KEY } }],
              },
            ],
          }
        : source === MSRC_SOURCE_KEY
          ? {
              OR: [
                { sources: { has: source } },
                { sources: { isEmpty: true }, status: 'open', advisorySource: MSRC_SOURCE_KEY },
              ],
            }
          : { sources: { has: source } }),
    },
    select: { id: true, serverId: true },
  });
  const byServer = new Map<number, number>();
  for (const r of rows) byServer.set(r.serverId, (byServer.get(r.serverId) ?? 0) + 1);
  let resolved = 0;
  for (const id of byServer.keys()) {
    resolved += (await applyHits(id, source, [])).resolved;
  }
  return resolved;
}
