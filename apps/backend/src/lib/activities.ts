import type { ActivityDTO, ActivityKind, ActivitySeverity } from '@repo/types';
import { prisma } from '@/lib/prisma';
import { eventBus } from '@/lib/eventBus';
import { packTexts, readText, sourceText, type StorableText } from '@/lib/storedText';

export interface CreateActivityInput {
  workspaceId: number;
  serverId: number;
  kind: ActivityKind;
  severity?: ActivitySeverity;
  title: StorableText;
  detail?: StorableText | null;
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
        title: sourceText(input.title),
        detail: input.detail == null ? null : sourceText(input.detail),
        textJson: packTexts({ title: input.title, detail: input.detail }),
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
    textJson?: string | null;
    occurredAt: Date;
  },
  serverLabel: string,
  serverPublicId: string,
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

  return {
    id: row.publicId,
    serverId: serverPublicId,
    serverLabel,
    kind: row.kind as ActivityKind,
    severity: row.severity as ActivitySeverity,
    title: readText(row.textJson, 'title', row.title),
    detail: readText(row.textJson, 'detail', row.detail),
    data,
    occurredAt: row.occurredAt.toISOString(),
  };
}
