import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@repo/types';

const SECRET = process.env.JWT_SECRET ?? '';
const TTL_DAYS = Number.parseInt(process.env.JWT_TTL_DAYS ?? '7', 10);

if (!SECRET) {
  // Don't crash here — index.ts will report this clearly. Throwing during
  // module load would obscure the real error in stack traces.
  console.warn('[auth] JWT_SECRET vazio — tokens ficam inválidos até configurar');
}

export interface JwtClaims {
  uid: number;
  email: string;
  role: UserRole;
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
    if (typeof decoded.uid !== 'number' || typeof decoded.email !== 'string' || typeof decoded.role !== 'string') {
      return null;
    }
    return { uid: decoded.uid, email: decoded.email, role: decoded.role as UserRole };
  } catch {
    return null;
  }
}
