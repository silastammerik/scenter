import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { workspaceId } from '@/lib/tenant';
import { ValidationError, NotFoundError } from '@/lib/errors';
import { generateApiKey } from '@/middlewares/requireApiKey';
import { t } from '@/lib/i18n';

const router = Router();

const createSchema = z.object({
  name: z.string().min(1).max(80),
  role: z.enum(['user', 'admin']).optional(),
  expiresInDays: z.coerce.number().int().min(1).max(3650).optional(),
});

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const rows = await prisma.apiKey.findMany({
      where: { workspaceId: wid },
      orderBy: { createdAt: 'desc' },
    });
    res.json(
      rows.map((k) => ({
        id: k.publicId,
        name: k.name,
        prefix: k.prefix,
        role: k.role,
        createdAt: k.createdAt.toISOString(),
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
        expiresAt: k.expiresAt?.toISOString() ?? null,
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const wid = workspaceId(req);
    const { key, hash, prefix } = generateApiKey();
    const expiresAt = parsed.data.expiresInDays
      ? new Date(Date.now() + parsed.data.expiresInDays * 86400_000)
      : null;

    const row = await prisma.apiKey.create({
      data: {
        workspaceId: wid,
        createdByUserId: req.user?.uid ?? null,
        name: parsed.data.name,
        prefix,
        keyHash: hash,
        role: parsed.data.role ?? 'user',
        expiresAt,
      },
    });

    // ATENÇÃO: `key` em claro só sai aqui. Frontend tem que mostrar uma vez
    // só com aviso "copie agora — não vai aparecer de novo".
    res.status(201).json({
      id: row.publicId,
      name: row.name,
      prefix: row.prefix,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      key,
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const wid = workspaceId(req);
    const row = await prisma.apiKey.findFirst({ where: { publicId, workspaceId: wid } });
    if (!row) throw new NotFoundError(t('backend-api:api_keys.not_found'));
    await prisma.apiKey.update({
      where: { id: row.id },
      data: { revokedAt: new Date() },
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
