import type { ActivityDTO, ActivityKind, ActivitySeverity } from '@repo/types';
import { prisma } from '@/lib/prisma';
import { eventBus } from '@/lib/eventBus';
import {
  SECURITY_RULE_IDS,
  MASKED_SECURITY_TITLE,
  MASKED_SECURITY_MESSAGE,
  MASKED_SECURITY_RESOLVED_TITLE,
} from '@/lib/alerts';

export interface CreateActivityInput {
  workspaceId: number;
  serverId: number;
  kind: ActivityKind;
  severity?: ActivitySeverity;
  title: string;
  detail?: string | null;
  data?: unknown;
  occurredAt?: Date;
}

/**
 * Cria uma atividade no DB e dispara o evento SSE. Falhas aqui não quebram
 * o fluxo do caller (heartbeat, reconcile, etc.) — atividade é
 * complementar, não bloqueante. Logamos pra debug e seguimos.
 */
export async function createActivity(input: CreateActivityInput): Promise<void> {
  try {
    await prisma.activity.create({
      data: {
        workspaceId: input.workspaceId,
        serverId: input.serverId,
        kind: input.kind,
        severity: input.severity ?? 'info',
        title: input.title,
        detail: input.detail ?? null,
        dataJson: input.data ? JSON.stringify(input.data) : null,
        occurredAt: input.occurredAt ?? new Date(),
      },
    });
    eventBus.emitEvent({
      type: 'activity:created',
      serverId: input.serverId,
      at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn(
      '[activities] falha ao criar atividade',
      input.kind,
      'pro server',
      input.serverId,
      err instanceof Error ? err.message : err,
    );
  }
}

/** Serializa uma row do banco pro DTO da API. Recebe `serverPublicId`
 *  pra que o DTO carregue a versão segura (cuid) em vez do int interno. */
export function toActivityDTO(
  row: {
    publicId: string;
    serverId: number;
    kind: string;
    severity: string;
    title: string;
    detail: string | null;
    dataJson?: string | null;
    occurredAt: Date;
  },
  serverLabel: string,
  serverPublicId: string,
  opts?: { maskSecurity?: boolean },
): ActivityDTO {
  let data: Record<string, unknown> | null = null;
  if (row.dataJson) {
    try {
      const parsed = JSON.parse(row.dataJson);
      if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
    } catch {
      data = null;
    }
  }

  // Mascaramento de segurança (Free, sem security.read): atividades de
  // alerta de segurança mostram que houve a questão, sem o detalhe. O
  // ruleId vem do `data` (gravado desde sempre), então cobre o histórico.
  const ruleId = typeof data?.ruleId === 'string' ? (data.ruleId as string) : null;
  const isSecurityActivity =
    (row.kind === 'alert_opened' || row.kind === 'alert_resolved') &&
    ruleId != null &&
    SECURITY_RULE_IDS.has(ruleId);

  if (opts?.maskSecurity && isSecurityActivity) {
    const resolved = row.kind === 'alert_resolved';
    return {
      id: row.publicId,
      serverId: serverPublicId,
      serverLabel,
      kind: row.kind as ActivityKind,
      severity: row.severity as ActivitySeverity,
      title: resolved ? MASKED_SECURITY_RESOLVED_TITLE : MASKED_SECURITY_TITLE,
      detail: resolved ? null : MASKED_SECURITY_MESSAGE,
      data: null, // não vaza ruleId/severity/found do detalhe
      occurredAt: row.occurredAt.toISOString(),
    };
  }

  return {
    id: row.publicId,
    serverId: serverPublicId,
    serverLabel,
    kind: row.kind as ActivityKind,
    severity: row.severity as ActivitySeverity,
    title: row.title,
    detail: row.detail,
    data,
    occurredAt: row.occurredAt.toISOString(),
  };
}
