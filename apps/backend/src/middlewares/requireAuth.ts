import type { Request, Response, NextFunction } from 'express';
import type { UserRole } from '@repo/types';
import { verifyAccessToken, verifyToken, type JwtClaims } from '@/lib/auth';
import { COOKIE_ACCESS } from '@/lib/cookies';
import { HttpError } from '@/lib/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: JwtClaims;
    }
  }
}

class UnauthorizedError extends HttpError {
  constructor(message = 'não autenticado') {
    super(401, message);
  }
}

class ForbiddenError extends HttpError {
  constructor(message = 'sem permissão') {
    super(403, message);
  }
}

/**
 * Valida o token e popula `req.user`. Aceita 3 fontes, nessa ordem:
 *   1. Cookie sct_access (Fase B, HttpOnly) — preferido
 *   2. Authorization: Bearer <token> (legacy / API keys curl)
 *
 * Access tokens novos (kind:'access') passam por verifyAccessToken.
 * Tokens legados (sem kind) caem no verifyToken pra compat durante
 * a transição.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  // 1. Cookie HttpOnly (preferido, Fase B)
  const cookieToken = req.cookies?.[COOKIE_ACCESS];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    const access = verifyAccessToken(cookieToken);
    if (access) {
      req.user = { uid: access.uid, email: access.email, role: access.role, wid: access.wid };
      next();
      return;
    }
    // cookie presente mas inválido — fall through pra tentar Bearer
  }

  // 2. Authorization Bearer (legacy / curl)
  const auth = req.headers.authorization ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) {
    next(new UnauthorizedError('autenticação ausente'));
    return;
  }
  const claims = verifyToken(m[1]!);
  if (!claims) {
    next(new UnauthorizedError('token inválido ou expirado'));
    return;
  }
  req.user = claims;
  next();
}

/** Requires `role` exactly (or higher in the implicit hierarchy admin > user). */
export function requireRole(role: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (req.user.role === 'admin') {
      next();
      return;
    }
    if (req.user.role === role) {
      next();
      return;
    }
    next(new ForbiddenError());
  };
}
