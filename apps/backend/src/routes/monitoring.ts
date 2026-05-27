/**
 * Visão consolidada de monitoramento — agrega o estado mais recente de
 * todos os probes de proxy do workspace. Substitui a necessidade de
 * abrir cada servidor pra ver se está respondendo.
 *
 * Estatísticas computadas em SQL bruto pra evitar N+1: 1 query devolve
 * server + last probe + counts/avg de janelas configuráveis.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '@/lib/prisma';
import { requireFeature } from '@/middlewares/requireFeature';
import { workspaceId } from '@/lib/tenant';

const router = Router();
router.use(requireFeature('monitoring.probes', { serverParam: null }));

/** Janela em ms pra considerar o agent "online". Espelha o valor usado
 *  na rota /api/servers — mantém UX consistente. */
const AGENT_ONLINE_THRESHOLD_MS = 3 * 60_000;

interface ConsolidatedRow {
  serverPublicId: string;
  serverLabel: string;
  serverHostname: string;
  probePublicId: string;
  probeName: string;
  probeTarget: string;
  probeEnabled: boolean;
  lastRunAt: string | null;
  lastLatencyMs: number | null;
  lastStatus: number | null;
  lastOk: boolean | null;
  lastError: string | null;
  /** Histórico curto pro sparkline. Últimos N pontos. */
  recentPoints: Array<{ at: string; latencyMs: number | null; ok: boolean }>;
  /** Estatísticas na janela (windowMin do query param). */
  windowMin: number;
  windowTotal: number;
  windowOk: number;
  windowAvgLatencyMs: number | null;
  windowP95LatencyMs: number | null;
  /**
   * Estado do agent no mesmo servidor — permite ao frontend
   * contextualizar probe falho: ICMP pode estar bloqueado por firewall
   * mesmo com agent reportando normal. `agentOnline=true` + `lastOk=false`
   * = degradar severidade pra "aviso" em vez de "falha".
   */
  agentInstalled: boolean;
  agentOnline: boolean;
  agentLastSeenAt: string | null;
}

/**
 * GET /api/monitoring/proxy-probes?windowMin=1440&sparkPoints=60
 *
 * Retorna 1 linha por probe ativo. Default window 24h, 60 pontos
 * pro sparkline (≈24min granularidade).
 */
