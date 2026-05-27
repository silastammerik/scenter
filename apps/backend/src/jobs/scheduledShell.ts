/**
 * Scheduler-tick — varre `ScheduledShellTask` enabled cujo `nextRunAt`
 * já chegou, enfileira uma `AgentTask` (tool=`run_shell`) por ocorrência
 * e recalcula `nextRunAt`.
 *
 * Roda no mesmo padrão do purge: setInterval no processo, 60s. Não usa
 * BullMQ repeatable porque o gatilho é dado por dados no Postgres
 * (qualquer instância do backend executa o mesmo job — em deploy
 * multi-instância dá pra introduzir lease/lock depois).
 */
import { prisma } from '@/lib/prisma';
import { ensureDefaultPingProbe, nextCronAfter } from '@/lib/scheduledShell';
import { enqueueProxyProbe } from '@/jobs/queues';

const TICK_INTERVAL_MS = 60_000; // 1 min
let timer: ReturnType<typeof setInterval> | null = null;

export async function runSchedulerOnce(): Promise<{ fired: number; skipped: number }> {
  const now = new Date();
  const due = await prisma.scheduledShellTask.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 100, // safety cap por tick
  });

  let fired = 0;
  let skipped = 0;
  for (const s of due) {
    try {
      // Calcula a próxima janela ANTES de enfileirar — assim, mesmo se a
      // criação da AgentTask falhar, a gente avança o relógio e não
      // re-dispara em loop.
      const next = nextCronAfter(s.cronExpr, now);

      // Enfileira o run_shell com os mesmos params que o endpoint POST faz.
      const commandB64 = Buffer.from(s.command, 'utf8').toString('base64');
      const task = await prisma.agentTask.create({
        data: {
          workspaceId: s.workspaceId,
          serverId: s.serverId,
          tool: 'run_shell',
          paramsJson: JSON.stringify({
            commandB64,
            command: s.command,
            timeoutSec: s.timeoutSec,
            // Marca de origem — útil pra UI distinguir "rodou pelo cron" vs
            // "user clicou Executar".
            scheduledTaskId: s.publicId,
            scheduledTaskName: s.name,
          }),
        },
      });

      await prisma.scheduledShellTask.update({
        where: { id: s.id },
        data: {
          nextRunAt: next,
          lastRunAt: now,
          lastTaskId: task.id,
          // Reset do flag — o "ok" final só vem quando a task completar.
          lastOk: null,
        },
      });
      fired++;
    } catch (err) {
      skipped++;
      console.warn(
        `[scheduledShell] falhou ao disparar id=${s.id} (${s.name}):`,
        err instanceof Error ? err.message : err,
      );
      // Não avança o relógio em caso de erro — mas pra evitar burn-loop
      // quando o cron tá inválido, joga 1h pra frente.
      try {
        await prisma.scheduledShellTask.update({
          where: { id: s.id },
          data: { nextRunAt: new Date(now.getTime() + 60 * 60_000) },
        });
      } catch {
        /* ignore */
      }
    }
  }
  return { fired, skipped };
}

/**
 * Reconcilia `lastOk` lendo o resultado da última AgentTask gerada — assim
 * o badge "ok/fail" no UI fica atualizado mesmo sem o usuário abrir cada
 * task. Roda no mesmo tick que dispara — leve, só um SELECT+UPDATE.
 */
async function reconcileLastOk(): Promise<void> {
  const pending = await prisma.scheduledShellTask.findMany({
    where: { lastTaskId: { not: null }, lastOk: null },
    take: 200,
  });
  if (pending.length === 0) return;
  const taskIds = pending.map((p) => p.lastTaskId!).filter((x): x is number => x != null);
  const tasks = await prisma.agentTask.findMany({
    where: { id: { in: taskIds } },
    select: { id: true, status: true, ok: true },
  });
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const p of pending) {
    const t = byId.get(p.lastTaskId!);
    if (!t) continue;
    if (t.status === 'done' || t.status === 'failed' || t.status === 'expired') {
      await prisma.scheduledShellTask.update({
        where: { id: p.id },
        data: { lastOk: t.ok ?? (t.status === 'done') },
      });
    }
  }
}

/**
 * Auto-expira tasks órfãs — claimed pelo agent mas sem update de log há
 * muito tempo. Cenário clássico: durante `cpanel_upgrade`, o upcp
 * reinicia serviços e derruba a conexão da bash do agent → run_tool
 * morre antes de POSTar o resultado, task fica "claimed" pra sempre.
 *
 * Heurística:
 *   - status='claimed' E claimedAt > 30 min atrás
 *   - E (não há outputLog OU outputLog inalterado há 10 min — proxy:
 *     usamos `completedAt IS NULL` + idade)
 *
 * MVP: só checa idade do claim. Refinar com "stale log" se virar problema.
 */
// 90 min — gigante de propósito. Tools como `cpanel_upgrade` (2h timeout)
// legitimamente rodam 60+ min. O usuário tem o botão manual "Cancelar"
// pro caso de querer destravar antes; o watchdog é só pra varrer zumbis.
const STALE_CLAIM_MIN = 90;

