/**
 * Limitador de taxa simples, em memória (janela fixa por chave).
 *
 * Serve pra endpoints que disparam chamadas externas a pedido do usuário
 * (ex: testar uma chave de IA). Vale por processo: com mais de uma réplica
 * do backend o limite efetivo é multiplicado pelo número de réplicas.
 */
export interface RateLimitResult {
  allowed: boolean;
  /** Segundos até a janela atual acabar (0 quando liberado). */
  retryAfterSec: number;
}

export interface RateLimiter {
  hit(key: string): RateLimitResult;
}

export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  now?: () => number;
}): RateLimiter {
  const now = opts.now ?? Date.now;
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return {
    hit(key: string): RateLimitResult {
      const at = now();
      // Limpeza oportunista pra o Map não crescer sem limite.
      if (buckets.size > 5000) {
        for (const [k, b] of buckets) if (b.resetAt <= at) buckets.delete(k);
      }
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= at) {
        bucket = { count: 0, resetAt: at + opts.windowMs };
        buckets.set(key, bucket);
      }
      if (bucket.count >= opts.max) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - at) / 1000)) };
      }
      bucket.count += 1;
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}
