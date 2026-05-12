import type { Request, Response, NextFunction } from 'express';
import type { UserRole } from '@repo/types';
import { verifyToken, type JwtClaims } from '@/lib/auth';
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
 * Validates the `Authorization: Bearer <token>` header and populates
 * `req.user`. Use on routes that require a logged-in user.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const auth = req.headers.authorization ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) {
    next(new UnauthorizedError('header Authorization ausente ou mal-formado'));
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
