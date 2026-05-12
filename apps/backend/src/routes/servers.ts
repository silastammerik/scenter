import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type {
  AgentInfoDTO,
  AgentTaskDTO,
  AgentToolName,
  AutoSSLProblem,
  BackupDestination,
  DnsZone,
  HistoryMetric,
  HistoryPoint,
  HistoryResponse,
  HistorySeries,
  Reseller,
  SSLCert,
  ServerAccountSnapshot,
  ServerDTO,
  ServerDetectedPanel,
  ServerDiskstat,
  ServerFilesystem,
  ServerIP,
  ServerInterface,
  ServerMdArray,
  ServerMode,
  ServerPHPVersion,
  ServerProcess,
  ServerService,
  ServerSnapshotDTO,
} from '@repo/types';
import { prisma } from '@/lib/prisma';
import { cached, invalidate } from '@/lib/cache';
import { eventBus } from '@/lib/eventBus';
import { collectServer, probeVersion } from '@/lib/whm';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { generateAgentToken } from '@/routes/agent';

const AGENT_ONLINE_THRESHOLD_MS = 3 * 60_000;

const SUPPORTED_TOOLS: AgentToolName[] = [
  'ping',
  'list_processes',
  'tail_log',
  'plesk_login',
  'package_updates_refresh',
  'package_apply_updates',
];

const router = Router();

// Agent-first: only label + hostname are required. WHM credentials can be
// added later via /api/servers/:id/whm-credentials once the agent detects a
// panel (or never, for non-panel servers).
const createServerSchema = z.object({
  label: z.string().min(1).max(80),
  hostname: z.string().min(3).max(255),
  group: z.string().max(80).nullable().optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  username: z.string().min(1).max(80).optional(),
  apiToken: z.string().min(8).max(512).optional(),
  insecureTLS: z.boolean().optional(),
});

const whmCredentialsSchema = z.object({
  port: z.coerce.number().int().min(1).max(65535).optional(),
  username: z.string().min(1).max(80).optional(),
  apiToken: z.string().min(8).max(512),
  insecureTLS: z.boolean().optional(),
});

interface DbServer {
  id: number;
  label: string;
  hostname: string;
  // Nullable in the agent-first model — populated only when WHM credentials
  // are on file. See addWhmCredentials handler below.
  port: number | null;
  username: string | null;
  apiToken: string | null;
  insecureTLS: boolean;
  group: string | null;
  createdAt: Date;
  lastCheckedAt: Date | null;
  lastError: string | null;
  agentToken: string | null;
  agentLastSeen: Date | null;
  agentVersion: string | null;
}

interface DbSnapshot {
  collectedAt: Date;
  hostname: string | null;
  osRelease: string | null;
  kernel: string | null;
  loadAvg1: number | null;
  loadAvg5: number | null;
  loadAvg15: number | null;
  cpanelVersion: string | null;
  accountsTotal: number | null;
  diskUsedMB: number | null;
  bandwidthMB: number | null;
  accountsJson: string | null;
  servicesJson: string | null;
  ipsJson: string | null;
  phpVersionsJson: string | null;
  cpanelFeaturesCount: number | null;
  errorsJson: string | null;
  // WHM-side enrichments
  backupsJson: string | null;
  certsJson: string | null;
  autosslProblemsJson: string | null;
  resellersJson: string | null;
  mailQueueSize: number | null;
  dnsZonesJson: string | null;
  // OS-side
  ramTotalKB: number | null;
  ramUsedKB: number | null;
  ramCachedKB: number | null;
  swapTotalKB: number | null;
  swapUsedKB: number | null;
  cpuModel: string | null;
  cpuCores: number | null;
  cpuMHz: number | null;
  cpuPct: number | null;
  uptimeSec: number | null;
  fdUsed: number | null;
  fdMax: number | null;
  pingLatencyMs: number | null;
  connCount: number | null;
  sshSessions: number | null;
  filesystemsJson: string | null;
  interfacesJson: string | null;
  processesJson: string | null;
  diskstatsJson: string | null;
  mdadmJson: string | null;
  panelsJson: string | null;
  source: string;
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// Pick the most recent snapshot that has a non-empty value for `field`.
// Used when the same column can be filled by either source — e.g. cPanel data
// can now come from the agent (whmapi1 local) or the external WHM collector,
// and we want whichever ran later.
function pickFresher<T>(
  whmSnap: DbSnapshot | null,
  agentSnap: DbSnapshot | null,
  field: keyof DbSnapshot,
): T | null {
  const candidates: Array<{ ts: number; val: unknown }> = [];
  if (whmSnap && whmSnap[field] != null) candidates.push({ ts: whmSnap.collectedAt.getTime(), val: whmSnap[field] });
  if (agentSnap && agentSnap[field] != null) candidates.push({ ts: agentSnap.collectedAt.getTime(), val: agentSnap[field] });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.ts - a.ts);
  return candidates[0]!.val as T;
}

