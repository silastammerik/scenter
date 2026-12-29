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
  deployInviteEnabled: false,
  deployInviteScheduleDays: '[1,3,7]',
  deployInviteRepeatDays: 30,
  deployInviteMaxCount: 6,
};

export async function getSystemSettings(): Promise<{
  activityRetentionDays: number;
  activityRetentionMaxRows: number;
  brandAccent: string;
  brandFont: string;
  brandThemeDefault: 'dark' | 'light';
  defaultPingCronExpr: string;
  roadmapAiDescribe: boolean;
  deployInviteEnabled: boolean;
  deployInviteScheduleDays: string;
  deployInviteRepeatDays: number;
  deployInviteMaxCount: number;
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
    deployInviteEnabled: row.deployInviteEnabled,
    deployInviteScheduleDays: row.deployInviteScheduleDays,
    deployInviteRepeatDays: row.deployInviteRepeatDays,
    deployInviteMaxCount: row.deployInviteMaxCount,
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
    deployInviteEnabled: s.deployInviteEnabled,
    deployInviteScheduleDays: s.deployInviteScheduleDays,
    deployInviteRepeatDays: s.deployInviteRepeatDays,
    deployInviteMaxCount: s.deployInviteMaxCount,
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
    deployInviteEnabled?: boolean;
    deployInviteScheduleDays?: string;
    deployInviteRepeatDays?: number;
    deployInviteMaxCount?: number;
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
  const inviteEnabled =
    typeof patch.deployInviteEnabled === 'boolean' ? patch.deployInviteEnabled : undefined;
  const inviteSchedule = sanitizeScheduleDays(patch.deployInviteScheduleDays);
  const inviteRepeat = clamp(patch.deployInviteRepeatDays, 0, 3650);
  const inviteMax = clamp(patch.deployInviteMaxCount, 0, 100);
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
      deployInviteEnabled: inviteEnabled ?? DEFAULTS.deployInviteEnabled,
      deployInviteScheduleDays: inviteSchedule ?? DEFAULTS.deployInviteScheduleDays,
      deployInviteRepeatDays: inviteRepeat ?? DEFAULTS.deployInviteRepeatDays,
      deployInviteMaxCount: inviteMax ?? DEFAULTS.deployInviteMaxCount,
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
      ...(inviteEnabled != null ? { deployInviteEnabled: inviteEnabled } : {}),
      ...(inviteSchedule != null ? { deployInviteScheduleDays: inviteSchedule } : {}),
      ...(inviteRepeat != null ? { deployInviteRepeatDays: inviteRepeat } : {}),
      ...(inviteMax != null ? { deployInviteMaxCount: inviteMax } : {}),
      updatedBy,
    },
  });
}

function clamp(v: number | undefined, min: number, max: number): number | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

/**
 * Normaliza o JSON de offsets em dias do convite de deploy. Aceita só um
 * array de inteiros >= 0; ordena, dedup e limita a 12 entradas. Devolve
 * `undefined` quando o input é inválido (mantém o valor atual no banco).
 */
export function sanitizeScheduleDays(raw: string | undefined): string | undefined {
  if (raw == null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const nums = parsed
    .map((n) => (typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : null))
    .filter((n): n is number => n != null && n >= 0);
  const uniqSorted = Array.from(new Set(nums)).sort((a, b) => a - b).slice(0, 12);
  return JSON.stringify(uniqSorted);
}

function isHexColor(v: string | undefined): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}
