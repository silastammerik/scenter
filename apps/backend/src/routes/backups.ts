/**
 * API de backups — matriz consolidada (heatmap) + runs/destinations.
 * Hoje só cobre cPanel; Plesk e external entram quando os adapters
 * estiverem prontos.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '@/lib/prisma';
import { requireFeature } from '@/middlewares/requireFeature';
import { workspaceId } from '@/lib/tenant';
import type {
  BackupMatrixResponse,
  BackupMatrixRow,
  BackupRunDTO,
  BackupSource,
  BackupStatus,
} from '@repo/types';

const router = Router();
router.use(requireFeature('backups.read', { serverParam: null }));

function toYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * GET /api/backups/matrix?days=7
 * Devolve 1 linha por servidor com `cells[]` paralelo a `days[]`.
 * Pra ranking visual da página /backups.
 */
router.get('/matrix', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const days = Math.max(1, Math.min(30, Number(req.query.days ?? 7)));

    // Gera lista de dias (mais antigo → mais novo) em UTC.
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const dayDates: Date[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setUTCDate(today.getUTCDate() - i);
      dayDates.push(d);
    }
    const dayStrs = dayDates.map(toYmd);

    const sinceDate = dayDates[0]!;
    const servers = await prisma.server.findMany({
      where: { workspaceId: wid },
      select: { id: true, publicId: true, label: true, hostname: true },
      orderBy: { createdAt: 'asc' },
    });
    if (servers.length === 0) {
      const empty: BackupMatrixResponse = { days: dayStrs, rows: [] };
      res.json(empty);
      return;
    }

    const serverIds = servers.map((s) => s.id);

    const runs = await prisma.backupRun.findMany({
      where: {
        workspaceId: wid,
        serverId: { in: serverIds },
        runDate: { gte: sinceDate },
      },
      select: {
        serverId: true,
        source: true,
        status: true,
        runDate: true,
        sizeBytes: true,
        itemsCount: true,
      },
    });

    // Mapa serverId → ymd → status
    const byServer = new Map<number, Map<string, { status: string; source: string }>>();
    for (const r of runs) {
      const ymd = toYmd(r.runDate);
      let m = byServer.get(r.serverId);
      if (!m) {
        m = new Map();
        byServer.set(r.serverId, m);
      }
      // Preferência por source 'cpanel' > 'plesk' > 'external' (ordem
      // ditada pela qualidade da info — cPanel tem dado mais rico).
      const existing = m.get(ymd);
      if (!existing || sourceRank(r.source) < sourceRank(existing.source)) {
        m.set(ymd, { status: r.status, source: r.source });
      }
    }

    // Last run + destinations count por server.
    const lastRuns = await prisma.backupRun.findMany({
      where: { workspaceId: wid, serverId: { in: serverIds } },
      orderBy: { runDate: 'desc' },
      take: serverIds.length * 5, // pega N mais recentes; dedup no JS
      select: {
        serverId: true,
        status: true,
        runDate: true,
        sizeBytes: true,
        itemsCount: true,
        source: true,
      },
    });
    const lastByServer = new Map<number, (typeof lastRuns)[number]>();
    for (const r of lastRuns) {
      if (!lastByServer.has(r.serverId)) lastByServer.set(r.serverId, r);
    }
    const destCounts = await prisma.backupDestination.groupBy({
      by: ['serverId'],
      where: { workspaceId: wid, serverId: { in: serverIds }, enabled: true },
      _count: { _all: true },
    });
    const destByServer = new Map<number, number>();
    for (const d of destCounts) destByServer.set(d.serverId, d._count._all);

    const rows: BackupMatrixRow[] = servers.map((s) => {
      const m = byServer.get(s.id);
      const last = lastByServer.get(s.id);
      return {
        serverId: s.publicId,
        serverLabel: s.label,
        serverHostname: s.hostname,
        source: last ? (last.source as BackupSource) : null,
        cells: dayStrs.map((ymd) => {
          const cell = m?.get(ymd);
          return cell ? (cell.status as BackupStatus) : null;
        }),
        lastStatus: last ? (last.status as BackupStatus) : null,
        lastRunDate: last ? toYmd(last.runDate) : null,
        lastSizeBytes: last?.sizeBytes != null ? Number(last.sizeBytes) : null,
        lastItemsCount: last?.itemsCount ?? null,
        destinationsCount: destByServer.get(s.id) ?? 0,
      };
    });

    const resp: BackupMatrixResponse = { days: dayStrs, rows };
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

function sourceRank(s: string): number {
  // Ordem de preferência quando o mesmo dia tem dado de múltiplas fontes:
  // JetBackup vence cPanel (info mais rica + retention nas bordas).
  if (s === 'jetbackup') return 0;
  if (s === 'cpanel') return 1;
  if (s === 'plesk') return 2;
  return 3;
}

/**
 * GET /api/backups/runs?serverId=cuid&limit=30
 * Histórico de runs (mais recente primeiro). Drill-down do server detail.
 */
router.get('/runs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 30)));
    const serverPublicId = typeof req.query.serverId === 'string' ? req.query.serverId : null;

    let serverIdFilter: number | undefined;
    let serverLookup = new Map<number, string>();
    if (serverPublicId) {
      const s = await prisma.server.findFirst({
        where: { publicId: serverPublicId, workspaceId: wid },
        select: { id: true, label: true },
      });
      if (!s) {
        res.json([]);
        return;
      }
      serverIdFilter = s.id;
      serverLookup.set(s.id, s.label);
    } else {
      const all = await prisma.server.findMany({
        where: { workspaceId: wid },
        select: { id: true, label: true },
      });
      for (const a of all) serverLookup.set(a.id, a.label);
    }

    const rows = await prisma.backupRun.findMany({
      where: { workspaceId: wid, ...(serverIdFilter ? { serverId: serverIdFilter } : {}) },
      orderBy: { runDate: 'desc' },
      take: limit,
      include: { server: { select: { publicId: true, label: true } } },
    });

    const out: BackupRunDTO[] = rows.map((r) => ({
      id: r.publicId,
      serverId: r.server.publicId,
      serverLabel: r.server.label,
      source: r.source as BackupSource,
      status: r.status as BackupStatus,
      runDate: r.runDate.toISOString(),
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      sizeBytes: r.sizeBytes != null ? Number(r.sizeBytes) : null,
      itemsCount: r.itemsCount,
      failedCount: r.failedCount,
      failedItems: r.failedItemsJson ? safeParseArray(r.failedItemsJson) : null,
      errorSummary: r.errorSummary,
    }));
    res.json(out);
  } catch (err) {
    next(err);
  }
});

function safeParseArray(s: string): string[] | null {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

export default router;