function pickFresherJson<T>(
  whmSnap: DbSnapshot | null,
  agentSnap: DbSnapshot | null,
  field: keyof DbSnapshot,
  fallback: T,
): T {
  const raw = pickFresher<string>(whmSnap, agentSnap, field);
  return parseJson<T>(raw ?? null, fallback);
}

// Merges the latest WHM snapshot with the latest agent snapshot. Cross-source
// fields (WHM data) prefer whichever snapshot is fresher — agent now collects
// it locally via whmapi1, the external collector is a fallback for servers
// without an agent.
function toServerDTO(s: DbServer, whmSnap: DbSnapshot | null, agentSnap: DbSnapshot | null): ServerDTO {
  let latestSnapshot: ServerSnapshotDTO | null = null;
  if (whmSnap || agentSnap) {
    const latestT = Math.max(
      whmSnap ? whmSnap.collectedAt.getTime() : 0,
      agentSnap ? agentSnap.collectedAt.getTime() : 0,
    );
    const source: ServerSnapshotDTO['source'] = whmSnap && agentSnap ? 'merged' : whmSnap ? 'whm' : 'agent';
    latestSnapshot = {
      collectedAt: new Date(latestT).toISOString(),
      hostname: agentSnap?.hostname ?? whmSnap?.hostname ?? null,
      osRelease: agentSnap?.osRelease ?? null,
      kernel: agentSnap?.kernel ?? null,
      loadAvg1: pickFresher<number>(whmSnap, agentSnap, 'loadAvg1'),
      loadAvg5: pickFresher<number>(whmSnap, agentSnap, 'loadAvg5'),
      loadAvg15: pickFresher<number>(whmSnap, agentSnap, 'loadAvg15'),
      cpanelVersion: pickFresher<string>(whmSnap, agentSnap, 'cpanelVersion'),
      accountsTotal: pickFresher<number>(whmSnap, agentSnap, 'accountsTotal'),
      diskUsedMB: pickFresher<number>(whmSnap, agentSnap, 'diskUsedMB'),
      bandwidthMB: pickFresher<number>(whmSnap, agentSnap, 'bandwidthMB'),
      accounts: pickFresherJson<ServerAccountSnapshot[]>(whmSnap, agentSnap, 'accountsJson', []),
      services: pickFresherJson<ServerService[]>(whmSnap, agentSnap, 'servicesJson', []),
      ips: pickFresherJson<ServerIP[]>(whmSnap, agentSnap, 'ipsJson', []),
      phpVersions: pickFresherJson<ServerPHPVersion[]>(whmSnap, agentSnap, 'phpVersionsJson', []),
      cpanelFeaturesCount: pickFresher<number>(whmSnap, agentSnap, 'cpanelFeaturesCount'),
      errors: parseJson<string[]>(whmSnap?.errorsJson ?? null, []),
      backups: pickFresherJson<BackupDestination[]>(whmSnap, agentSnap, 'backupsJson', []),
      certs: pickFresherJson<SSLCert[]>(whmSnap, agentSnap, 'certsJson', []),
      autosslProblems: pickFresherJson<AutoSSLProblem[]>(whmSnap, agentSnap, 'autosslProblemsJson', []),
      resellers: pickFresherJson<Reseller[]>(whmSnap, agentSnap, 'resellersJson', []),
      mailQueueSize: pickFresher<number>(whmSnap, agentSnap, 'mailQueueSize'),
      dnsZones: pickFresherJson<DnsZone[]>(whmSnap, agentSnap, 'dnsZonesJson', []),
      // OS-side from agent
      ramTotalKB: agentSnap?.ramTotalKB ?? null,
      ramUsedKB: agentSnap?.ramUsedKB ?? null,
      ramCachedKB: agentSnap?.ramCachedKB ?? null,
      swapTotalKB: agentSnap?.swapTotalKB ?? null,
      swapUsedKB: agentSnap?.swapUsedKB ?? null,
      cpuModel: agentSnap?.cpuModel ?? null,
      cpuCores: agentSnap?.cpuCores ?? null,
      cpuMHz: agentSnap?.cpuMHz ?? null,
      cpuPct: agentSnap?.cpuPct ?? null,
      uptimeSec: agentSnap?.uptimeSec ?? null,
      fdUsed: agentSnap?.fdUsed ?? null,
      fdMax: agentSnap?.fdMax ?? null,
      pingLatencyMs: agentSnap?.pingLatencyMs ?? null,
      connCount: agentSnap?.connCount ?? null,
      sshSessions: agentSnap?.sshSessions ?? null,
      filesystems: parseJson<ServerFilesystem[]>(agentSnap?.filesystemsJson ?? null, []),
      interfaces: parseJson<ServerInterface[]>(agentSnap?.interfacesJson ?? null, []),
      processes: parseJson<ServerProcess[]>(agentSnap?.processesJson ?? null, []),
      diskstats: parseJson<ServerDiskstat[]>(agentSnap?.diskstatsJson ?? null, []),
      mdadm: parseJson<ServerMdArray[]>(agentSnap?.mdadmJson ?? null, []),
      panels: parseJson<ServerDetectedPanel[]>(agentSnap?.panelsJson ?? null, []),
      source,
    };
  }

  const agentInfo: AgentInfoDTO = {
    installed: !!s.agentLastSeen,
    online:
      !!s.agentLastSeen && Date.now() - s.agentLastSeen.getTime() < AGENT_ONLINE_THRESHOLD_MS,
    lastSeenAt: s.agentLastSeen ? s.agentLastSeen.toISOString() : null,
    version: s.agentVersion,
  };

  const hasWhmCredentials = !!s.apiToken;
  const detectedPanels = latestSnapshot?.panels ?? [];
  // The agent is collecting WHM data locally when the latest agent snapshot
  // has cPanel-side fields populated (e.g. accountsTotal, cpanelVersion).
  // Driven by whmapi1 — no external token needed.
  const hasLocalWhm =
    !!agentSnap &&
    ((agentSnap.cpanelVersion != null && agentSnap.cpanelVersion.length > 0) ||
      (agentSnap.accountsTotal != null && agentSnap.accountsTotal > 0));
  const needsPanelCredentials =
    !hasWhmCredentials && !hasLocalWhm && detectedPanels.length > 0;

  let mode: ServerMode;
  const hasWhmData = hasWhmCredentials || hasLocalWhm;
  if (hasWhmData && agentInfo.installed) mode = 'both';
  else if (hasWhmData) mode = 'whm-only';
  else if (agentInfo.installed) mode = 'agent-only';
  else mode = 'pending';

  return {
    id: s.id,
    label: s.label,
    hostname: s.hostname,
    port: s.port,
    username: s.username,
    group: s.group,
    insecureTLS: s.insecureTLS,
    hasWhmCredentials,
    hasLocalWhm,
    needsPanelCredentials,
    mode,
    createdAt: s.createdAt.toISOString(),
    lastCheckedAt: s.lastCheckedAt ? s.lastCheckedAt.toISOString() : null,
    lastError: s.lastError,
    latestSnapshot,
    agent: agentInfo,
  };
}