async function expireStaleTasks(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_CLAIM_MIN * 60_000);
  const stale = await prisma.agentTask.findMany({
    where: { status: 'claimed', claimedAt: { lt: cutoff } },
    select: { id: true, tool: true },
    take: 50,
  });
  if (stale.length === 0) return 0;
  await prisma.agentTask.updateMany({
    where: { id: { in: stale.map((s) => s.id) } },
    data: {
      status: 'expired',
      completedAt: new Date(),
      ok: false,
      error: `auto-expirada: claimed > ${STALE_CLAIM_MIN}min sem completar (agent possivelmente reiniciado)`,
    },
  });
  console.log(
    `[scheduledShell] auto-expirou ${stale.length} task(s) órfã(s): ${stale.map((s) => `${s.id}(${s.tool})`).join(', ')}`,
  );
  return stale.length;
}

/**
 * Tick dos probes HTTP agendados — só ENFILEIRA jobs na proxy probe
 * queue (BullMQ). Execução paralela acontece no worker dedicado (10
 * concurrency). O `nextRunAt` é avançado AQUI imediatamente pra evitar
 * burn loop se o worker estiver atrasado.
 *
 * Vantagem do queue dedicado:
 *   - 50 servidores em probe não serializam (tick antigo era await em
 *     loop → 50× RTT do proxy).
 *   - Falha de 1 probe não bloqueia os outros.
 *   - Retry/backoff/observability via Bull Board.
 */
async function runProxyProbeTick(): Promise<{ enqueued: number; skipped: number }> {
  const now = new Date();
  const due = await prisma.scheduledProxyProbe.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 200,
  });

  let enqueued = 0;
  let skipped = 0;
  for (const p of due) {
    try {
      const next = nextCronAfter(p.cronExpr, now);
      // Avança nextRunAt ANTES de enfileirar — se o tick rodar de novo
      // antes do worker processar, não duplica.
      await prisma.scheduledProxyProbe.update({
        where: { id: p.id },
        data: { nextRunAt: next },
      });
      await enqueueProxyProbe({
        probeId: p.id,
        serverId: p.serverId,
        workspaceId: p.workspaceId,
        target: p.target,
        timeoutSec: p.timeoutSec,
        kind: p.kind,
        paramsJson: p.paramsJson,
      });
      enqueued++;
    } catch (err) {
      skipped++;
      console.warn(
        `[scheduledProxyProbe] falhou enfileirar id=${p.id} (${p.name}):`,
        err instanceof Error ? err.message : err,
      );
      // Cron inválido? Joga 1h pra frente pra evitar loop.
      try {
        await prisma.scheduledProxyProbe.update({
          where: { id: p.id },
          data: { nextRunAt: new Date(now.getTime() + 60 * 60_000) },
        });
      } catch {
        /* ignore */
      }
    }
  }
  return { enqueued, skipped };
}

/**
 * Purge de resultados antigos de proxy probe — mantém só os últimos
 * 30 dias. Pré-fixado; pra customizar, mover pra SystemSettings.
 */
async function purgeProxyProbeResults(): Promise<number> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60_000);
  const res = await prisma.proxyProbeResult.deleteMany({
    where: { at: { lt: cutoff } },
  });
  return res.count;
}

/**
 * Backfill no boot: garante que TODOS os servidores existentes tenham
 * pelo menos um probe default. Idempotente — só cria pra quem não tem.
 * Roda 1× quando o backend sobe, antes do primeiro tick.
 */
async function backfillDefaultProbes(): Promise<{ created: number }> {
  const servers = await prisma.server.findMany({
    select: { id: true, workspaceId: true, hostname: true },
  });
  let created = 0;
  for (const s of servers) {
    try {
      const r = await ensureDefaultPingProbe(s);
      if (r.created) created++;
    } catch (err) {
      console.warn(
        `[default-probe] backfill falhou pra ${s.id}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
  return { created };
}

export function startScheduledShellLoop(): void {
  if (timer) return;
  // Backfill antes de qualquer tick — assim os probes default já existem
  // quando o scheduler começar a enfileirar jobs.
  void backfillDefaultProbes()
    .then((r) => {
      if (r.created > 0) {
        console.log(`✓ default probe backfill: criados ${r.created}`);
      }
    })
    .catch((err) => console.warn('[default-probe] backfill falhou:', err));
  const tick = () => {
    void runSchedulerOnce()
      .then((r) => {
        if (r.fired > 0 || r.skipped > 0) {
          console.log(`[scheduledShell] disparados=${r.fired} skipped=${r.skipped}`);
        }
      })
      .catch((err) => console.warn('[scheduledShell] tick falhou:', err));
    void reconcileLastOk().catch((err) =>
      console.warn('[scheduledShell] reconcile falhou:', err),
    );
    void expireStaleTasks().catch((err) =>
      console.warn('[scheduledShell] expire stale falhou:', err),
    );
    void runProxyProbeTick()
      .then((r) => {
        if (r.enqueued > 0 || r.skipped > 0) {
          console.log(`[proxyProbe] enfileirados=${r.enqueued} skipped=${r.skipped}`);
        }
      })
      .catch((err) => console.warn('[proxyProbe] tick falhou:', err));
    // Purge roda 1x a cada hora (não a cada tick) — só dispara quando
    // o minuto é 0 e o segundo < TICK_INTERVAL_MS.
    if (new Date().getMinutes() === 0) {
      void purgeProxyProbeResults()
        .then((n) => {
          if (n > 0) console.log(`[proxyProbe] purgou ${n} resultados antigos`);
        })
        .catch((err) => console.warn('[proxyProbe] purge falhou:', err));
    }
  };
  tick(); // run-once on boot pra recuperar agendamentos atrasados
  timer = setInterval(tick, TICK_INTERVAL_MS);
}
