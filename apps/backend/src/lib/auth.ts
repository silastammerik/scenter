import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@repo/types';

const SECRET = process.env.JWT_SECRET ?? '';

// ── TTLs ─────────────────────────────────────────────────────────────
//
// Legacy "single token" (Bearer/legacy): mantém compat com clients antigos
// que ainda usam Authorization header. Será desligado depois do rollout.
// Default mantém em 1 dia (Fase A já reduziu de 7 → 1).
const TTL_DAYS_LEGACY = Number.parseInt(process.env.JWT_TTL_DAYS ?? '1', 10);

// Fase B — par access + refresh:
//   • access  → 15min, em cookie HttpOnly (sct_access)
//   • refresh → 7 dias, em cookie HttpOnly path-scoped (sct_refresh)
// Refresh tem `jti` único, blacklistável em Redis. Rotação em cada use.
const ACCESS_TTL_MIN = Number.parseInt(process.env.JWT_ACCESS_TTL_MIN ?? '15', 10);
const REFRESH_TTL_DAYS = Number.parseInt(process.env.JWT_REFRESH_TTL_DAYS ?? '7', 10);

if (!SECRET) {
  // Don't crash here — index.ts will report this clearly. Throwing during
  // module load would obscure the real error in stack traces.
  console.warn('[auth] JWT_SECRET vazio — tokens ficam inválidos até configurar');
}

export interface JwtClaims {
  uid: number;
  email: string;
  role: UserRole;
  /** Workspace dono do usuário — usado pra escopar TODA query tenant-aware. */
  wid: number;
}

/** Claims do refresh token. Não dá pra usar como access (kind é checado). */
export interface RefreshClaims extends JwtClaims {
  kind: 'refresh';
  /** ID único do token, alvo da blacklist e da detecção de reuse. */
  jti: string;
}

/** Claims do access token. Tagged pra impedir confusão com refresh. */
export interface AccessClaims extends JwtClaims {
  kind: 'access';
}

const BCRYPT_ROUNDS = 10;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Gera ID único (não-sequencial) pra usar como jti de refresh tokens. */
export function newJti(): string {
  return randomBytes(16).toString('hex');
}

// ── Legacy single token (Bearer) — mantido pra compat durante rollout ─

export function signToken(claims: JwtClaims): string {
  return jwt.sign(claims, SECRET, { expiresIn: `${TTL_DAYS_LEGACY}d` });
}

export function verifyToken(token: string): JwtClaims | null {
  try {
    const decoded = jwt.verify(token, SECRET) as Partial<JwtClaims> & {
      iat?: number;
      exp?: number;
      kind?: string;
    };
    // Aceita tokens legados (sem kind) E access tokens novos.
    // NÃO aceita refresh tokens aqui — esses só passam por verifyRefresh.
    if (decoded.kind === 'refresh') return null;
    if (
      typeof decoded.uid !== 'number' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.role !== 'string'
    ) {
      return null;
    }
    const wid = typeof decoded.wid === 'number' ? decoded.wid : 1;
    return {
      uid: decoded.uid,
      email: decoded.email,
      role: decoded.role as UserRole,
      wid,
    };
  } catch {
    return null;
  }
}

// ── Fase B: access + refresh ─────────────────────────────────────────

export function signAccessToken(claims: JwtClaims): string {
  const payload: AccessClaims = { ...claims, kind: 'access' };
  return jwt.sign(payload, SECRET, { expiresIn: `${ACCESS_TTL_MIN}m` });
}

export function signRefreshToken(claims: JwtClaims, jti: string): string {
  const payload: RefreshClaims = { ...claims, kind: 'refresh', jti };
  return jwt.sign(payload, SECRET, { expiresIn: `${REFRESH_TTL_DAYS}d` });
}

export function verifyAccessToken(token: string): AccessClaims | null {
  try {
    const decoded = jwt.verify(token, SECRET) as Partial<AccessClaims> & {
      iat?: number;
      exp?: number;
    };
    if (decoded.kind !== 'access') return null;
    if (
      typeof decoded.uid !== 'number' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.role !== 'string'
    ) {
      return null;
    }
    const wid = typeof decoded.wid === 'number' ? decoded.wid : 1;
    return {
      uid: decoded.uid,
      email: decoded.email,
      role: decoded.role as UserRole,
      wid,
      kind: 'access',
    };
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token: string): (RefreshClaims & { iat: number; exp: number }) | null {
  try {
    const decoded = jwt.verify(token, SECRET) as Partial<RefreshClaims> & {
      iat?: number;
      exp?: number;
    };
    if (decoded.kind !== 'refresh') return null;
    if (
      typeof decoded.uid !== 'number' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.role !== 'string' ||
      typeof decoded.jti !== 'string' ||
      typeof decoded.iat !== 'number' ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    const wid = typeof decoded.wid === 'number' ? decoded.wid : 1;
    return {
      uid: decoded.uid,
      email: decoded.email,
      role: decoded.role as UserRole,
      wid,
      kind: 'refresh',
      jti: decoded.jti,
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

/** Quantos segundos faltam pro token expirar. Útil pra TTL de blacklist. */
export function remainingSecondsFromExp(exp: number): number {
  const now = Math.floor(Date.now() / 1000);
  return Math.max(0, exp - now);
}

export const AUTH_TTL = {
  accessMinutes: ACCESS_TTL_MIN,
  refreshDays: REFRESH_TTL_DAYS,
  legacyDays: TTL_DAYS_LEGACY,
} as const;

/**
 * Força mínima da senha do admin inicial (bootstrap via env).
 * Mínimo 12 caracteres + maiúscula + número + caractere especial.
 * O index.ts já barra o boot com senha fraca; esta é a defesa em
 * profundidade no próprio bootstrap (chamadas diretas, scripts).
 */
export function isAdminPasswordStrong(pw: string): boolean {
  return (
    pw.length >= 12 &&
    /[A-Z]/.test(pw) &&
    /[0-9]/.test(pw) &&
    /[^A-Za-z0-9]/.test(pw)
  );
}
