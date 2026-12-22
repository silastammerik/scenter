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
import { t } from '@/lib/i18n';
import type { RuleViolation } from '@/lib/alertRules';

export interface ReconcileResult {
  opened: number;
  resolved: number;
  unchanged: number;
  /** Detalhe dos alertas abertos nessa rodada — usado pra gerar Activity. */
  openedAlerts: { ruleId: string; severity: string; title: string; message: string }[];
  /** Detalhe dos alertas que acabaram de ser resolvidos. */
  resolvedAlerts: { ruleId: string; title: string }[];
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
      select: { id: true, ruleId: true, title: true },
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
          title: v.title,
          message: v.message,
          found: v.found,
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
        resolvedAlerts.push({ ruleId: a.ruleId, title: a.title });
      }
    }

    return { opened, resolved, unchanged, openedAlerts, resolvedAlerts };
  });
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
  triggeredAt: Date;
  resolvedAt: Date | null;
  server?: { label: string; publicId: string } | null;
}

/**
 * ruleIds cujos alertas expõem detalhe de segurança. Pra workspaces sem
 * `security.read` (Free), esses alertas são mascarados: o usuário vê que
 * HÁ uma questão de segurança (+ severidade), mas não o que é. `category`
 * do registry não basta — `updates_security` é categoria 'updates'.
 */
export const SECURITY_RULE_IDS = new Set<string>([
  'security_fail',
  'security_warn',
  'updates_security',
]);

/** Título/mensagem do alerta de segurança mascarado (pt-BR, coerente com o
 *  resto do sistema de alertas, armazenado em pt-BR). Tom provocador: deixa
 *  claro que há um problema e que o detalhe está bloqueado no Free, pra
 *  estimular o upgrade. Reusado no feed de Atividade. */
export const MASKED_SECURITY_TITLE = '🔒 Questão de segurança detectada';
export const MASKED_SECURITY_MESSAGE =
  'Encontramos uma questão de segurança neste servidor, mas os detalhes não aparecem no plano Free. Faça upgrade pra ver exatamente o que é e como corrigir.';
/** Título mascarado pra atividade de alerta de segurança resolvido. */
export const MASKED_SECURITY_RESOLVED_TITLE = '🔒 Questão de segurança resolvida';

/**
 * Textos do alerta mascarado no idioma do request (a máscara é aplicada na
 * leitura, então dá pra traduzir). Fora de request cai no idioma padrão.
 */
export function maskedSecurityText(which: 'title' | 'message' | 'resolved_title'): string {
  return t(`backend-core:alerts.masked_${which}`);
}

export function toAlertDTO(row: DbAlert, opts?: { maskSecurity?: boolean }) {
  const mask = opts?.maskSecurity === true && SECURITY_RULE_IDS.has(row.ruleId);
  return {
    id: row.publicId,
    serverId: row.server?.publicId ?? '',
    serverLabel: row.server?.label ?? '',
    ruleId: row.ruleId as AlertRuleId,
    severity: row.severity as AlertSeverity,
    title: mask ? maskedSecurityText('title') : row.title,
    message: mask ? maskedSecurityText('message') : row.message,
    found: mask ? null : row.found,
    triggeredAt: row.triggeredAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}