router.get('/proxy-probes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const windowMin = Math.max(
      5,
      Math.min(10080, Number.parseInt(String(req.query.windowMin ?? '1440'), 10) || 1440),
    );
    const sparkPoints = Math.max(
      10,
      Math.min(200, Number.parseInt(String(req.query.sparkPoints ?? '60'), 10) || 60),
    );

    const probes = await prisma.scheduledProxyProbe.findMany({
      where: { workspaceId: wid },
      include: {
        server: {
          select: {
            publicId: true,
            label: true,
            hostname: true,
            agentToken: true,
            agentLastSeen: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (probes.length === 0) {
      res.json({ rows: [], windowMin });
      return;
    }

    const since = new Date(Date.now() - windowMin * 60_000);
    const probeIds = probes.map((p) => p.id);

    // Stats agregadas por probe na janela. Faço em JS (1 SELECT amplo +
    // group local) pra simplicidade — probes raramente passa de 100 e
    // resultados em janela 24h ficam ~1440 linhas por probe, gerenciável.
    // Se virar gargalo, migro pra raw SQL com PERCENTILE_CONT.
    const allResults = await prisma.proxyProbeResult.findMany({
      where: { probeId: { in: probeIds }, at: { gte: since } },
      select: { probeId: true, ok: true, latencyMs: true },
    });
    interface StatAgg {
      total: number;
      okCount: number;
      lats: number[];
    }
    const statsMap = new Map<number, StatAgg>();
    for (const r of allResults) {
      let s = statsMap.get(r.probeId);
      if (!s) {
        s = { total: 0, okCount: 0, lats: [] };
        statsMap.set(r.probeId, s);
      }
      s.total++;
      if (r.ok) s.okCount++;
      if (r.latencyMs != null) s.lats.push(r.latencyMs);
    }
    function pickStat(pid: number): {
      total: number;
      okCount: number;
      avg: number | null;
      p95: number | null;
    } {
      const s = statsMap.get(pid);
      if (!s) return { total: 0, okCount: 0, avg: null, p95: null };
      const avg = s.lats.length
        ? s.lats.reduce((a, b) => a + b, 0) / s.lats.length
        : null;
      const sorted = [...s.lats].sort((a, b) => a - b);
      const p95 = sorted.length
        ? (sorted[Math.floor(0.95 * (sorted.length - 1))] ?? null)
        : null;
      return { total: s.total, okCount: s.okCount, avg, p95 };
    }

    // Sparkline: últimos N pontos por probe. Buscamos de uma vez e
    // agrupamos em JS — é só `sparkPoints × probes.length` linhas.
    const allRecent = await prisma.proxyProbeResult.findMany({
      where: { probeId: { in: probeIds } },
      orderBy: { at: 'desc' },
      take: sparkPoints * probes.length,
      select: { probeId: true, at: true, latencyMs: true, ok: true },
    });
    const sparkByProbe = new Map<
      number,
      Array<{ at: string; latencyMs: number | null; ok: boolean }>
    >();
    for (const r of allRecent) {
      if (!sparkByProbe.has(r.probeId)) sparkByProbe.set(r.probeId, []);
      const arr = sparkByProbe.get(r.probeId)!;
      if (arr.length < sparkPoints) {
        arr.push({ at: r.at.toISOString(), latencyMs: r.latencyMs, ok: r.ok });
      }
    }
    // Inverte (do mais antigo pro mais novo) — pronto pra LineChart.
    for (const [, arr] of sparkByProbe) arr.reverse();

    const nowMs = Date.now();
    const rows: ConsolidatedRow[] = probes.map((p) => {
      const s = pickStat(p.id);
      const agentInstalled = !!p.server.agentToken;
      const agentLastSeen = p.server.agentLastSeen;
      const agentOnline =
        !!agentLastSeen && nowMs - agentLastSeen.getTime() < AGENT_ONLINE_THRESHOLD_MS;
      return {
        serverPublicId: p.server.publicId,
        serverLabel: p.server.label,
        serverHostname: p.server.hostname,
        probePublicId: p.publicId,
        probeName: p.name,
        probeTarget: p.target,
        probeEnabled: p.enabled,
        lastRunAt: p.lastRunAt ? p.lastRunAt.toISOString() : null,
        lastLatencyMs: p.lastLatencyMs,
        lastStatus: p.lastStatus,
        lastOk: p.lastOk,
        lastError: p.lastError,
        recentPoints: sparkByProbe.get(p.id) ?? [],
        windowMin,
        windowTotal: s.total,
        windowOk: s.okCount,
        windowAvgLatencyMs: s.avg != null ? Math.round(s.avg) : null,
        windowP95LatencyMs: s.p95 != null ? Math.round(s.p95) : null,
        agentInstalled,
        agentOnline,
        agentLastSeenAt: agentLastSeen ? agentLastSeen.toISOString() : null,
      };
    });

    res.json({ rows, windowMin, sparkPoints });
  } catch (err) {
    next(err);
  }
});

// ─── Resources (CPU / RAM / Disk / Network) consolidado ───────────────

/**
 * Estrutura de filesystem dentro do `filesystemsJson` do Snapshot.
 * Espelha o que o agent envia.
 */
interface FsRow {
  mount?: string;
  totalKB?: number;
  usedKB?: number;
}

/**
 * Estrutura de network interface dentro do `interfacesJson` do Snapshot.
 * `rxBytes` / `txBytes` são contadores cumulativos do kernel.
 */
interface NetIfRow {
  name?: string;
  rxBytes?: number;
  txBytes?: number;
}

interface ResourcePoint {
  at: string;
  /** % uso de CPU. */
  cpuPct: number | null;
  /** % uso de RAM (used / total). */
  ramPct: number | null;
  /** % uso do filesystem com maior `totalKB` (escolha conservadora —
   *  reporta o pior caso por server). */
  diskMaxPct: number | null;
  /** Taxa de RX em bytes/seg (delta entre snapshots). null pro 1º ponto. */
  netRxBps: number | null;
  /** Taxa de TX em bytes/seg (delta entre snapshots). null pro 1º ponto. */
  netTxBps: number | null;
}

interface ResourceRow {
  serverPublicId: string;
  serverLabel: string;
  serverHostname: string;
  agentInstalled: boolean;
  agentOnline: boolean;
  agentLastSeenAt: string | null;
  current: {
    cpuPct: number | null;
    cpuCores: number | null;
    ramPct: number | null;
    ramTotalKB: number | null;
    ramUsedKB: number | null;
    diskMaxPct: number | null;
    diskMaxMount: string | null;
    netRxBps: number | null;
    netTxBps: number | null;
    loadAvg1: number | null;
    uptimeSec: number | null;
  };
  /** Histórico curto pra sparklines (oldest → newest). */
  points: ResourcePoint[];
}

/** Soma RX/TX de todas as interfaces (excluindo loopback) pra ter um
 *  total de tráfego do servidor. */
function sumNetCounters(ifaces: NetIfRow[] | null): { rx: number | null; tx: number | null } {
  if (!ifaces || ifaces.length === 0) return { rx: null, tx: null };
  let rx = 0;
  let tx = 0;
  let any = false;
  for (const i of ifaces) {
    if (!i.name || i.name === 'lo') continue;
    if (typeof i.rxBytes === 'number') {
      rx += i.rxBytes;
      any = true;
    }
    if (typeof i.txBytes === 'number') {
      tx += i.txBytes;
    }
  }
  return any ? { rx, tx } : { rx: null, tx: null };
}

/** Escolhe o filesystem com maior totalKB (consistente com pickMainFs no
 *  frontend) e devolve % uso + ponto de montagem. */
function pickWorstDisk(fs: FsRow[] | null): { pct: number | null; mount: string | null } {
  if (!fs || fs.length === 0) return { pct: null, mount: null };
  // Estratégia: reporta o filesystem com MAIOR uso% — útil pra monitoring
  // ("qual mount está perto de encher?"). Diferente do home que prioriza /.
  let worst: { pct: number; mount: string } | null = null;
  for (const f of fs) {
    if (typeof f.totalKB !== 'number' || f.totalKB <= 0) continue;
    if (typeof f.usedKB !== 'number') continue;
    const pct = (f.usedKB / f.totalKB) * 100;
    if (!worst || pct > worst.pct) {
      worst = { pct, mount: f.mount ?? '?' };
    }
  }
  return worst ? { pct: worst.pct, mount: worst.mount } : { pct: null, mount: null };
}

router.get('/resources', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const windowMin = Math.max(
      15,
      Math.min(1440, Number.parseInt(String(req.query.windowMin ?? '60'), 10) || 60),
    );

    const servers = await prisma.server.findMany({
      where: { workspaceId: wid },
      select: {
        id: true,
        publicId: true,
        label: true,
        hostname: true,
        agentToken: true,
        agentLastSeen: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    if (servers.length === 0) {
      res.json({ rows: [], windowMin });
      return;
    }

    const since = new Date(Date.now() - windowMin * 60_000);
    const serverIds = servers.map((s) => s.id);
    // 1 query pra todos os snapshots da janela; ordenamos por server+collectedAt.
    // Cap em 60 pontos por server pra evitar payload gigante (agent default
    // é 1/min, então 60 pontos = 1h. Em janelas maiores fazemos downsample
    // simples — pega só os mais recentes 60 mesmo).
    const snaps = await prisma.snapshot.findMany({
      where: { serverId: { in: serverIds }, collectedAt: { gte: since } },
      orderBy: [{ serverId: 'asc' }, { collectedAt: 'asc' }],
      select: {
        serverId: true,
        collectedAt: true,
        cpuPct: true,
        cpuCores: true,
        ramTotalKB: true,
        ramUsedKB: true,
        loadAvg1: true,
        uptimeSec: true,
        filesystemsJson: true,
        interfacesJson: true,
      },
    });

    const snapsByServer = new Map<number, typeof snaps>();
    for (const s of snaps) {
      const arr = snapsByServer.get(s.serverId) ?? [];
      arr.push(s);
      snapsByServer.set(s.serverId, arr);
    }

    const nowMs = Date.now();
    const AGENT_ONLINE_THRESHOLD_MS_LOCAL = AGENT_ONLINE_THRESHOLD_MS;

    const rows: ResourceRow[] = servers.map((srv) => {
      const list = snapsByServer.get(srv.id) ?? [];
      // Downsample: se temos > 60 pontos, fica com os 60 mais recentes
      // (já estão sorted asc pelo collectedAt).
      const trimmed = list.length > 60 ? list.slice(list.length - 60) : list;

      const points: ResourcePoint[] = [];
      let prev: { ms: number; rx: number | null; tx: number | null } | null = null;
      for (const s of trimmed) {
        const ms = s.collectedAt.getTime();
        let fs: FsRow[] | null = null;
        let ifaces: NetIfRow[] | null = null;
        try {
          fs = s.filesystemsJson ? (JSON.parse(s.filesystemsJson) as FsRow[]) : null;
        } catch {
          fs = null;
        }
        try {
          ifaces = s.interfacesJson ? (JSON.parse(s.interfacesJson) as NetIfRow[]) : null;
        } catch {
          ifaces = null;
        }
        const ramPct =
          s.ramTotalKB && s.ramUsedKB != null && s.ramTotalKB > 0
            ? (s.ramUsedKB / s.ramTotalKB) * 100
            : null;
        const { pct: diskMaxPct } = pickWorstDisk(fs);
        const net = sumNetCounters(ifaces);
        let netRxBps: number | null = null;
        let netTxBps: number | null = null;
        if (prev && net.rx != null && prev.rx != null) {
          const dt = (ms - prev.ms) / 1000;
          if (dt > 0 && net.rx >= prev.rx) {
            netRxBps = (net.rx - prev.rx) / dt;
          }
        }
        if (prev && net.tx != null && prev.tx != null) {
          const dt = (ms - prev.ms) / 1000;
          if (dt > 0 && net.tx >= prev.tx) {
            netTxBps = (net.tx - prev.tx) / dt;
          }
        }
        prev = { ms, rx: net.rx, tx: net.tx };
        points.push({
          at: s.collectedAt.toISOString(),
          cpuPct: s.cpuPct ?? null,
          ramPct,
          diskMaxPct,
          netRxBps,
          netTxBps,
        });
      }

      const latest = trimmed[trimmed.length - 1];
      let curFs: FsRow[] | null = null;
      try {
        curFs = latest?.filesystemsJson ? (JSON.parse(latest.filesystemsJson) as FsRow[]) : null;
      } catch {
        curFs = null;
      }
      const { pct: curDiskPct, mount: curDiskMount } = pickWorstDisk(curFs);
      const curRamPct =
        latest?.ramTotalKB && latest?.ramUsedKB != null && latest.ramTotalKB > 0
          ? (latest.ramUsedKB / latest.ramTotalKB) * 100
          : null;
      // Pontos mais recentes (já têm rate calculado) dão a taxa "agora".
      const latestPoint = points[points.length - 1];

      const agentInstalled = !!srv.agentToken;
      const agentLastSeen = srv.agentLastSeen;
      const agentOnline =
        !!agentLastSeen && nowMs - agentLastSeen.getTime() < AGENT_ONLINE_THRESHOLD_MS_LOCAL;

      return {
        serverPublicId: srv.publicId,
        serverLabel: srv.label,
        serverHostname: srv.hostname,
        agentInstalled,
        agentOnline,
        agentLastSeenAt: agentLastSeen ? agentLastSeen.toISOString() : null,
        current: {
          cpuPct: latest?.cpuPct ?? null,
          cpuCores: latest?.cpuCores ?? null,
          ramPct: curRamPct,
          ramTotalKB: latest?.ramTotalKB ?? null,
          ramUsedKB: latest?.ramUsedKB ?? null,
          diskMaxPct: curDiskPct,
          diskMaxMount: curDiskMount,
          netRxBps: latestPoint?.netRxBps ?? null,
          netTxBps: latestPoint?.netTxBps ?? null,
          loadAvg1: latest?.loadAvg1 ?? null,
          uptimeSec: latest?.uptimeSec ?? null,
        },
        points,
      };
    });

    res.json({ rows, windowMin });
  } catch (err) {
    next(err);
  }
});

export default router;
