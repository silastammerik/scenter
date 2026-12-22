/**
 * Agent-offline sweep — detecta a AUSÊNCIA de heartbeat.
 *
 * Por que existe: o threshold engine (`evaluateAllRules`) só roda dentro do
 * handler de heartbeat, e ali o contexto passa `agentLastSeen = now`. Logo a
 * regra `agent_offline` nunca dispara por aquele caminho — pra detectar que um
 * sinal PAROU de chegar, é preciso algo que rode SEM depender do sinal. Esse
 * loop é esse "algo".
 *
 * Roda no mesmo padrão do purge/scheduledShell: setInterval no processo, 60s.
 * O gatilho é dado por dados no Postgres (`Server.agentLastSeen`), então
 * qualquer instância do backend executa o mesmo trabalho — em deploy
 * multi-instância dá pra introduzir lease/lock depois.
 *
 * Faz reconciliação CIRÚRGICA: só ABRE o alerta `agent_offline` (+ a activity
 * do feed) quando o agent passou do threshold e ainda não há alerta aberto.
 * Nunca toca em outros ruleIds — diferente do `reconcileAlerts` global, que
 * resolveria qualquer alerta fora do conjunto de violations passado. O RESOLVE
 * do `agent_offline` acontece naturalmente no próximo heartbeat: lá o
 * `evaluateAllRules` roda com `agentLastSeen = now`, a regra não viola, e o
 * `reconcileAlerts` fecha o alerta.
 */
import { prisma } from '@/lib/prisma';
import { evaluateAgentOffline, loadAlertRuleConfigs, type RuleContext } from '@/lib/alertRules';
import { createActivity } from '@/lib/activities';
import { eventBus } from '@/lib/eventBus';

const TICK_INTERVAL_MS = 60_000; // 1 min
let timer: ReturnType<typeof setInterval> | null = null;

export async function runAgentOfflineSweepOnce(): Promise<{ opened: number }> {
  const now = new Date();

  // Só servidores que já reportaram ao menos uma vez. Um servidor que nunca
  // teve agent não pode ficar "offline" (não estava online). Servidores cujo
  // alerta agent_offline já está aberto são naturalmente ignorados pelo
  // dedup abaixo.
  const servers = await prisma.server.findMany({
    where: { agentLastSeen: { not: null } },
    select: { id: true, workspaceId: true, label: true, agentLastSeen: true, osFamily: true },
    take: 1000, // safety cap por tick
  });

  let opened = 0;
  for (const s of servers) {
    try {
      // Respeita override de enabled/threshold do workspace E do servidor.
      const ruleConfigs = await loadAlertRuleConfigs(s.workspaceId, s.id);
      const ctx: RuleContext = {
        // Só `agentLastSeen`/`agentInstalled`/`now` importam pra essa regra.
        snapshot: null,
        agentLastSeen: s.agentLastSeen,
        agentInstalled: true,
        securityReport: null,
        packageUpdates: null,
        now,
        ruleConfigs,
        // Muda só o texto do alerta (tarefa agendada em vez de systemd).
        osFamily: s.osFamily === 'windows' ? 'windows' : 'linux',
      };

      const violation = evaluateAgentOffline(ctx);
      if (!violation) continue;

      // Reconcile cirúrgico: abre só se ainda não houver alerta agent_offline
      // aberto pra esse servidor (idempotente, sem flicker).
      const existing = await prisma.alert.findFirst({
        where: { serverId: s.id, ruleId: 'agent_offline', resolvedAt: null },
        select: { id: true },
      });
      if (existing) continue;

      await prisma.alert.create({
        data: {
          workspaceId: s.workspaceId,
          serverId: s.id,
          ruleId: violation.ruleId,
          severity: violation.severity,
          title: violation.title,
          message: violation.message,
          found: violation.found,
          triggeredAt: now,
        },
      });

      // Mesmo formato que o heartbeat usa pros alertas abertos (`alert_opened`
      // + data.ruleId) — assim o feed renderiza o card dedicado de
      // `agent_offline` (ActivityDetailScreen) e fica consistente com os
      // demais alertas, em vez de cair num kind sem renderer.
      await createActivity({
        workspaceId: s.workspaceId,
        serverId: s.id,
        kind: 'alert_opened',
        severity: 'crit',
        title: violation.title,
        detail: violation.message,
        data: { ruleId: violation.ruleId, severity: violation.severity },
        occurredAt: now,
      });

      eventBus.emitEvent({
        type: 'alerts:changed',
        serverId: s.id,
        at: now.toISOString(),
      });

      opened++;
    } catch (err) {
      console.warn(
        `[agentOfflineSweep] falhou pro server id=${s.id} (${s.label}):`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  return { opened };
}

export function startAgentOfflineSweepLoop(): void {
  if (timer) return;
  const tick = () => {
    void runAgentOfflineSweepOnce()
      .then((r) => {
        if (r.opened > 0) {
          console.log(`[agentOfflineSweep] abriu ${r.opened} alerta(s) agent_offline`);
        }
      })
      .catch((err) => console.warn('[agentOfflineSweep] tick falhou:', err));
  };
  tick(); // run-once no boot pra recuperar agents que caíram com o backend parado
  timer = setInterval(tick, TICK_INTERVAL_MS);
  console.log('✓ agent-offline sweep iniciado (60s)');
}

export function stopAgentOfflineSweepLoop(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
