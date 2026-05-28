import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@repo/types';

const SECRET = process.env.JWT_SECRET ?? '';
// TTL curto por padrão (1 dia). Antes era 7d — reduzido pra limitar janela
// de exposição em caso de token vazado. Override via JWT_TTL_DAYS no .env
// se precisar (ex: dev pode setar 7 pra não relogar toda hora).
const TTL_DAYS = Number.parseInt(process.env.JWT_TTL_DAYS ?? '1', 10);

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

const BCRYPT_ROUNDS = 10;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signToken(claims: JwtClaims): string {
  return jwt.sign(claims, SECRET, { expiresIn: `${TTL_DAYS}d` });
}

export function verifyToken(token: string): JwtClaims | null {
  try {
    const decoded = jwt.verify(token, SECRET) as Partial<JwtClaims> & { iat?: number; exp?: number };
    if (
      typeof decoded.uid !== 'number' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.role !== 'string'
    ) {
      return null;
    }
    // wid pode estar ausente em tokens emitidos antes do multi-tenant. Cai
    // pro workspace default (1) — válido enquanto só existe um.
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