async function loadLatestSnapshots(serverId: number): Promise<{
  whm: DbSnapshot | null;
  agent: DbSnapshot | null;
}> {
  // No caching at this level: Prisma returns Date instances that don't
  // survive JSON.stringify round-tripping through Redis. Cache lives one
  // level up (the serialized DTO in `servers:list` / `server:${id}`).
  const [whm, agent] = await Promise.all([
    prisma.snapshot.findFirst({
      where: { serverId, source: 'whm' },
      orderBy: { collectedAt: 'desc' },
    }),
    prisma.snapshot.findFirst({
      where: { serverId, source: 'agent' },
      orderBy: { collectedAt: 'desc' },
    }),
  ]);
  return { whm: whm as DbSnapshot | null, agent: agent as DbSnapshot | null };
}

// Mutations call this so cached reads see fresh data immediately. It clears
// the per-server keys plus the list, which is all we cache today.
export async function invalidateServerCache(serverId: number): Promise<void> {
  await invalidate('servers:list', `server:${serverId}`);
}

router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await cached('servers:list', 3, async () => {
      const rows = await prisma.server.findMany({ orderBy: { createdAt: 'asc' } });
      return Promise.all(
        rows.map(async (s) => {
          const { whm, agent } = await loadLatestSnapshots(s.id);
          return toServerDTO(s, whm, agent);
        }),
      );
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const dto = await cached(`server:${id}`, 5, async () => {
      const row = await prisma.server.findUnique({ where: { id } });
      if (!row) throw new NotFoundError('servidor não encontrado');
      const { whm, agent } = await loadLatestSnapshots(id);
      return toServerDTO(row, whm, agent);
    });
    res.json(dto);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createServerSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());

    const { label, hostname } = parsed.data;
    const group = parsed.data.group ?? null;
    const insecureTLS = parsed.data.insecureTLS ?? false;

    // If WHM credentials were provided in the create payload, validate them
    // upfront — same UX as before for cPanel-first users.
    const hasWhm = !!parsed.data.apiToken;
    const port = hasWhm ? (parsed.data.port ?? 2087) : null;
    const username = hasWhm ? (parsed.data.username ?? 'root') : null;
    const apiToken = parsed.data.apiToken ?? null;

    if (hasWhm) {
      await probeVersion({
        hostname,
        port: port!,
        username: username!,
        apiToken: apiToken!,
        insecureTLS,
      });
    }

    const agentToken = generateAgentToken();
    let created;
    try {
      created = await prisma.server.create({
        data: { label, hostname, port, username, apiToken, insecureTLS, group, agentToken },
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Unique constraint')) {
        throw new ConflictError('já existe um servidor cadastrado com esse hostname e porta');
      }
      throw err;
    }

    await invalidateServerCache(created.id);
    // Always register the repeatable tick — runCollection will skip the WHM
    // part if no credentials are on file yet.
    const { ensureRepeatableForServer, enqueueManualRefresh } = await import('@/jobs/queues');
    await ensureRepeatableForServer(created.id);
    if (hasWhm) void enqueueManualRefresh(created.id);

    res.status(201).json({
      ...toServerDTO(created, null, null),
      agentToken,
    });
  } catch (err) {
    next(err);
  }
});

