/**
 * Registro das fontes de vulnerabilidade: quem são, se estão ligadas,
 * de quanto em quanto tempo rodam e como foi a última execução.
 *
 * O estado vem do `CveIngestLog` (última linha por fonte), então
 * sobrevive a restart: o backend não refaz tudo a cada boot.
 *
 * Ordem de execução: catálogo (NVD → KEV → cve.now → GHSA) → advisories
 * de distro → MSRC (Windows) → matcher de advisories → OSV. Falha de
 * uma fonte não impede as outras.
 */

import type { VulnSourceKey, VulnSourceStatusDTO } from '@repo/types';
import { syncCisaKev, syncCveNow, syncNvd } from '@/lib/cveFeeds';
import { getCveSettings, type ResolvedCveSettings } from '@/lib/cveSettings';
import { syncDebian, syncRedHat, syncUbuntu } from '@/lib/distroAdvisories';
import { prisma } from '@/lib/prisma';
import { MSRC_SOURCE, syncMsrc } from '@/lib/msrc';
import { matchAllServers } from '@/lib/securityMatcher';
import { DISTRO_SOURCE_KEY, MSRC_SOURCE_KEY, dropSource } from '@/lib/vuln/findingStore';
import { syncGhsa } from '@/lib/vuln/ghsaFeed';
import { invalidateOsvChecks, sweepOsv } from '@/lib/vuln/osvRunner';
import { OSV_SOURCE_KEY } from '@/lib/vuln/osvSource';
import { effectiveIntervalMin, isDue, type LastRun } from '@/lib/vuln/schedule';

interface SourceDef {
  key: VulnSourceKey;
  /** Valores de `CveIngestLog.source` que pertencem a esta fonte. */
  logSources: string[];
  enabled: (s: ResolvedCveSettings) => boolean;
  run: (force: boolean) => Promise<void>;
  /** Muda o catálogo que o matcher de advisories usa. */
  feedsMatcher: boolean;
  /**
   * Há algo pra esta fonte fazer agora? Ausente = sempre. Fonte que não
   * se aplica não roda nem com `force` e não registra execução.
   */
  applicable?: () => Promise<boolean>;
}

/** O catálogo MSRC só serve a servidor Windows (cada mês pesa ~20 MB). */
async function hasWindowsServer(): Promise<boolean> {
  const row = await prisma.server.findFirst({
    where: { osFamily: 'windows' },
    select: { id: true },
  });
  return row !== null;
}

