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
import { packTexts, readText, sourceText, unpackTexts, type StorableText } from '@/lib/storedText';

export interface ReconcileResult {
  opened: number;
  resolved: number;
  unchanged: number;
  /** Detalhe dos alertas abertos nessa rodada — usado pra gerar Activity. */
  openedAlerts: { ruleId: string; severity: string; title: StorableText; message: StorableText }[];
  /** Detalhe dos alertas que acabaram de ser resolvidos. */
  resolvedAlerts: { ruleId: string; title: StorableText }[];
}

/**
 * Namespace arbitrário pro advisory lock do Postgres. Combina com o
 * serverId pra formar uma chave (ns, serverId) e serializar reconcile
 * concorrente do MESMO servidor — heartbeats que chegam quase juntos
 * passariam os dois pelo "já existe aberto?" antes de qualquer create,
 * duplicando o alerta. `pg_advisory_xact_lock` é liberado no fim da
 * transação (commit/rollback), sem risco de lock vazado.
 */
const ALERT_LOCK_NS = 4711;

export async function reconcileAlerts(
  serverId: number,
  workspaceId: number,
  violations: RuleViolation[],
): Promise<ReconcileResult> {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    // Lock por servidor — heartbeats concorrentes do mesmo server esperam
    // em fila aqui, eliminando a race que duplicava alertas.
    // Cast explícito pra int4: o Prisma serializa números JS como bigint (int8),
    // e o Postgres NÃO tem pg_advisory_xact_lock(int8, int8) — só (int4, int4) e
    // (int8). Sem o ::int4 a função não resolve (erro 42883) e a transação inteira
    // faz rollback, quebrando TODA a reconciliação de alertas. Valores pequenos
    // (ns + serverId), cast seguro.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ALERT_LOCK_NS}::int4, ${serverId}::int4)`;

    // Alertas atualmente abertos pra esse servidor.
    const open = await tx.alert.findMany({
      where: { serverId, resolvedAt: null },
      select: { id: true, ruleId: true, title: true, textJson: true },
    });
    const openByRule = new Map(open.map((a) => [a.ruleId, a]));
    const seenRuleIds = new Set<string>();
    // Guarda extra: evita criar 2x o mesmo ruleId se as violations vierem
    // com duplicata na mesma rodada.
    const createdRuleIds = new Set<string>();
    let opened = 0;
    let unchanged = 0;
    const openedAlerts: ReconcileResult['openedAlerts'] = [];

    for (const v of violations) {
      seenRuleIds.add(v.ruleId);
      if (openByRule.has(v.ruleId) || createdRuleIds.has(v.ruleId)) {
        unchanged++;
        continue;
      }
      // Nova violação — abre alerta.
      await tx.alert.create({
        data: {
          workspaceId,
          serverId,
          ruleId: v.ruleId,
          severity: v.severity,
          ...violationColumns(v),
          triggeredAt: now,
        },
      });
      createdRuleIds.add(v.ruleId);
      opened++;
      openedAlerts.push({
        ruleId: v.ruleId,
        severity: v.severity,
        title: v.title,
        message: v.message,
      });
    }

    // Resolvido = estava aberto mas não está mais nas violations.
    const toResolve = open.filter((a) => !seenRuleIds.has(a.ruleId));
    let resolved = 0;
    const resolvedAlerts: ReconcileResult['resolvedAlerts'] = [];
    if (toResolve.length > 0) {
      const res = await tx.alert.updateMany({
        where: { id: { in: toResolve.map((a) => a.id) } },
        data: { resolvedAt: now },
      });
      resolved = res.count;
      for (const a of toResolve) {
        resolvedAlerts.push({ ruleId: a.ruleId, title: unpackTexts(a.textJson).title ?? a.title });
      }
    }

    return { opened, resolved, unchanged, openedAlerts, resolvedAlerts };
  });
}

/** Colunas de texto de um alerta: frase em pt-BR + refs de tradução. */
export function violationColumns(v: Pick<RuleViolation, 'title' | 'message' | 'found'>) {
  return {
    title: sourceText(v.title),
    message: sourceText(v.message),
    found: sourceText(v.found),
    textJson: packTexts({ title: v.title, message: v.message, found: v.found }),
  };
}

// ── Serialization helpers (DB row → DTO) ──────────────────────────────────

interface DbAlert {
  id: number;
  publicId: string;
  serverId: number;
  ruleId: string;
  severity: string;
  title: string;
  message: string;
  found: string | null;
  textJson?: string | null;
  triggeredAt: Date;
  resolvedAt: Date | null;
  server?: { label: string; publicId: string } | null;
}

export function toAlertDTO(row: DbAlert) {
  return {
    id: row.publicId,
    serverId: row.server?.publicId ?? '',
    serverLabel: row.server?.label ?? '',
    ruleId: row.ruleId as AlertRuleId,
    severity: row.severity as AlertSeverity,
    title: readText(row.textJson, 'title', row.title),
    message: readText(row.textJson, 'message', row.message),
    found: readText(row.textJson, 'found', row.found),
    triggeredAt: row.triggeredAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}