// Add WHM credentials to a server that was created agent-first (or update
// existing ones). Validates the token by probing /json-api/version before
// persisting.
router.post('/:id/whm-credentials', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const parsed = whmCredentialsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());

    const server = await prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundError('servidor não encontrado');

    const port = parsed.data.port ?? 2087;
    const username = parsed.data.username ?? 'root';
    const insecureTLS = parsed.data.insecureTLS ?? server.insecureTLS;

    // Validate before saving so the user sees the error immediately.
    await probeVersion({
      hostname: server.hostname,
      port,
      username,
      apiToken: parsed.data.apiToken,
      insecureTLS,
    });

    await prisma.server.update({
      where: { id },
      data: {
        port,
        username,
        apiToken: parsed.data.apiToken,
        insecureTLS,
      },
    });

    await invalidateServerCache(id);
    const { enqueueManualRefresh } = await import('@/jobs/queues');
    void enqueueManualRefresh(id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/whm-credentials', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    await prisma.server.update({
      where: { id },
      data: { apiToken: null, port: null, username: null },
    });
    await invalidateServerCache(id);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// Recover the existing agent install command. Auth-protected (requireAuth is
// applied at the router mount level). Returns the token + a ready-to-paste
// shell command using the request's host. Doesn't regenerate — that's
// /regenerate-agent-token.
router.get('/:id/agent-token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    if (!row.agentToken) {
      // Should never happen for servers created after the agent feature
      // shipped, but if it does, mint one now so the user can install.
      const fresh = generateAgentToken();
      await prisma.server.update({ where: { id }, data: { agentToken: fresh } });
      row.agentToken = fresh;
    }
    // Build the install URL using the host the request came from (works for
    // dev, tunnel hostnames, prod alike — same logic as agent-assets.ts).
    const proto = (req.headers['x-forwarded-proto'] as string) ?? req.protocol;
    const host = req.headers['x-forwarded-host'] ?? req.get('host');
    const base = `${proto}://${host}`;
    const installCommand = `curl -fsSL "${base}/agent/install.sh?token=${row.agentToken}" | sudo bash`;
    res.json({
      agentToken: row.agentToken,
      base,
      installCommand,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/regenerate-agent-token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    const agentToken = generateAgentToken();
    await prisma.server.update({
      where: { id },
      data: { agentToken, agentLastSeen: null, agentVersion: null },
    });
    await invalidateServerCache(id);
    res.json({ agentToken });
  } catch (err) {
    next(err);
  }
});

