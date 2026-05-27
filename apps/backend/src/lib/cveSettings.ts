/**
 * Settings singleton dos feeds de CVE — controlados pelo admin via
 * /admin/cve. Mesma estratégia do `smtp.ts`: API key fica no banco,
 * nunca devolvida pela API (só `hasApiKey: bool` no DTO).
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
  syncEnabled: boolean;
  syncIntervalMin: number;
  initialBackfillDays: number;
  lastSyncAt: Date | null;
  updatedAt: Date | null;
  updatedBy: string | null;
}

const DEFAULTS: Omit<ResolvedCveSettings, 'updatedAt' | 'updatedBy' | 'lastSyncAt' | 'nvdApiKey'> = {
  syncEnabled: true,
  syncIntervalMin: 60,
  initialBackfillDays: 365,
};

export async function getCveSettings(): Promise<ResolvedCveSettings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const row = await prisma.cveSettings.findUnique({ where: { id: 1 } });
  const value: ResolvedCveSettings = row
    ? {
        nvdApiKey: row.nvdApiKey,
        syncEnabled: row.syncEnabled,
        syncIntervalMin: row.syncIntervalMin,
        initialBackfillDays: row.initialBackfillDays,
        lastSyncAt: row.lastSyncAt,
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
      }
    : {
        nvdApiKey: null,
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

export function toCveSettingsDTO(s: ResolvedCveSettings): CveSettingsDTO {
  return {
    hasApiKey: !!s.nvdApiKey,
    syncEnabled: s.syncEnabled,
    syncIntervalMin: s.syncIntervalMin,
    initialBackfillDays: s.initialBackfillDays,
    lastSyncAt: s.lastSyncAt ? s.lastSyncAt.toISOString() : null,
    updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
    updatedBy: s.updatedBy,
  };
}

export async function upsertCveSettings(
  patch: {
    nvdApiKey?: string | null;
    syncEnabled?: boolean;
    syncIntervalMin?: number;
    initialBackfillDays?: number;
  },
  updatedBy: string,
): Promise<void> {
  await prisma.cveSettings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      nvdApiKey: patch.nvdApiKey ?? null,
      syncEnabled: patch.syncEnabled ?? DEFAULTS.syncEnabled,
      syncIntervalMin: patch.syncIntervalMin ?? DEFAULTS.syncIntervalMin,
      initialBackfillDays: patch.initialBackfillDays ?? DEFAULTS.initialBackfillDays,
      updatedBy,
    },
    update: {
      // null no patch = limpar; undefined = não tocar.
      ...(patch.nvdApiKey !== undefined ? { nvdApiKey: patch.nvdApiKey } : {}),
      ...(patch.syncEnabled !== undefined ? { syncEnabled: patch.syncEnabled } : {}),
      ...(patch.syncIntervalMin !== undefined ? { syncIntervalMin: patch.syncIntervalMin } : {}),
      ...(patch.initialBackfillDays !== undefined
        ? { initialBackfillDays: patch.initialBackfillDays }
        : {}),
      updatedBy,
    },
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
