import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { redis } from '@/lib/redis';
import { prisma } from '@/lib/prisma';
import { runCollection } from '@/routes/servers';

const connection: ConnectionOptions = redis;

export const COLLECTION_QUEUE = 'collection';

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
