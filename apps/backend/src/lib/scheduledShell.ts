/**
 * Helpers em torno das tasks shell agendadas.
 *
 * Centraliza:
 *  - parse + validação da expressão cron
 *  - cálculo do `nextRunAt` em UTC
 *  - construção do DTO a partir do row Prisma
 *
 * O scheduler-tick + os routes CRUD usam só essas funções, então mudar
 * o engine de cron (ex.: trocar timezone, suportar segundos) fica num
 * lugar só.
 */
import { CronExpressionParser } from 'cron-parser';
import { t } from '@/lib/i18n';
import type { ScheduledShellTaskDTO } from '@repo/types';

/**
 * Valida `cronExpr` 5-field e retorna a próxima ocorrência depois de
 * `from`. Sempre em UTC. Lança Error com mensagem amigável quando inválido.
 */
export function nextCronAfter(cronExpr: string, from: Date = new Date()): Date {
  try {
    const it = CronExpressionParser.parse(cronExpr, {
      currentDate: from,
      tz: 'UTC',
    });
    return it.next().toDate();
  } catch (err) {
    throw new Error(
      t('backend-core:cron.invalid', {
        expr: cronExpr,
        detail: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

/** True se o cron parseia sem erro. */
export function isValidCron(cronExpr: string): boolean {
  try {
    CronExpressionParser.parse(cronExpr, { tz: 'UTC' });
    return true;
  } catch {
    return false;
  }
}

export interface DbScheduledShellTask {
  publicId: string;
  serverPublicId: string;
  serverLabel: string;
  name: string;
  command: string;
  timeoutSec: number;
  cronExpr: string;
  enabled: boolean;
  nextRunAt: Date;
  lastRunAt: Date | null;
  lastTaskId: number | null;
  lastOk: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Nome usado em probes default — serve como marca pra "reaplicar"
 *  só não-customizados. Se o user renomear o probe, ele vira intocável. */
export const DEFAULT_PING_PROBE_NAME = 'Ping (default)';

/**
 * Garante que o servidor tenha um probe HTTP default de ping. Cron lido
 * do `SystemSettings.defaultPingCronExpr` (default `* * * * *` = 1×/min).
 * Idempotente — só cria se NÃO houver nenhum probe associado. Chamado:
 *   - POST /api/servers (criação)
 *   - Boot do backend (reconciliação pra servidores antigos)
 */
export async function ensureDefaultPingProbe(server: {
  id: number;
  workspaceId: number;
  hostname: string;
}): Promise<{ created: boolean }> {
  const { prisma } = await import('@/lib/prisma');
  const { getSystemSettings } = await import('@/lib/systemSettings');
  const existing = await prisma.scheduledProxyProbe.findFirst({
    where: { serverId: server.id, workspaceId: server.workspaceId },
    select: { id: true },
  });
  if (existing) return { created: false };
  const settings = await getSystemSettings();
  const cronExpr = isValidCron(settings.defaultPingCronExpr)
    ? settings.defaultPingCronExpr
    : '* * * * *';
  // Target = hostname (não URL). ICMP resolve DNS sozinho e pinga.
  // Pra forçar IP, edita o probe depois (preferível quando o user tem o
  // IP fixo e quer evitar a dependência de DNS).
  await prisma.scheduledProxyProbe.create({
    data: {
      workspaceId: server.workspaceId,
      serverId: server.id,
      name: DEFAULT_PING_PROBE_NAME,
      target: server.hostname,
      timeoutSec: 8,
      cronExpr,
      enabled: true,
      nextRunAt: nextCronAfter(cronExpr),
    },
  });
  return { created: true };
}

/**
 * Reaplica `defaultPingCronExpr` em probes que ainda têm o nome
 * `Ping (default)`. Probes renomeados pelo user ficam intactos
 * (sinaliza que ele customizou).
 */
export async function reapplyDefaultPingCron(): Promise<{
  updated: number;
  skipped: number;
  total: number;
}> {
  const { prisma } = await import('@/lib/prisma');
  const { getSystemSettings } = await import('@/lib/systemSettings');
  const settings = await getSystemSettings();
  const cronExpr = isValidCron(settings.defaultPingCronExpr)
    ? settings.defaultPingCronExpr
    : '* * * * *';
  const candidates = await prisma.scheduledProxyProbe.findMany({
    where: { name: DEFAULT_PING_PROBE_NAME },
    select: { id: true, cronExpr: true },
  });
  let updated = 0;
  let skipped = 0;
  for (const c of candidates) {
    if (c.cronExpr === cronExpr) {
      skipped++;
      continue;
    }
    await prisma.scheduledProxyProbe.update({
      where: { id: c.id },
      data: {
        cronExpr,
        nextRunAt: nextCronAfter(cronExpr),
      },
    });
    updated++;
  }
  return { updated, skipped, total: candidates.length };
}

export function toScheduledShellDTO(s: DbScheduledShellTask): ScheduledShellTaskDTO {
  return {
    id: s.publicId,
    serverId: s.serverPublicId,
    serverLabel: s.serverLabel,
    name: s.name,
    command: s.command,
    timeoutSec: s.timeoutSec,
    cronExpr: s.cronExpr,
    enabled: s.enabled,
    nextRunAt: s.nextRunAt.toISOString(),
    lastRunAt: s.lastRunAt ? s.lastRunAt.toISOString() : null,
    lastTaskId: s.lastTaskId,
    lastOk: s.lastOk,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}
