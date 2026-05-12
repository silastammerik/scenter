/**
 * Reconciliation engine — compara violations atuais (do `alertRules`) com
 * alertas abertos no banco e atualiza:
 *  - Cria linhas pra ruleIds novas que dispararam
 *  - Marca `resolvedAt = now` pra ruleIds que pararam de disparar
 *  - Não toca em violations já abertas com mesmo ruleId (mantém histórico
 *    sem flicker)
 *
 * Idempotente: chamar 2x seguidas com os mesmos dados não muda nada.
 */
import type { AlertRuleId, AlertSeverity } from '@repo/types';
import { prisma } from '@/lib/prisma';
import type { RuleViolation } from '@/lib/alertRules';

export interface ReconcileResult {
  opened: number;
  resolved: number;
  unchanged: number;
}

export async function reconcileAlerts(
  serverId: number,
  violations: RuleViolation[],
): Promise<ReconcileResult> {
  const now = new Date();
  // Alertas atualmente abertos pra esse servidor.
  const open = await prisma.alert.findMany({
    where: { serverId, resolvedAt: null },
    select: { id: true, ruleId: true },
  });
  const openByRule = new Map(open.map((a) => [a.ruleId, a.id]));
  const seenRuleIds = new Set<string>();
  let opened = 0;
  let unchanged = 0;

  for (const v of violations) {
    seenRuleIds.add(v.ruleId);
    if (openByRule.has(v.ruleId)) {
      unchanged++;
      continue;
    }
    // Nova violação — abre alerta.
    await prisma.alert.create({
      data: {
        serverId,
        ruleId: v.ruleId,
        severity: v.severity,
        title: v.title,
        message: v.message,
        found: v.found,
        triggeredAt: now,
      },
    });
    opened++;
  }

  // Resolvido = estava aberto mas não está mais nas violations.
  const toResolve = open.filter((a) => !seenRuleIds.has(a.ruleId));
  let resolved = 0;
  if (toResolve.length > 0) {
    const res = await prisma.alert.updateMany({
      where: { id: { in: toResolve.map((a) => a.id) } },
      data: { resolvedAt: now },
    });
    resolved = res.count;
  }

  return { opened, resolved, unchanged };
}

// ── Serialization helpers (DB row → DTO) ──────────────────────────────────

interface DbAlert {
  id: number;
  serverId: number;
  ruleId: string;
  severity: string;
  title: string;
  message: string;
  found: string | null;
  triggeredAt: Date;
  resolvedAt: Date | null;
  server?: { label: string } | null;
}

export function toAlertDTO(row: DbAlert) {
  return {
    id: row.id,
    serverId: row.serverId,
    serverLabel: row.server?.label ?? '',
    ruleId: row.ruleId as AlertRuleId,
    severity: row.severity as AlertSeverity,
    title: row.title,
    message: row.message,
    found: row.found,
    triggeredAt: row.triggeredAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}