// Queue a tool call for the agent to pick up. Returns the task DTO so the
// caller can poll /tasks/:id until it's done.
const taskCreateSchema = z.object({
  tool: z.enum([
    'ping',
    'list_processes',
    'tail_log',
    'plesk_login',
    'package_updates_refresh',
    'package_apply_updates',
  ]),
  params: z.record(z.unknown()).optional(),
});

router.post('/:id/tasks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const parsed = taskCreateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
    if (!SUPPORTED_TOOLS.includes(parsed.data.tool)) {
      throw new ValidationError(`tool não suportada: ${parsed.data.tool}`);
    }
    const server = await prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundError('servidor não encontrado');

    const task = await prisma.agentTask.create({
      data: {
        serverId: id,
        tool: parsed.data.tool,
        paramsJson: parsed.data.params ? JSON.stringify(parsed.data.params) : null,
      },
    });
    res.status(201).json(taskToDTO(task));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/tasks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const tasks = await prisma.agentTask.findMany({
      where: { serverId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json(tasks.map(taskToDTO));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/tasks/:taskId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    const taskId = Number.parseInt(req.params.taskId ?? '', 10);
    if (!Number.isFinite(id) || !Number.isFinite(taskId)) throw new ValidationError('id inválido');
    const task = await prisma.agentTask.findFirst({ where: { id: taskId, serverId: id } });
    if (!task) throw new NotFoundError('task não encontrada');
    res.json(taskToDTO(task));
  } catch (err) {
    next(err);
  }
});

interface DbTask {
  id: number;
  serverId: number;
  tool: string;
  paramsJson: string | null;
  status: string;
  createdAt: Date;
  claimedAt: Date | null;
  completedAt: Date | null;
  ok: boolean | null;
  outputJson: string | null;
  outputLog: string | null;
  error: string | null;
  durationMs: number | null;
}

function taskToDTO(t: DbTask): AgentTaskDTO {
  return {
    id: t.id,
    serverId: t.serverId,
    tool: t.tool as AgentToolName,
    params: t.paramsJson ? JSON.parse(t.paramsJson) : {},
    status: t.status as AgentTaskDTO['status'],
    createdAt: t.createdAt.toISOString(),
    claimedAt: t.claimedAt ? t.claimedAt.toISOString() : null,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    ok: t.ok,
    output: t.outputJson ? JSON.parse(t.outputJson) : null,
    error: t.error,
    durationMs: t.durationMs,
    outputLog: t.outputLog,
  };
}

router.post('/:id/refresh', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    // Lazy-imported to avoid circular dependency: queues.ts imports
    // runCollection from this file.
    const { enqueueManualRefresh } = await import('@/jobs/queues');
    const jobId = await enqueueManualRefresh(id);
    res.status(202).json({ ok: true, jobId });
  } catch (err) {
    next(err);
  }
});

