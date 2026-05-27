import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { redis } from '@/lib/redis';
import { prisma } from '@/lib/prisma';
import { runCollection } from '@/routes/servers';

const connection: ConnectionOptions = redis;

export const COLLECTION_QUEUE = 'collection';
export const PROXY_PROBE_QUEUE = 'proxy-probe';

interface CollectJob {
  serverId: number;
  trigger: 'tick' | 'manual';
}

// One queue handles both the periodic ticks (added as a repeatable job per
// server when the worker boots) and on-demand refreshes (added manually
// from POST /api/servers/:id/refresh).
export const collectionQueue = new Queue<CollectJob>(COLLECTION_QUEUE, {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 3600, count: 200 },
    removeOnFail: { age: 86400, count: 100 },
  },
});

let worker: Worker<CollectJob> | null = null;

// Add or remove the repeatable tick for a single server. Called when servers
// are added/removed and on boot to reconcile.
export async function ensureRepeatableForServer(serverId: number): Promise<void> {
  await collectionQueue.add(
    'tick',
    { serverId, trigger: 'tick' },
    {
      jobId: `tick-${serverId}`,
      repeat: { every: Number.parseInt(process.env.COLLECTOR_INTERVAL_MS ?? '30000', 10) },
    },
  );
}

export async function removeRepeatableForServer(serverId: number): Promise<void> {
  const repeatable = await collectionQueue.getRepeatableJobs();
  for (const r of repeatable) {
    if (r.id === `tick-${serverId}`) {
      await collectionQueue.removeRepeatableByKey(r.key);
    }
  }
}

export async function enqueueManualRefresh(serverId: number): Promise<string> {
  const job = await collectionQueue.add(
    'manual',
    { serverId, trigger: 'manual' },
    {
      // Manual refreshes have priority over periodic ticks. Lower number =
      // higher priority in BullMQ.
      priority: 1,
    },
  );
  return job.id ?? '';
}

export async function startCollectionWorker(): Promise<void> {
  if (worker) return;

  // Reconcile on boot: every Server gets one repeatable. If one already
  // exists for this server we just no-op (jobId-keyed).
  const servers = await prisma.server.findMany({ select: { id: true } });
  for (const s of servers) {
    await ensureRepeatableForServer(s.id);
  }

  worker = new Worker<CollectJob>(
    COLLECTION_QUEUE,
    async (job) => {
      const { serverId } = job.data;
      const result = await runCollection(serverId);
      return { errors: result.errors };
    },
    {
      connection,
      // 5 collections in flight at once. Tweak when scale demands it.
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[collection] job ${job?.id} failed`, err.message);
  });

  console.log(`✓ collection worker iniciado (queue=${COLLECTION_QUEUE}, concurrency=5)`);
}

export async function stopCollectionWorker(): Promise<void> {
  if (worker) {
    await worker.close();
    worker = null;
  }
}

// ── Proxy probe queue ──────────────────────────────────────────────────
//
// Probes HTTP via proxy rodam em fila dedicada com concurrency=10. A
// scheduler-tick (1×/min) só ENFILEIRA — execução acontece em paralelo
// no worker. Vantagem: 50 servidores não tomam 50× o tempo de 1 probe;
// vão em batches de 10. Worker grava resultado direto no banco
// (`ProxyProbeResult` + update do `ScheduledProxyProbe`).
interface ProxyProbeJob {
  probeId: number;
  serverId: number;
  workspaceId: number;
  target: string;
  timeoutSec: number;
  /** Tipo do probe — default `icmp` pra compat com jobs já enfileirados
   *  e probes legacy que não foram atualizados ainda. */
  kind?: string;
  /** JSON cru dos params type-specific. Worker faz parse defensivo. */
  paramsJson?: string | null;
}

export const proxyProbeQueue = new Queue<ProxyProbeJob>(PROXY_PROBE_QUEUE, {
  connection,
  defaultJobOptions: {
    // Probes são best-effort — não retentar. Se falhou, grava erro e segue.
    attempts: 1,
    removeOnComplete: { age: 3600, count: 500 },
    removeOnFail: { age: 86400, count: 100 },
  },
});

let probeWorker: Worker<ProxyProbeJob> | null = null;

export async function enqueueProxyProbe(job: ProxyProbeJob): Promise<void> {
  await proxyProbeQueue.add('probe', job, {
    // jobId único pra dedup — se um probe já está pendente, não enfileira
    // outro. Caso patológico: probe travou no worker > 1min, scheduler tenta
    // de novo, BullMQ rejeita o duplicate. Aceitável.
    jobId: `probe-${job.probeId}-${Date.now()}`,
  });
}

export async function startProxyProbeWorker(): Promise<void> {
  if (probeWorker) return;
  const { dispatchProbe } = await import('@/lib/probes');
  probeWorker = new Worker<ProxyProbeJob>(
    PROXY_PROBE_QUEUE,
    async (job) => {
      const { probeId, serverId, workspaceId, target, timeoutSec } = job.data;
      const kind = (job.data.kind ?? 'icmp') as
        | 'icmp' | 'http' | 'tcp' | 'dns' | 'ssl_expiry';
      let params: unknown = null;
      if (job.data.paramsJson) {
        try {
          params = JSON.parse(job.data.paramsJson);
        } catch {
          // Params inválidos viram null — dispatcher reporta erro limpo
          // ("falta param X") em vez de explodir o worker.
        }
      }
      const result = await dispatchProbe({
        kind,
        target,
        timeoutSec: Math.max(1, timeoutSec),
        params,
      });
      const now = new Date();
      const latencyMs =
        result.latencyMs != null ? Math.round(result.latencyMs) : null;
      await prisma.$transaction([
        prisma.proxyProbeResult.create({
          data: {
            probeId,
            workspaceId,
            serverId,
            at: now,
            ok: result.ok,
            latencyMs,
            status: result.status,
            observedRemoteIp: result.observedRemoteIp ?? null,
            error: result.error,
          },
        }),
        prisma.scheduledProxyProbe.update({
          where: { id: probeId },
          data: {
            lastRunAt: now,
            lastLatencyMs: latencyMs,
            lastStatus: result.status,
            lastOk: result.ok,
            lastError: result.error,
          },
        }),
      ]);
      return { ok: result.ok, latencyMs };
    },
    {
      connection,
      // 10 probes paralelos — probes são I/O bound (proxy HTTPS), então
      // a CPU local praticamente não trabalha. Pode subir mais se virar
      // gargalo. Limite real = throughput do proxy + RTT.
      concurrency: 10,
    },
  );
  probeWorker.on('failed', (job, err) => {
    console.error(`[proxy-probe] job ${job?.id} failed`, err.message);
  });
  console.log(`✓ proxy probe worker iniciado (queue=${PROXY_PROBE_QUEUE}, concurrency=10)`);
}

export async function stopProxyProbeWorker(): Promise<void> {
  if (probeWorker) {
    await probeWorker.close();
    probeWorker = null;
  }
}
