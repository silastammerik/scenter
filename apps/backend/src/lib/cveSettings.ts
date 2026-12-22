/**
 * Settings singleton dos feeds de CVE — controlados pelo admin via
 * /admin/cve. Mesma estratégia do `smtp.ts`: chaves e tokens ficam no
 * banco e nunca são devolvidos pela API (só `hasApiKey`,
 * `hasGithubToken`, `hasCveNowApiKey` no DTO).
 *
 * Cache em memória (10s) pra não bater no Postgres a cada NVD request
 * durante backfill. Mudar settings invalida o cache na hora do upsert.
 */

import type { CveSettingsDTO } from '@repo/types';
import { prisma } from '@/lib/prisma';

const CACHE_TTL_MS = 10_000;
let cache: { value: ResolvedCveSettings; at: number } | null = null;

export interface ResolvedCveSettings {
  nvdApiKey: string | null;
  githubToken: string | null;
  cveNowApiKey: string | null;
  nvdEnabled: boolean;
  kevEnabled: boolean;
  cveNowEnabled: boolean;
  osvEnabled: boolean;
  ghsaEnabled: boolean;
  distroEnabled: boolean;
  msrcEnabled: boolean;
  osvIncludeUnfixed: boolean;
  syncEnabled: boolean;
  syncIntervalMin: number;
  initialBackfillDays: number;
  lastSyncAt: Date | null;
  updatedAt: Date | null;
  updatedBy: string | null;
}

const DEFAULTS = {
  nvdEnabled: true,
  kevEnabled: true,
  cveNowEnabled: true,
  osvEnabled: true,
  ghsaEnabled: true,
  distroEnabled: true,
  msrcEnabled: true,
  osvIncludeUnfixed: false,
  syncEnabled: true,
  syncIntervalMin: 60,
  initialBackfillDays: 365,
} satisfies Partial<ResolvedCveSettings>;

export async function getCveSettings(): Promise<ResolvedCveSettings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const row = await prisma.cveSettings.findUnique({ where: { id: 1 } });
  const value: ResolvedCveSettings = row
    ? {
        nvdApiKey: row.nvdApiKey,
        githubToken: row.githubToken,
        cveNowApiKey: row.cveNowApiKey,
        nvdEnabled: row.nvdEnabled,
        kevEnabled: row.kevEnabled,
        cveNowEnabled: row.cveNowEnabled,
        osvEnabled: row.osvEnabled,
        ghsaEnabled: row.ghsaEnabled,
        distroEnabled: row.distroEnabled,
        msrcEnabled: row.msrcEnabled,
        osvIncludeUnfixed: row.osvIncludeUnfixed,
        syncEnabled: row.syncEnabled,
        syncIntervalMin: row.syncIntervalMin,
        initialBackfillDays: row.initialBackfillDays,
        lastSyncAt: row.lastSyncAt,
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
      }
    : {
        nvdApiKey: null,
        githubToken: null,
        cveNowApiKey: null,
        ...DEFAULTS,
        lastSyncAt: null,
        updatedAt: null,
        updatedBy: null,
      };
  cache = { value, at: Date.now() };
  return value;
}

export function invalidateCveSettingsCache(): void {
  cache = null;
}

/** Chave do cve.now: a do admin tem prioridade; a env antiga continua valendo. */
export function resolveCveNowApiKey(s: Pick<ResolvedCveSettings, 'cveNowApiKey'>): string | null {
  return s.cveNowApiKey || process.env.CVE_NOW_API_KEY || null;
}

export function toCveSettingsDTO(s: ResolvedCveSettings): CveSettingsDTO {
  return {
    hasApiKey: !!s.nvdApiKey,
    hasGithubToken: !!s.githubToken,
    hasCveNowApiKey: !!resolveCveNowApiKey(s),
    nvdEnabled: s.nvdEnabled,
    kevEnabled: s.kevEnabled,
    cveNowEnabled: s.cveNowEnabled,
    osvEnabled: s.osvEnabled,
    ghsaEnabled: s.ghsaEnabled,
    distroEnabled: s.distroEnabled,
    msrcEnabled: s.msrcEnabled,
    osvIncludeUnfixed: s.osvIncludeUnfixed,
    syncEnabled: s.syncEnabled,
    syncIntervalMin: s.syncIntervalMin,
    initialBackfillDays: s.initialBackfillDays,
    lastSyncAt: s.lastSyncAt ? s.lastSyncAt.toISOString() : null,
    updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
    updatedBy: s.updatedBy,
  };
}

export interface CveSettingsPatch {
  /** null = limpar; undefined = não tocar (vale pros três segredos). */
  nvdApiKey?: string | null;
  githubToken?: string | null;
  cveNowApiKey?: string | null;
  nvdEnabled?: boolean;
  kevEnabled?: boolean;
  cveNowEnabled?: boolean;
  osvEnabled?: boolean;
  ghsaEnabled?: boolean;
  distroEnabled?: boolean;
  msrcEnabled?: boolean;
  osvIncludeUnfixed?: boolean;
  syncEnabled?: boolean;
  syncIntervalMin?: number;
  initialBackfillDays?: number;
}

export async function upsertCveSettings(patch: CveSettingsPatch, updatedBy: string): Promise<void> {
  // Só as chaves que vieram definidas: undefined = não tocar.
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  ) as CveSettingsPatch;
  await prisma.cveSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...defined, updatedBy },
    update: { ...defined, updatedBy },
  });
  invalidateCveSettingsCache();
}

export async function recordLastSync(at: Date): Promise<void> {
  await prisma.cveSettings.upsert({
    where: { id: 1 },
    create: { id: 1, lastSyncAt: at },
    update: { lastSyncAt: at },
  });
  invalidateCveSettingsCache();
}