// ── History (time-series) ────────────────────────────────────────────
// Returns bucketed metrics for charting. We compute on the fly because:
//  - snapshot volume is small (a few thousand rows even after weeks)
//  - SQLite + JS aggregation handles it well under our PoC scale
// When ingestion grows, swap for a materialized-view job behind the same API.

const ALL_METRICS: readonly HistoryMetric[] = [
  'cpuPct',
  'ramPct',
  'loadAvg1',
  'pingLatencyMs',
  'connCount',
  'diskUsedPct',
];

interface HistoryDbRow {
  collectedAt: Date;
  source: string;
  cpuPct: number | null;
  ramTotalKB: number | null;
  ramUsedKB: number | null;
  loadAvg1: number | null;
  pingLatencyMs: number | null;
  connCount: number | null;
  filesystemsJson: string | null;
}

const METRIC_UNITS: Record<HistoryMetric, string> = {
  cpuPct: '%',
  ramPct: '%',
  loadAvg1: '',
  pingLatencyMs: 'ms',
  connCount: '',
  diskUsedPct: '%',
};

function extractMetric(metric: HistoryMetric, row: HistoryDbRow): number | null {
  switch (metric) {
    case 'cpuPct':
      return row.cpuPct;
    case 'ramPct':
      if (row.ramTotalKB && row.ramUsedKB) return (row.ramUsedKB / row.ramTotalKB) * 100;
      return null;
    case 'loadAvg1':
      return row.loadAvg1;
    case 'pingLatencyMs':
      return row.pingLatencyMs;
    case 'connCount':
      return row.connCount;
    case 'diskUsedPct': {
      // Root filesystem is the most useful default. Pull it from the agent JSON.
      if (!row.filesystemsJson) return null;
      try {
        const list = JSON.parse(row.filesystemsJson) as Array<{
          mount: string;
          totalKB: number;
          usedKB: number;
        }>;
        const root = list.find((f) => f.mount === '/') ?? list[0];
        if (!root || !root.totalKB) return null;
        return (root.usedKB / root.totalKB) * 100;
      } catch {
        return null;
      }
    }
  }
}

function bucketize(
  rows: HistoryDbRow[],
  metric: HistoryMetric,
  sinceMs: number,
  untilMs: number,
  bucketSec: number,
): HistorySeries {
  const bucketMs = bucketSec * 1000;
  const bucketCount = Math.max(1, Math.ceil((untilMs - sinceMs) / bucketMs));
  const sums = new Array<number>(bucketCount).fill(0);
  const counts = new Array<number>(bucketCount).fill(0);

  for (const row of rows) {
    const v = extractMetric(metric, row);
    if (v == null || !Number.isFinite(v)) continue;
    const idx = Math.floor((row.collectedAt.getTime() - sinceMs) / bucketMs);
    if (idx < 0 || idx >= bucketCount) continue;
    sums[idx]! += v;
    counts[idx]! += 1;
  }

  let min: number | null = null;
  let max: number | null = null;
  let last: number | null = null;
  const points: HistoryPoint[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const c = counts[i]!;
    const v = c > 0 ? sums[i]! / c : null;
    if (v != null) {
      if (min == null || v < min) min = v;
      if (max == null || v > max) max = v;
      last = v;
    }
    points.push({ t: new Date(sinceMs + i * bucketMs).toISOString(), v });
  }
  return { metric, unit: METRIC_UNITS[metric], current: last, min, max, points };
}

