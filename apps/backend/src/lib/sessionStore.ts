// sessionStore — controle server-side de sessões para refresh tokens.
//
// Por que existe: JWT puro é stateless. Logout não invalida nada. Para
// segurança real precisamos de duas listas no Redis:
//
//   1. Blacklist por jti — quando um refresh token é usado ou revogado,
//      seu jti vai pra cá com TTL = lifetime restante. Próxima tentativa
//      com mesmo jti é rejeitada.
//
//   2. Cutoff por user — timestamp da última revogação total. Qualquer
//      refresh com `iat < cutoff` é rejeitado. Usado quando detectamos
//      reuse (compromise) ou quando user faz "logout everywhere".
//
// Keys:
//   sct:auth:bl:<jti>      → "1" (presença basta) · TTL = exp - now
//   sct:auth:cutoff:<uid>  → epoch seconds         · TTL = max refresh life

import { redis } from '@/lib/redis';
import { AUTH_TTL } from '@/lib/auth';

const BL_PREFIX = 'sct:auth:bl:';
const CUTOFF_PREFIX = 'sct:auth:cutoff:';
// Cutoff persiste pelo dobro do refresh TTL pra cobrir relógio sujo + safety.
const CUTOFF_TTL_SECONDS = AUTH_TTL.refreshDays * 24 * 60 * 60 * 2;

/**
 * Marca um jti como queimado (usado ou revogado).
 * `ttlSeconds` = tempo restante do token (exp - now). Após esse tempo,
 * o jti expira do Redis sozinho — não tem o que blacklistar mais.
 */
export async function blacklistJti(jti: string, ttlSeconds: number): Promise<void> {
  if (ttlSeconds <= 0) return;
  await redis.set(BL_PREFIX + jti, '1', 'EX', ttlSeconds);
}

/** Pergunta se um jti está blacklistado. */
export async function isJtiBlacklisted(jti: string): Promise<boolean> {
  const v = await redis.get(BL_PREFIX + jti);
  return v !== null;
}

/**
 * Revoga TODAS as sessões existentes de um usuário (logout-everywhere,
 * detecção de compromisso, troca de senha, etc.).
 *
 * Funciona setando um "cutoff" timestamp: qualquer refresh com `iat`
 * (issued-at) menor que esse cutoff vira inválido na próxima tentativa.
 * Mais barato que iterar tokens existentes — eles morrem na próxima
 * apresentação.
 */
export async function revokeAllUserSessions(userId: number): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await redis.set(CUTOFF_PREFIX + userId, String(now), 'EX', CUTOFF_TTL_SECONDS);
}

/**
 * Retorna o cutoff atual do usuário (epoch seconds), ou null se nunca
 * teve revogação. Usado pra rejeitar refresh tokens emitidos antes.
 */
export async function getUserCutoff(userId: number): Promise<number | null> {
  const v = await redis.get(CUTOFF_PREFIX + userId);
  if (!v) return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}
