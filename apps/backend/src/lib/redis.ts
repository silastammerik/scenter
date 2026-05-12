import IORedis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379/1';

// BullMQ requires `maxRetriesPerRequest: null` on its connection so the worker
// blocks indefinitely on BRPOP. Reusing the same connection for cache and
// queues is fine — ioredis multiplexes on a single TCP socket.
export const redis = new IORedis(REDIS_URL, {
  maxRetriesPerRequest: null,
});

redis.on('error', (err) => {
  console.error('[redis] error', err.message);
});

redis.on('connect', () => {
  console.log(`✓ redis conectado (${REDIS_URL})`);
});