router.get('/:id/history', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const server = await prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundError('servidor não encontrado');

    // Time window: default 1h ending now. Cap at 7d to keep memory sane.
    const sinceMin = Math.min(
      Math.max(Number.parseInt((req.query.sinceMin as string) ?? '60', 10) || 60, 5),
      7 * 24 * 60,
    );
    const sinceMs = Date.now() - sinceMin * 60_000;
    const untilMs = Date.now();
    // Aim for ~120 buckets — readable line without aliasing.
    const bucketSec = Math.max(30, Math.round(((untilMs - sinceMs) / 1000) / 120));

    // Filter metrics from query, fall back to "all".
    const requested = (req.query.metrics as string | undefined)
      ?.split(',')
      .map((s) => s.trim())
      .filter((s) => ALL_METRICS.includes(s as HistoryMetric)) as HistoryMetric[] | undefined;
    const metrics = requested && requested.length > 0 ? requested : ALL_METRICS;

    // Fetch raw snapshots once for both sources — the row picks contribute to
    // whichever metric column has data.
    const rows = (await prisma.snapshot.findMany({
      where: { serverId: id, collectedAt: { gte: new Date(sinceMs) } },
      orderBy: { collectedAt: 'asc' },
      select: {
        collectedAt: true,
        source: true,
        cpuPct: true,
        ramTotalKB: true,
        ramUsedKB: true,
        loadAvg1: true,
        pingLatencyMs: true,
        connCount: true,
        filesystemsJson: true,
      },
    })) as HistoryDbRow[];

    const series: HistorySeries[] = metrics.map((m) => bucketize(rows, m, sinceMs, untilMs, bucketSec));

    const out: HistoryResponse = {
      serverId: id,
      since: new Date(sinceMs).toISOString(),
      until: new Date(untilMs).toISOString(),
      bucketSec,
      series,
    };
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/snapshot', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    const { whm, agent } = await loadLatestSnapshots(id);
    res.json(toServerDTO(row, whm, agent));
  } catch (err) {
    next(err);
  }
});

// Último relatório de pacotes pendentes. Mesma lógica do /security: o agent
// só preenche `packageUpdatesJson` a cada ~1h, então a query filtra o último
// snapshot com o campo populado.
router.get('/:id/package-updates', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    const snap = await prisma.snapshot.findFirst({
      where: { serverId: id, source: 'agent', packageUpdatesJson: { not: null } },
      orderBy: { collectedAt: 'desc' },
      select: { packageUpdatesJson: true },
    });
    if (!snap?.packageUpdatesJson) {
      res.json({ report: null });
      return;
    }
    try {
      res.json({ report: JSON.parse(snap.packageUpdatesJson) });
    } catch {
      res.json({ report: null });
    }
  } catch (err) {
    next(err);
  }
});

// Último relatório de segurança válido (não-null). Como o agent só preenche
// `securityJson` a cada ~10min, o snapshot mais recente costuma estar vazio —
// por isso buscamos o último snapshot agent com `securityJson` populado.
router.get('/:id/security', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const row = await prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('servidor não encontrado');
    const snap = await prisma.snapshot.findFirst({
      where: { serverId: id, source: 'agent', securityJson: { not: null } },
      orderBy: { collectedAt: 'desc' },
      select: { securityJson: true, collectedAt: true },
    });
    if (!snap?.securityJson) {
      res.json({ report: null });
      return;
    }
    try {
      const report = JSON.parse(snap.securityJson);
      res.json({ report });
    } catch {
      res.json({ report: null });
    }
  } catch (err) {
    next(err);
  }
});

