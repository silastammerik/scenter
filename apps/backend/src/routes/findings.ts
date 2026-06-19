/**
 * Rotas de SecurityFinding workspace-scoped.
 *
 *   GET /api/findings/summary  → counts agregados — LIBERADO pra qualquer
 *                                plano (é o teaser do Free); só números,
 *                                sem CVE id / package / servidor
 *   GET /api/findings/history  → sparkline (gated por `security.read`)
 *   GET /api/findings          → listagem detalhada (gated por `security.read`)
 *
 * Admin global usa `/api/admin/findings` (não tem filtro de workspace).
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { requireFeature } from '@/middlewares/requireFeature';
import { workspaceId } from '@/lib/tenant';

const router = Router();
router.use(requireAuth);

// `/summary` fica LIBERADO pra qualquer plano (inclusive Free): devolve só
// números agregados, sem detalhe acionável. É a isca do teaser de segurança.
// As rotas que expõem DETALHE (`/history`, `/`) seguem em `security.read`.
router.get('/summary', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const [total, bySev, kev] = await Promise.all([
      prisma.securityFinding.count({ where: { workspaceId: wid, status: 'open' } }),
      prisma.securityFinding.groupBy({
        by: ['severity'],
        where: { workspaceId: wid, status: 'open' },
        _count: { _all: true },
      }),
      prisma.securityFinding.count({
        where: { workspaceId: wid, status: 'open', inCisaKev: true },
      }),
    ]);
    const counts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
    for (const g of bySev) {
      const key = (g.severity ?? 'unknown') as keyof typeof counts;
      counts[key] = (counts[key] ?? 0) + g._count._all;
    }
    res.json({ total, kev, bySeverity: counts });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/findings/history?hours=24&severities=critical,high
 *
 * Retorna N buckets horários com a contagem de findings open em cada
 * ponto do tempo. "Open at hour H" = `firstSeenAt <= H` AND
 * (`resolvedAt IS NULL` OR `resolvedAt > H`). Filtro de severidade
 * espelha o do KPI da home pra sparkline e número casarem.
 *
 * Usado pelo sparkline do KPI "CVEs pendentes" no dashboard.
 */
router.get('/history', requireFeature('security.read', { serverParam: null }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const hours = Math.max(
      6,
      Math.min(168, Number.parseInt(String(req.query.hours ?? '24'), 10) || 24),
    );
    const rawSev = String(req.query.severities ?? '').trim();
    const allowed: ReadonlyArray<'critical' | 'high' | 'medium' | 'low'> = [
      'critical',
      'high',
      'medium',
      'low',
    ];
    const sevFilter: Array<'critical' | 'high' | 'medium' | 'low'> = rawSev
      ? rawSev
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter((s): s is 'critical' | 'high' | 'medium' | 'low' =>
            (allowed as readonly string[]).includes(s),
          )
      : [...allowed];

    // Pegamos todos os findings relevantes (open agora OU resolvidos
    // dentro da janela). Cobre o suficiente pra reconstruir o histórico
    // sem precisar de tabela de snapshots horários.
    const windowStart = new Date(Date.now() - hours * 60 * 60_000);
    const findings = await prisma.securityFinding.findMany({
      where: {
        workspaceId: wid,
        severity: { in: sevFilter },
        OR: [{ status: 'open' }, { resolvedAt: { gte: windowStart } }],
      },
      select: { firstSeenAt: true, resolvedAt: true },
    });

    // Gera buckets de 1h alinhados ao topo da hora atual (mais consistente
    // que slots arbitrários — múltiplas requisições caem nos mesmos
    // pontos, agradável pra cache de browser).
    const nowMs = Date.now();
    const bucketMs = 60 * 60_000;
    const alignedNow = Math.floor(nowMs / bucketMs) * bucketMs;
    const points: Array<{ at: string; openCount: number }> = [];
    for (let i = hours - 1; i >= 0; i--) {
      const bucketEnd = new Date(alignedNow - i * bucketMs);
      let count = 0;
      for (const f of findings) {
        if (f.firstSeenAt.getTime() > bucketEnd.getTime()) continue;
        if (f.resolvedAt && f.resolvedAt.getTime() <= bucketEnd.getTime()) continue;
        count++;
      }
      points.push({ at: bucketEnd.toISOString(), openCount: count });
    }

    res.json({ hours, severities: sevFilter, points });
  } catch (err) {
    next(err);
  }
});

router.get('/', requireFeature('security.read', { serverParam: null }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const limit = Math.max(1, Math.min(500, parseInt(String(req.query.limit ?? '100'), 10) || 100));
    const status =
      typeof req.query.status === 'string' && ['open', 'resolved', 'ignored'].includes(req.query.status)
        ? req.query.status
        : 'open';
    const kevOnly = req.query.kevOnly === '1';
    const rows = await prisma.securityFinding.findMany({
      where: {
        workspaceId: wid,
        status,
        ...(kevOnly ? { inCisaKev: true } : {}),
      },
      include: { server: { select: { label: true, hostname: true, publicId: true } } },
      orderBy: [{ inCisaKev: 'desc' }, { cvss3Score: 'desc' }, { lastSeenAt: 'desc' }],
      take: limit,
    });
    res.json(
      rows.map((r) => ({
        publicId: r.publicId,
        server: r.server,
        cveId: r.cveId,
        severity: r.severity,
        cvss3Score: r.cvss3Score,
        inCisaKev: r.inCisaKev,
        packageName: r.packageName,
        installedVersion: r.installedVersion,
        fixedVersion: r.fixedVersion,
        advisorySource: r.advisorySource,
        advisoryId: r.advisoryId,
        status: r.status,
        firstSeenAt: r.firstSeenAt.toISOString(),
        lastSeenAt: r.lastSeenAt.toISOString(),
        resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      })),
    );
  } catch (err) {
    next(err);
  }
});

export default router;
