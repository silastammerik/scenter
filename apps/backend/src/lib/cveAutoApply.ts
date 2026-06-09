// Política de auto-aplicação de updates de CVE (segurança) por workspace.
//
// Modelo "por severidade": quando habilitado, o engine (Fase 2) aplica
// automaticamente os updates de segurança cuja severidade está em `severities`.
// `configured` = o usuário já definiu a política ao menos uma vez (gate do
// onboarding — enquanto false, o front mostra redirect/banner).

import { prisma } from '@/lib/prisma';

export type VulnSeverity = 'critical' | 'high' | 'medium' | 'low';
const VALID_SEVERITIES: VulnSeverity[] = ['critical', 'high', 'medium', 'low'];

export type CveAutoApplyMode = 'window' | 'immediate';

export interface CveAutoApplyPolicy {
  enabled: boolean;
  severities: VulnSeverity[];
  /** Hora UTC (0-23) da janela de manutenção diária em que o engine aplica. */
  hourUtc: number;
  /** 'window' = janela diária; 'immediate' = aplica assim que detecta (pós-scan). */
  mode: CveAutoApplyMode;
  /** true = usuário já salvou a política (encerra o onboarding). */
  configured: boolean;
}

function clampMode(m: unknown): CveAutoApplyMode {
  return m === 'immediate' ? 'immediate' : 'window';
}

function clampHour(h: unknown): number {
  const n = Math.round(Number(h));
  if (!Number.isFinite(n) || n < 0 || n > 23) return 3;
  return n;
}

function parseSeverities(json: string | null | undefined): VulnSeverity[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr)) return [];
    return arr.filter((s): s is VulnSeverity => VALID_SEVERITIES.includes(s as VulnSeverity));
  } catch {
    return [];
  }
}

export function sanitizeSeverities(input: unknown): VulnSeverity[] {
  if (!Array.isArray(input)) return [];
  const set = new Set<VulnSeverity>();
  for (const s of input) {
    if (VALID_SEVERITIES.includes(s as VulnSeverity)) set.add(s as VulnSeverity);
  }
  // Ordena por gravidade (critical primeiro) pra consistência.
  return VALID_SEVERITIES.filter((s) => set.has(s));
}

export async function getCveAutoApplyPolicy(wid: number): Promise<CveAutoApplyPolicy> {
  const ws = await prisma.workspace.findUnique({
    where: { id: wid },
    select: {
      cveAutoApplyEnabled: true,
      cveAutoApplySeverities: true,
      cveAutoApplyHourUtc: true,
      cveAutoApplyMode: true,
      cveAutoApplyConfiguredAt: true,
    },
  });
  return {
    enabled: ws?.cveAutoApplyEnabled ?? false,
    severities: parseSeverities(ws?.cveAutoApplySeverities),
    hourUtc: ws?.cveAutoApplyHourUtc ?? 3,
    mode: clampMode(ws?.cveAutoApplyMode),
    configured: ws?.cveAutoApplyConfiguredAt != null,
  };
}

export async function setCveAutoApplyPolicy(
  wid: number,
  input: { enabled: boolean; severities: VulnSeverity[]; hourUtc?: number; mode?: CveAutoApplyMode },
): Promise<CveAutoApplyPolicy> {
  const severities = sanitizeSeverities(input.severities);
  // Se ligado sem severidade nenhuma, não faz sentido — força desligado.
  const enabled = input.enabled && severities.length > 0;
  const hourUtc = clampHour(input.hourUtc);
  const mode = clampMode(input.mode);
  await prisma.workspace.update({
    where: { id: wid },
    data: {
      cveAutoApplyEnabled: enabled,
      cveAutoApplySeverities: JSON.stringify(severities),
      cveAutoApplyHourUtc: hourUtc,
      cveAutoApplyMode: mode,
      cveAutoApplyConfiguredAt: new Date(),
    },
  });
  return { enabled, severities, hourUtc, mode, configured: true };
}