// Alertas ativos de um servidor específico. `includeResolved=1` traz
// histórico recente (últimos 100).
router.get('/:id/alerts', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    const includeResolved = req.query.includeResolved === '1';
    const rows = await prisma.alert.findMany({
      where: { serverId: id, ...(includeResolved ? {} : { resolvedAt: null }) },
      orderBy: [{ resolvedAt: 'asc' }, { triggeredAt: 'desc' }],
      take: includeResolved ? 100 : 50,
      include: { server: { select: { label: true } } },
    });
    const { toAlertDTO } = await import('@/lib/alerts');
    res.json(rows.map(toAlertDTO));
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number.parseInt(req.params.id ?? '', 10);
    if (!Number.isFinite(id)) throw new ValidationError('id inválido');
    await prisma.server.delete({ where: { id } });
    const { removeRepeatableForServer } = await import('@/jobs/queues');
    await removeRepeatableForServer(id);
    await invalidateServerCache(id);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

interface CollectionRunResult {
  errors: string[];
}

export async function runCollection(serverId: number): Promise<CollectionRunResult> {
  const s = await prisma.server.findUnique({ where: { id: serverId } });
  if (!s) return { errors: ['server not found'] };

  // No WHM credentials → nothing to collect from the panel side. The agent
  // (if installed) still writes its own snapshots independently via the
  // heartbeat handler. Just no-op here.
  if (!s.apiToken || !s.port || !s.username) {
    return { errors: [] };
  }

  let lastError: string | null = null;
  let result: Awaited<ReturnType<typeof collectServer>>;
  try {
    result = await cached(`whm:collect:${serverId}`, 25, () =>
      collectServer({
        hostname: s.hostname,
        port: s.port!,
        username: s.username!,
        apiToken: s.apiToken!,
        insecureTLS: s.insecureTLS,
      }),
    );
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    await prisma.server.update({
      where: { id: serverId },
      data: { lastCheckedAt: new Date(), lastError },
    });
    await invalidateServerCache(serverId);
    return { errors: [lastError] };
  }

  const collectionErrors = result.snapshot.errors;
  if (collectionErrors.length > 0) lastError = collectionErrors.join(' · ');

  await prisma.$transaction([
    prisma.snapshot.create({
      data: {
        serverId,
        source: 'whm',
        hostname: result.snapshot.hostname,
        osRelease: result.snapshot.osRelease,
        kernel: result.snapshot.kernel,
        loadAvg1: result.snapshot.loadAvg1,
        loadAvg5: result.snapshot.loadAvg5,
        loadAvg15: result.snapshot.loadAvg15,
        cpanelVersion: result.snapshot.cpanelVersion,
        accountsTotal: result.snapshot.accountsTotal,
        diskUsedMB: result.snapshot.diskUsedMB,
        bandwidthMB: result.snapshot.bandwidthMB,
        accountsJson: JSON.stringify(result.snapshot.accounts),
        servicesJson: JSON.stringify(result.snapshot.services),
        ipsJson: JSON.stringify(result.snapshot.ips),
        phpVersionsJson: JSON.stringify(result.snapshot.phpVersions),
        cpanelFeaturesCount: result.snapshot.cpanelFeaturesCount,
        errorsJson: JSON.stringify(collectionErrors),
        backupsJson: JSON.stringify(result.snapshot.backups),
        certsJson: JSON.stringify(result.snapshot.certs),
        autosslProblemsJson: JSON.stringify(result.snapshot.autosslProblems),
        resellersJson: JSON.stringify(result.snapshot.resellers),
        mailQueueSize: result.snapshot.mailQueueSize,
        dnsZonesJson: JSON.stringify(result.snapshot.dnsZones),
      },
    }),
    prisma.server.update({
      where: { id: serverId },
      data: { lastCheckedAt: new Date(), lastError },
    }),
  ]);

  await invalidateServerCache(serverId);
  eventBus.emitEvent({
    type: 'snapshot:created',
    serverId,
    source: 'whm',
    at: new Date().toISOString(),
  });
  return { errors: collectionErrors };
}

export default router;
