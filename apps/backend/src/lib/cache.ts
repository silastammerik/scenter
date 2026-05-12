import { redis } from '@/lib/redis';

const PREFIX = 'sct:cache:';

/**
 * Read-through cache. If `key` is in Redis, return it; otherwise call
 * `fetcher`, store the result with `ttlSec` TTL, and return.
 *
 * Type-erases the value through JSON. Don't use for binary or non-JSON data.
 */
export async function cached<T>(key: string, ttlSec: number, fetcher: () => Promise<T>): Promise<T> {
  const fullKey = PREFIX + key;
  const hit = await redis.get(fullKey).catch(() => null);
  if (hit !== null) {
    try {
      return JSON.parse(hit) as T;
    } catch {
      // corrupt entry — fall through to refetch
    }
  }
  const value = await fetcher();
  // Use SET ... EX so the TTL is set atomically with the value.
  await redis.set(fullKey, JSON.stringify(value), 'EX', ttlSec).catch((err) => {
    console.error('[cache] set failed', fullKey, err.message);
  });
  return value;
}

/** Delete one or more cache keys. */
export async function invalidate(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await redis.del(...keys.map((k) => PREFIX + k)).catch(() => undefined);
}

/** Delete all cache keys matching a pattern (e.g. `server:*:snapshot`). */
export async function invalidatePattern(pattern: string): Promise<void> {
  const stream = redis.scanStream({ match: PREFIX + pattern, count: 100 });
  const batch: string[] = [];
  for await (const keys of stream) {
    for (const k of keys as string[]) batch.push(k);
    if (batch.length >= 100) {
      await redis.del(...batch);
      batch.length = 0;
    }
  }
  if (batch.length > 0) await redis.del(...batch);
}
