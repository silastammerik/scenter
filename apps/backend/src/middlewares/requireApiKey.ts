import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { HttpError } from '@/lib/errors';
import { t } from '@/lib/i18n';

class UnauthorizedError extends HttpError {
  constructor(message = t('backend-api:api_keys.invalid')) {
    super(401, message);
  }
}

export function hashApiKey(key: string): string {
  return crypto.createHash('sha256').update(key, 'utf8').digest('hex');
}

/**
 * Gera uma key nova: `sk_<24 chars random base32>`. Prefixo fixo facilita
 * grep em logs e detecção de leak. Retorna a key em claro + o hash pra
 * persistir.
 */
export function generateApiKey(): { key: string; hash: string; prefix: string } {
  const raw = crypto.randomBytes(24).toString('base64url').replace(/[-_]/g, '').slice(0, 32);
  const key = `sk_${raw}`;
  return { key, hash: hashApiKey(key), prefix: key.slice(0, 8) };
}

/**
 * Aceita `X-API-Key: sk_...` OU `Authorization: Bearer sk_...`. Popula
 * `req.user` com claims compatíveis com requireAuth pra que helpers como
 * `workspaceId(req)` funcionem sem mudança.
 */
export async function requireApiKey(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const headerKey = req.headers['x-api-key'];
    let raw: string | null = null;
    if (typeof headerKey === 'string' && headerKey.startsWith('sk_')) {
      raw = headerKey;
    } else {
      const auth = req.headers.authorization ?? '';
      const m = /^Bearer\s+(sk_[A-Za-z0-9]+)\s*$/i.exec(auth);
      if (m) raw = m[1]!;
    }
    if (!raw) {
      next(new UnauthorizedError(t('backend-api:api_keys.header_missing')));
      return;
    }
    const row = await prisma.apiKey.findUnique({ where: { keyHash: hashApiKey(raw) } });
    if (!row || row.revokedAt) {
      next(new UnauthorizedError());
      return;
    }
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
      next(new UnauthorizedError(t('backend-api:api_keys.expired')));
      return;
    }
    // Best-effort: atualiza lastUsedAt sem bloquear (fire-and-forget).
    void prisma.apiKey
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});

    req.user = {
      uid: row.createdByUserId ?? 0,
      email: `apikey:${row.publicId}`,
      role: (row.role === 'admin' ? 'admin' : 'user') as 'admin' | 'user',
      wid: row.workspaceId,
    };
    next();
  } catch (err) {
    next(err);
  }
}
