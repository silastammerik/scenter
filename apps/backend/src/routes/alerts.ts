/**
 * Rotas de leitura de alertas (read-only nessa v1).
 *
 * GET /api/alerts                 → todos os alertas ativos, todos os servers
 * GET /api/alerts?includeResolved → inclui histórico (limit recente)
 * GET /api/servers/:id/alerts     → vive em servers.ts (escopo do server)
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { requireFeature } from '@/middlewares/requireFeature';
import { toAlertDTO } from '@/lib/alerts';
import { workspaceId } from '@/lib/tenant';

const router = Router();
router.use(requireAuth);
router.use(requireFeature('alerts.read', { serverParam: null }));

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const includeResolved = req.query.includeResolved === '1';
    const rows = await prisma.alert.findMany({
      where: { workspaceId: wid, ...(includeResolved ? {} : { resolvedAt: null }) },
      orderBy: [{ resolvedAt: 'asc' }, { triggeredAt: 'desc' }],
      take: includeResolved ? 200 : 500,
      include: { server: { select: { label: true, publicId: true } } },
    });
    res.json(rows.map(toAlertDTO));
  } catch (err) {
    next(err);
  }
});

export default router;
