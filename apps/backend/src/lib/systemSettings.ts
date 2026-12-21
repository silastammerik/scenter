/**
 * Acesso ao singleton SystemSettings. Defaults sensatos quando a linha
 * ainda não foi criada (1ª execução do backend).
 */
import { prisma } from '@/lib/prisma';
import type { SystemSettingsDTO } from '@repo/types';

const DEFAULTS = {
  activityRetentionDays: 90,
  activityRetentionMaxRows: 5000,
  brandAccent: '#f97316',
  brandFont: 'Lilita One',
  brandThemeDefault: 'dark' as 'dark' | 'light',
  defaultPingCronExpr: '* * * * *',
  roadmapAiDescribe: false,
};

export async function getSystemSettings(): Promise<{
  activityRetentionDays: number;
  activityRetentionMaxRows: number;
  brandAccent: string;
  brandFont: string;
  brandThemeDefault: 'dark' | 'light';
  defaultPingCronExpr: string;
  roadmapAiDescribe: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}> {
  const row = await prisma.systemSettings.findUnique({ where: { id: 1 } });
  if (!row) {
    return { ...DEFAULTS, updatedAt: null, updatedBy: null };
  }
  return {
    activityRetentionDays: row.activityRetentionDays,
    activityRetentionMaxRows: row.activityRetentionMaxRows,
    brandAccent: row.brandAccent,
    brandFont: row.brandFont,
    brandThemeDefault: row.brandThemeDefault as 'dark' | 'light',
    defaultPingCronExpr: row.defaultPingCronExpr,
    roadmapAiDescribe: row.roadmapAiDescribe,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

export function toSystemSettingsDTO(s: Awaited<ReturnType<typeof getSystemSettings>>): SystemSettingsDTO {
  return {
    activityRetentionDays: s.activityRetentionDays,
    activityRetentionMaxRows: s.activityRetentionMaxRows,
    brandAccent: s.brandAccent,
    brandFont: s.brandFont,
    brandThemeDefault: s.brandThemeDefault,
    defaultPingCronExpr: s.defaultPingCronExpr,
    roadmapAiDescribe: s.roadmapAiDescribe,
    updatedAt: s.updatedAt ? s.updatedAt.toISOString() : new Date(0).toISOString(),
    updatedBy: s.updatedBy,
  };
}

export async function upsertSystemSettings(
  patch: {
    activityRetentionDays?: number;
    activityRetentionMaxRows?: number;
    brandAccent?: string;
    brandFont?: string;
    brandThemeDefault?: 'dark' | 'light';
    defaultPingCronExpr?: string;
    roadmapAiDescribe?: boolean;
  },
  updatedBy: string,
): Promise<void> {
  const days = clamp(patch.activityRetentionDays, 1, 3650);
  const rows = clamp(patch.activityRetentionMaxRows, 100, 1_000_000);
  const accent = isHexColor(patch.brandAccent) ? patch.brandAccent : undefined;
  const font = patch.brandFont?.trim() || undefined;
  const themeDef =
    patch.brandThemeDefault === 'dark' || patch.brandThemeDefault === 'light'
      ? patch.brandThemeDefault
      : undefined;
  const pingCron = patch.defaultPingCronExpr?.trim() || undefined;
  const aiDescribe = typeof patch.roadmapAiDescribe === 'boolean' ? patch.roadmapAiDescribe : undefined;
  await prisma.systemSettings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      activityRetentionDays: days ?? DEFAULTS.activityRetentionDays,
      activityRetentionMaxRows: rows ?? DEFAULTS.activityRetentionMaxRows,
      brandAccent: accent ?? DEFAULTS.brandAccent,
      brandFont: font ?? DEFAULTS.brandFont,
      brandThemeDefault: themeDef ?? DEFAULTS.brandThemeDefault,
      defaultPingCronExpr: pingCron ?? DEFAULTS.defaultPingCronExpr,
      roadmapAiDescribe: aiDescribe ?? DEFAULTS.roadmapAiDescribe,
      updatedBy,
    },
    update: {
      ...(days != null ? { activityRetentionDays: days } : {}),
      ...(rows != null ? { activityRetentionMaxRows: rows } : {}),
      ...(accent != null ? { brandAccent: accent } : {}),
      ...(font != null ? { brandFont: font } : {}),
      ...(themeDef != null ? { brandThemeDefault: themeDef } : {}),
      ...(pingCron != null ? { defaultPingCronExpr: pingCron } : {}),
      ...(aiDescribe != null ? { roadmapAiDescribe: aiDescribe } : {}),
      updatedBy,
    },
  });
}

function clamp(v: number | undefined, min: number, max: number): number | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

function isHexColor(v: string | undefined): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}