async function runDistroAdvisories(): Promise<void> {
  const errors: string[] = [];
  for (const [name, fn] of [
    ['ubuntu', () => syncUbuntu()],
    ['rhel', () => syncRedHat()],
    ['debian', () => syncDebian()],
  ] as const) {
    try {
      await fn();
    } catch (err) {
      errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (errors.length > 0) throw new Error(errors.join(' | '));
}

const SOURCES: SourceDef[] = [
  { key: 'nvd', logSources: ['nvd'], enabled: (s) => s.nvdEnabled, run: () => syncNvd(), feedsMatcher: true },
  { key: 'cisa-kev', logSources: ['cisa-kev'], enabled: (s) => s.kevEnabled, run: () => syncCisaKev(), feedsMatcher: true },
  { key: 'cve-now', logSources: ['cve-now'], enabled: (s) => s.cveNowEnabled, run: () => syncCveNow(), feedsMatcher: true },
  { key: 'ghsa', logSources: ['ghsa'], enabled: (s) => s.ghsaEnabled, run: () => syncGhsa(), feedsMatcher: false },
  {
    key: 'distro',
    logSources: ['ubuntu', 'rhel', 'debian'],
    enabled: (s) => s.distroEnabled,
    run: runDistroAdvisories,
    feedsMatcher: true,
  },
  {
    key: 'msrc',
    logSources: [MSRC_SOURCE],
    enabled: (s) => s.msrcEnabled,
    run: () => syncMsrc(),
    feedsMatcher: true,
    applicable: hasWindowsServer,
  },
  {
    key: 'osv',
    logSources: [OSV_SOURCE_KEY],
    enabled: (s) => s.osvEnabled,
    run: async (force) => {
      await sweepOsv({ force });
    },
    feedsMatcher: false,
  },
];

async function latestLogs(logSources: string[]) {
  return Promise.all(
    logSources.map((source) =>
      prisma.cveIngestLog.findFirst({ where: { source }, orderBy: { startedAt: 'desc' } }),
    ),
  );
}

async function lastRunOf(def: SourceDef): Promise<LastRun | null> {
  const logs = (await latestLogs(def.logSources)).filter((l) => l !== null);
  if (logs.length === 0) return null;
  const startedAt = new Date(Math.max(...logs.map((l) => l.startedAt.getTime())));
  // Execução ainda sem `finishedAt` (em andamento ou interrompida) não conta como ok.
  return { startedAt, ok: logs.every((l) => l.ok) };
}

export async function getSourceStatuses(): Promise<VulnSourceStatusDTO[]> {
  const settings = await getCveSettings();
  const out: VulnSourceStatusDTO[] = [];
  for (const def of SOURCES) {
    const logs = (await latestLogs(def.logSources)).filter((l) => l !== null);
    const lastRunAt = logs.length ? Math.max(...logs.map((l) => l.startedAt.getTime())) : null;
    const lastOk = await prisma.cveIngestLog.findFirst({
      where: { source: { in: def.logSources }, ok: true },
      orderBy: { startedAt: 'desc' },
      select: { finishedAt: true, startedAt: true },
    });
    const errors = logs
      .filter((l) => !l.ok && l.finishedAt !== null && l.error)
      .map((l) => (def.logSources.length > 1 ? `${l.source}: ${l.error}` : l.error!));
    out.push({
      key: def.key,
      enabled: def.enabled(settings),
      intervalMin: effectiveIntervalMin(def.key, settings.syncIntervalMin),
      lastRunAt: lastRunAt ? new Date(lastRunAt).toISOString() : null,
      lastOkAt: lastOk ? (lastOk.finishedAt ?? lastOk.startedAt).toISOString() : null,
      lastError: errors.length > 0 ? errors.join(' | ').slice(0, 500) : null,
    });
  }
  return out;
}

let running = false;

export function isSourceRunActive(): boolean {
  return running;
}

/**
 * Roda as fontes ligadas que estão na hora (ou todas as ligadas, com
 * `force`). Devolve as chaves que rodaram; null se já havia uma
 * execução em andamento.
 */
export async function runSources(opts: { force?: boolean } = {}): Promise<VulnSourceKey[] | null> {
  if (running) return null;
  running = true;
  const ran: VulnSourceKey[] = [];
  try {
    const settings = await getCveSettings();
    let catalogChanged = false;
    let osv: SourceDef | null = null;
    for (const def of SOURCES) {
      if (!def.enabled(settings)) continue;
      if (def.key === 'osv') {
        // Sempre por último e a cada ciclo: a varredura já escolhe só
        // os servidores com checagem vencida.
        osv = def;
        continue;
      }
      if (!opts.force && !isDue(def.key, await lastRunOf(def), settings.syncIntervalMin)) continue;
      if (def.applicable && !(await def.applicable())) continue;
      ran.push(def.key);
      try {
        await def.run(!!opts.force);
      } catch (err) {
        console.warn(`[vuln] fonte ${def.key} falhou:`, err instanceof Error ? err.message : err);
      }
      if (def.feedsMatcher) catalogChanged = true;
    }

    // Catálogo mudou → revisita os achados de advisories em todos os
    // servidores (Linux pela fonte "distro", Windows pela "msrc").
    if (catalogChanged && (settings.distroEnabled || settings.msrcEnabled)) {
      try {
        const r = await matchAllServers();
        console.log(`[vuln] matcher de advisories rodou em ${r.scanned} servidores`);
      } catch (err) {
        console.warn('[vuln] matcher falhou:', err instanceof Error ? err.message : err);
      }
    }

    if (osv) {
      try {
        await osv.run(!!opts.force);
        ran.push('osv');
      } catch (err) {
        console.warn('[vuln] OSV falhou:', err instanceof Error ? err.message : err);
      }
    }
    return ran;
  } finally {
    running = false;
  }
}

/**
 * Efeitos de mudar as settings: fonte de achados desligada deixa de
 * sustentar os achados dela; mudar a regra do OSV força nova checagem.
 */
export async function onCveSettingsChanged(
  before: ResolvedCveSettings,
  after: ResolvedCveSettings,
): Promise<void> {
  if (before.osvEnabled && !after.osvEnabled) {
    await dropSource(OSV_SOURCE_KEY);
    await invalidateOsvChecks();
  }
  if (before.distroEnabled && !after.distroEnabled) {
    await dropSource(DISTRO_SOURCE_KEY);
  }
  if (before.msrcEnabled && !after.msrcEnabled) {
    await dropSource(MSRC_SOURCE_KEY);
  }
  if (
    (!before.distroEnabled && after.distroEnabled) ||
    (!before.msrcEnabled && after.msrcEnabled)
  ) {
    await matchAllServers();
  }
  if (before.osvIncludeUnfixed !== after.osvIncludeUnfixed) {
    await invalidateOsvChecks();
  }
}
