import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type {
  ActiveSession,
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
  WindowsInventoryDTO,
  WindowsSystemInfo,
} from '@repo/types';
import { prisma } from '@/lib/prisma';
import { cached, invalidate } from '@/lib/cache';
import { eventBus } from '@/lib/eventBus';
import { collectServer, probeVersion } from '@/lib/whm';
import { ConflictError, HttpError, NotFoundError, ValidationError } from '@/lib/errors';
import { generateAgentToken } from '@/routes/agent';
import { workspaceId } from '@/lib/tenant';
import {
  enforceServerQuota,
  requireFeature,
} from '@/middlewares/requireFeature';
import { getEntitlements, hasFeature } from '@/lib/entitlements';
import { getCveAutoApplyPolicy } from '@/lib/cveAutoApply';

/**
 * Map tool → feature code requerida. Tools omitidas (ping/list/tail/
 * package_updates_refresh) caem no `agent.read` que o plano Free já tem.
 * Quando criar tool nova, adicionar aqui se for paywall-worthy.
 */
const TOOL_FEATURE: Partial<Record<AgentToolName, string>> = {
  run_shell: 'agent.shell',
  cpanel_upgrade: 'cpanel.upgrade',
  plesk_login: 'plesk.api',
  package_apply_updates: 'agent.shell',
  package_apply_one: 'agent.shell',
  sec_fix_shadow_perms: 'security.read',
  sec_fix_sudoers_perms: 'security.read',
  sec_install_fail2ban: 'security.read',
  sec_install_unattended_upgrades: 'security.read',
  security_refresh: 'security.read',
  sec_change_ssh_port: 'security.read',
};
import {
  getLatestCpanelVersions,
  findLatestInMajor,
  type CpanelVersionMap,
} from '@/lib/cpanelVersion';
import {
  ensureDefaultPingProbe,
  isValidCron,
  nextCronAfter,
  toScheduledShellDTO,
} from '@/lib/scheduledShell';
import { pingHost } from '@/lib/icmpPing';
import { t } from '@/lib/i18n';
import { WINDOWS_UPDATE_ID_RE, isToolSupportedOn, windowsInstallCommand } from '@/lib/windowsAgent';

const AGENT_ONLINE_THRESHOLD_MS = 3 * 60_000;

const SUPPORTED_TOOLS: AgentToolName[] = [
  'ping',
  'list_processes',
  'plesk_login',
  'package_updates_refresh',
  'package_apply_updates',
  'package_apply_one',
  'security_refresh',
  'sec_change_ssh_port',
  'sec_fix_shadow_perms',
  'sec_fix_sudoers_perms',
  'sec_install_fail2ban',
  'sec_install_unattended_upgrades',
  'cpanel_upgrade',
  'run_shell',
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

// Edit do servidor — só campos "metadata" (label, hostname, group, port,
// username, insecureTLS). apiToken NÃO entra aqui pra evitar UX confusa:
// trocar token tem fluxo próprio (POST /:id/whm-credentials) com validação
// `probeVersion` antes de gravar.
const updateServerSchema = z.object({
  label: z.string().min(1).max(80).optional(),
  hostname: z.string().min(3).max(255).optional(),
  group: z.string().max(80).nullable().optional(),
  port: z.coerce.number().int().min(1).max(65535).nullable().optional(),
  username: z.string().min(1).max(80).nullable().optional(),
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
  publicId: string;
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
  osFamily?: string | null;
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
  sessionsJson: string | null;
  filesystemsJson: string | null;
  interfacesJson: string | null;
  processesJson: string | null;
  diskstatsJson: string | null;
  mdadmJson: string | null;
  panelsJson: string | null;
  rebootRequired: boolean;
  rebootRequiredPkgsJson: string | null;
  primaryIp: string | null;
  publicIp4: string | null;
  publicIp6: string | null;
  securityJson: string | null;
  windowsJson?: string | null;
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

/**
 * Conta os statuses do último audit de segurança. Usado na tabela /servers
 * pra mostrar "X vulneráveis · Y avisos" sem baixar o report completo —
 * o report fica no detalhe do server.
 *
 * Robust contra JSON malformado: erro silencioso → null.
 */
function computeSecurityCounts(
  securityJson: string | null,
): { fail: number; warn: number; pass: number; unknown: number } | null {
  if (!securityJson) return null;
  try {
    const data = JSON.parse(securityJson) as { checks?: Array<{ status?: string }> };
    const checks = Array.isArray(data?.checks) ? data.checks : [];
    const counts = { fail: 0, warn: 0, pass: 0, unknown: 0 };
    for (const c of checks) {
      const s = c?.status;
      if (s === 'fail') counts.fail++;
      else if (s === 'warn') counts.warn++;
      else if (s === 'pass') counts.pass++;
      else counts.unknown++;
    }
    return counts;
  } catch {
    return null;
  }
}

// Merges the latest WHM snapshot with the latest agent snapshot. Cross-source
// fields (WHM data) prefer whichever snapshot is fresher — agent now collects
// it locally via whmapi1, the external collector is a fallback for servers
// without an agent.
function toServerDTO(
  s: DbServer,
  whmSnap: DbSnapshot | null,
  agentSnap: DbSnapshot | null,
  cpanelLatestMap: CpanelVersionMap = {},
): ServerDTO {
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
      latestCpanelVersion: findLatestInMajor(
        pickFresher<string>(whmSnap, agentSnap, 'cpanelVersion'),
        cpanelLatestMap,
      ),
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
      // Reboot pendente — só o agent reporta (WHM-only não tem como saber).
      rebootRequired: agentSnap ? agentSnap.rebootRequired : null,
      rebootRequiredPkgs: agentSnap?.rebootRequiredPkgsJson
        ? (parseJson<string[]>(agentSnap.rebootRequiredPkgsJson, []) as string[])
        : [],
      primaryIp: agentSnap?.primaryIp ?? null,
      publicIp4: agentSnap?.publicIp4 ?? null,
      publicIp6: agentSnap?.publicIp6 ?? null,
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
      activeSessions: parseJson<ActiveSession[]>(agentSnap?.sessionsJson ?? null, []),
      filesystems: parseJson<ServerFilesystem[]>(agentSnap?.filesystemsJson ?? null, []),
      interfaces: parseJson<ServerInterface[]>(agentSnap?.interfacesJson ?? null, []),
      processes: parseJson<ServerProcess[]>(agentSnap?.processesJson ?? null, []),
      diskstats: parseJson<ServerDiskstat[]>(agentSnap?.diskstatsJson ?? null, []),
      mdadm: parseJson<ServerMdArray[]>(agentSnap?.mdadmJson ?? null, []),
      panels: parseJson<ServerDetectedPanel[]>(agentSnap?.panelsJson ?? null, []),
      securityCounts: computeSecurityCounts(agentSnap?.securityJson ?? null),
      windows: parseJson<WindowsSystemInfo | null>(agentSnap?.windowsJson ?? null, null),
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
    // Expomos publicId (cuid) como `id` — o int interno fica escondido
    // pra não vazar volume/ordem e pra simplificar a API pública.
    id: s.publicId,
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
    osFamily: s.osFamily === 'windows' ? 'windows' : s.osFamily === 'linux' ? 'linux' : null,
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
// a chave do workspace + a per-server. Cache keys são escopados pra evitar
// cross-tenant leak.
export async function invalidateServerCache(wid: number, serverId: number): Promise<void> {
  await invalidate(`servers:list:w${wid}`, `server:w${wid}:${serverId}`);
}

/**
 * Helper: busca um server por publicId (cuid) checando se pertence ao
 * workspace do caller. Centraliza o filtro pra rotas que pegam server
 * por id. Lança 404 (mesmo erro de "não existe") quando o id existe
 * mas é de outro tenant — não vaza existência cross-tenant.
 *
 * Retorna a row com `id` (int interno usado em FKs) e `publicId`.
 */
async function loadOwnedServer(req: Request, publicId: string) {
  const wid = workspaceId(req);
  const row = await prisma.server.findFirst({
    where: { publicId, workspaceId: wid },
  });
  if (!row) throw new NotFoundError(t('backend-api:servers.not_found'));
  return row;
}

// ── Timing de auto-apply de CVE POR servidor ─────────────────────────────
// A política (liga/severidades) é do workspace; o TIMING (quando aplicar) pode
// ser sobrescrito por servidor: herda o padrão do workspace, janela própria, ou
// imediato. Imediato exige escolha explícita (default = herdar).
const cveTimingBody = z.object({
  timing: z.enum(['inherit', 'window', 'immediate']),
  hourUtc: z.number().int().min(0).max(23).optional(),
});

router.get('/:id/cve-timing', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const ws = await getCveAutoApplyPolicy(workspaceId(req));
    const overrideMode = (row.cveAutoApplyMode as 'window' | 'immediate' | null) ?? null;
    res.json({
      // null = herdando o padrão do workspace
      override: { mode: overrideMode, hourUtc: row.cveAutoApplyHourUtc ?? null },
      effective: {
        mode: overrideMode ?? ws.mode,
        hourUtc: row.cveAutoApplyHourUtc ?? ws.hourUtc,
      },
      workspace: { enabled: ws.enabled, mode: ws.mode, hourUtc: ws.hourUtc },
    });
  } catch (err) {
    next(err);
  }
});

router.put('/:id/cve-timing', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = cveTimingBody.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const row = await loadOwnedServer(req, publicId);
    const wid = workspaceId(req);
    const { timing, hourUtc } = parsed.data;

    // inherit → limpa override; window → modo+hora (hora opcional = herda);
    // immediate → modo, sem hora. Reseta lastRunAt pra a nova config valer hoje.
    const data =
      timing === 'inherit'
        ? { cveAutoApplyMode: null, cveAutoApplyHourUtc: null, cveAutoApplyLastRunAt: null }
        : timing === 'immediate'
          ? { cveAutoApplyMode: 'immediate', cveAutoApplyHourUtc: null, cveAutoApplyLastRunAt: null }
          : {
              cveAutoApplyMode: 'window',
              cveAutoApplyHourUtc: hourUtc == null ? null : Math.min(23, Math.max(0, hourUtc)),
              cveAutoApplyLastRunAt: null,
            };
    await prisma.server.update({ where: { id: row.id }, data });
    await invalidate(`servers:list:w${wid}`, `server:w${wid}:${publicId}`);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const out = await cached(`servers:list:w${wid}`, 3, async () => {
      const rows = await prisma.server.findMany({
        where: { workspaceId: wid },
        orderBy: { createdAt: 'asc' },
      });
      const cpanelLatestMap = await getLatestCpanelVersions();
      return Promise.all(
        rows.map(async (s) => {
          const { whm, agent } = await loadLatestSnapshots(s.id);
          return toServerDTO(s, whm, agent, cpanelLatestMap);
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
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const wid = workspaceId(req);
    const dto = await cached(`server:w${wid}:${publicId}`, 5, async () => {
      const row = await loadOwnedServer(req, publicId);
      const { whm, agent } = await loadLatestSnapshots(row.id);
      const cpanelLatestMap = await getLatestCpanelVersions();
      return toServerDTO(row, whm, agent, cpanelLatestMap);
    });
    res.json(dto);
  } catch (err) {
    next(err);
  }
});

/**
 * Edit dos metadados do servidor (label, hostname, port, etc.). Não mexe
 * em `apiToken` — pra rotacionar credenciais use POST `/:id/whm-credentials`
 * (lá tem validação `probeVersion` antes de gravar).
 *
 * Atenção: trocar `hostname` ou `port` invalida o targeting do collector
 * WHM externo (próxima coleta cai com erro se o host não responder).
 * Token de WHM permanece — mas talvez precise ser revalidado. O UI avisa.
 */
router.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = updateServerSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    if (Object.keys(parsed.data).length === 0) {
      throw new ValidationError(t('backend-api:servers.nothing_to_update'));
    }
    const row = await loadOwnedServer(req, publicId);

    // Se hostname+port mudou, verifica colisão com outro servidor do MESMO
    // workspace (constraint unique [workspaceId, hostname, port]).
    const newHostname = parsed.data.hostname ?? row.hostname;
    const newPort = parsed.data.port === undefined ? row.port : parsed.data.port;
    if (newHostname !== row.hostname || newPort !== row.port) {
      const conflict = await prisma.server.findFirst({
        where: {
          workspaceId: row.workspaceId,
          hostname: newHostname,
          port: newPort,
          NOT: { id: row.id },
        },
      });
      if (conflict) {
        throw new ConflictError(
          t('backend-api:servers.hostname_conflict', { host: `${newHostname}${newPort ? `:${newPort}` : ''}` }),
        );
      }
    }

    const updated = await prisma.server.update({
      where: { id: row.id },
      data: parsed.data,
    });
    await invalidateServerCache(row.workspaceId, row.id);
    const { whm, agent } = await loadLatestSnapshots(updated.id);
    const cpanelLatestMap = await getLatestCpanelVersions();
    res.json(toServerDTO(updated, whm, agent, cpanelLatestMap));
  } catch (err) {
    next(err);
  }
});

router.post('/', enforceServerQuota, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createServerSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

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
    const wid = workspaceId(req);
    let created;
    try {
      created = await prisma.server.create({
        data: {
          workspaceId: wid,
          label,
          hostname,
          port,
          username,
          apiToken,
          insecureTLS,
          group,
          agentToken,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Unique constraint')) {
        throw new ConflictError(t('backend-api:servers.hostname_port_taken'));
      }
      throw err;
    }

    await invalidateServerCache(wid, created.id);
    // Always register the repeatable tick — runCollection will skip the WHM
    // part if no credentials are on file yet.
    const { ensureRepeatableForServer, enqueueManualRefresh } = await import('@/jobs/queues');
    await ensureRepeatableForServer(created.id);
    if (hasWhm) void enqueueManualRefresh(created.id);
    // Cria probe HTTP default — todo server aparece automaticamente na
    // página /monitoring sem o user precisar configurar nada.
    void ensureDefaultPingProbe({
      id: created.id,
      workspaceId: created.workspaceId,
      hostname: created.hostname,
    }).catch((err) =>
      console.warn(
        `[default-probe] falhou pra server ${created.id}:`,
        err instanceof Error ? err.message : err,
      ),
    );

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
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = whmCredentialsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const server = await loadOwnedServer(req, publicId);
    const id = server.id;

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

    await invalidateServerCache(server.workspaceId, id);
    const { enqueueManualRefresh } = await import('@/jobs/queues');
    void enqueueManualRefresh(id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/whm-credentials', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const id = row.id;
    await prisma.server.update({
      where: { id },
      data: { apiToken: null, port: null, username: null },
    });
    await invalidateServerCache(row.workspaceId, id);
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
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const id = row.id;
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
      installCommandWindows: windowsInstallCommand(base, row.agentToken),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/regenerate-agent-token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const id = row.id;
    const agentToken = generateAgentToken();
    await prisma.server.update({
      where: { id },
      data: { agentToken, agentLastSeen: null, agentVersion: null },
    });
    await invalidateServerCache(row.workspaceId, id);
    res.json({ agentToken });
  } catch (err) {
    next(err);
  }
});

// Queue a tool call for the agent to pick up. Returns the task DTO so the
// caller can poll /tasks/:id until it's done.
const taskCreateSchema = z.object({
  // Derivado de SUPPORTED_TOOLS pra ser fonte única — adicionar tool lá já
  // libera a validação aqui (evita o drift que quebrou o `security_refresh`).
  tool: z.enum(SUPPORTED_TOOLS as [AgentToolName, ...AgentToolName[]]),
  params: z.record(z.unknown()).optional(),
});

router.post('/:id/tasks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = taskCreateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // (tool já é garantido por taskCreateSchema, derivado de SUPPORTED_TOOLS.)
    // Paywall por tool — algumas só ficam liberadas no Pro ou em servers
    // com addon cPanel/Plesk. Resolvemos serverId depois (pra reaproveitar
    // o ownership check abaixo), então fazemos a feature-check com ID
    // interno após `loadOwnedServer`.
    // ...feita logo após resolver `server`.
    // run_shell: valida + normaliza params antes de gravar.
    //   - command obrigatório (1..8000 chars)
    //   - timeoutSec opcional (1..7200, default 300)
    //   - Convertemos command → commandB64 (base64 ASCII) pra o agent ler com
    //     sed sem se preocupar com aspas/JSON-escape dentro do bash.
    let normalizedParams = parsed.data.params ?? null;
    if (parsed.data.tool === 'run_shell') {
      const raw = normalizedParams as Record<string, unknown> | null;
      const command = raw && typeof raw.command === 'string' ? raw.command : '';
      if (!command.trim()) throw new ValidationError(t('backend-api:servers.command_required'));
      if (command.length > 8000) throw new ValidationError(t('backend-api:servers.command_too_long'));
      let timeoutSec: number | undefined;
      if (raw && raw.timeoutSec != null) {
        const sec = Number(raw.timeoutSec);
        if (!Number.isFinite(sec) || sec < 1 || sec > 7200) {
          throw new ValidationError(t('backend-api:servers.timeout_out_of_range'));
        }
        timeoutSec = Math.round(sec);
      }
      normalizedParams = {
        commandB64: Buffer.from(command, 'utf8').toString('base64'),
        // Preserva o original em paramsJson pra UI conseguir mostrar
        // o que foi rodado quando lê o histórico de tasks.
        command,
        ...(timeoutSec ? { timeoutSec } : {}),
      };
    }
    const server = await loadOwnedServer(req, publicId);
    const id = server.id;

    // Ferramentas só de Linux (SSH, sudoers, cPanel…) não viram task em
    // servidor Windows: o agente responderia "tool desconhecida".
    if (!isToolSupportedOn(server.osFamily, parsed.data.tool)) {
      throw new ValidationError(
        t('backend-api:servers.tool_not_supported_windows', { tool: parsed.data.tool }),
      );
    }
    if (server.osFamily === 'windows' && parsed.data.tool === 'package_apply_one') {
      const name = (normalizedParams as Record<string, unknown> | null)?.name;
      if (typeof name !== 'string' || !WINDOWS_UPDATE_ID_RE.test(name)) {
        throw new ValidationError(t('backend-api:servers.windows_update_id_invalid'));
      }
    }

    const requiredFeature = TOOL_FEATURE[parsed.data.tool];
    if (requiredFeature) {
      const ent = await getEntitlements(server.workspaceId);
      if (!hasFeature(ent, requiredFeature, id)) {
        throw new HttpError(
          402,
          t('backend-api:plans.feature_not_included', { feature: requiredFeature }),
          { error: 'plan_required', code: requiredFeature, plan: ent.plan.code },
        );
      }
    }

    const task = await prisma.agentTask.create({
      data: {
        workspaceId: server.workspaceId,
        serverId: id,
        tool: parsed.data.tool,
        paramsJson: normalizedParams ? JSON.stringify(normalizedParams) : null,
      },
    });
    res.status(201).json(taskToDTO(task));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/tasks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const _ownCheck = await loadOwnedServer(req, publicId);
    const id = _ownCheck.id;
    const tool = typeof req.query.tool === 'string' ? req.query.tool : null;
    const tasks = await prisma.agentTask.findMany({
      where: { serverId: id, workspaceId: workspaceId(req), ...(tool ? { tool } : {}) },
      orderBy: { createdAt: 'desc' },
      take: tool ? 100 : 50,
    });
    res.json(tasks.map(taskToDTO));
  } catch (err) {
    next(err);
  }
});

/**
 * Lista as tasks NÃO terminais (pending/claimed) do servidor, opcionalmente
 * filtrando por tool. Usado pelo UI pra detectar "tem cpanel_upgrade rolando
 * em background" e mostrar um banner com link pra reabrir o terminal.
 *
 * Light & rápida — devolve só id/tool/status/createdAt/claimedAt; pra log
 * completo o front faz GET /:id/tasks/:taskId sob demanda.
 */
router.get('/:id/active-tasks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const tool = typeof req.query.tool === 'string' ? req.query.tool : null;
    const server = await loadOwnedServer(req, publicId);
    const where: Record<string, unknown> = {
      serverId: server.id,
      workspaceId: workspaceId(req),
      status: { in: ['pending', 'claimed'] },
    };
    if (tool) where.tool = tool;
    const rows = await prisma.agentTask.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        tool: true,
        status: true,
        createdAt: true,
        claimedAt: true,
      },
    });
    res.json(
      rows.map((r) => ({
        id: r.id,
        tool: r.tool,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        claimedAt: r.claimedAt ? r.claimedAt.toISOString() : null,
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.get('/:id/tasks/:taskId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    const taskId = Number.parseInt(req.params.taskId ?? '', 10);
    if (!publicId || !Number.isFinite(taskId)) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const task = await prisma.agentTask.findFirst({
      where: { id: taskId, serverId: row.id, workspaceId: workspaceId(req) },
    });
    if (!task) throw new NotFoundError(t('backend-api:servers.task_not_found'));
    res.json(taskToDTO(task));
  } catch (err) {
    next(err);
  }
});

/**
 * Cancela uma task — usado pra destravar tasks `claimed` que ficaram
 * órfãs (ex.: cpanel_upgrade onde o upcp reiniciou serviços e derrubou
 * o run_tool da bash do agent). Apenas tasks NÃO terminadas podem ser
 * canceladas — done/failed/expired retornam 409.
 *
 * Importante: cancelar aqui só muda o estado no backend. O processo que
 * estava rodando no servidor (se ainda estiver) continua até terminar
 * sozinho. Use o Terminal tab pra inspecionar (`ps auxf | grep upcp`).
 */
router.post(
  '/:id/tasks/:taskId/cancel',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const taskId = Number.parseInt(req.params.taskId ?? '', 10);
      if (!publicId || !Number.isFinite(taskId)) throw new ValidationError(t('backend-api:common.invalid_id'));
      const row = await loadOwnedServer(req, publicId);
      const task = await prisma.agentTask.findFirst({
        where: { id: taskId, serverId: row.id, workspaceId: workspaceId(req) },
      });
      if (!task) throw new NotFoundError(t('backend-api:servers.task_not_found'));
      if (task.status === 'done' || task.status === 'failed' || task.status === 'expired') {
        throw new ConflictError(t('backend-api:servers.task_already_terminal', { status: task.status }));
      }
      const updated = await prisma.agentTask.update({
        where: { id: task.id },
        data: {
          status: 'expired',
          completedAt: new Date(),
          ok: false,
          error: task.error
            ? `${task.error}\n[cancelado manualmente]`
            : 'cancelado manualmente — task estava órfã (agent reiniciado durante a execução)',
        },
      });
      res.json(taskToDTO(updated));
    } catch (err) {
      next(err);
    }
  },
);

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
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const _ownCheck = await loadOwnedServer(req, publicId);
    const id = _ownCheck.id;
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
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const _ownCheck = await loadOwnedServer(req, publicId);
    const id = _ownCheck.id;

    // Time window: default 1h ending now. Cap at 7d to keep memory sane.
    const sinceMin = Math.min(
      Math.max(Number.parseInt((req.query.sinceMin as string) ?? '60', 10) || 60, 5),
      7 * 24 * 60,
    );
    const sinceMs = Date.now() - sinceMin * 60_000;
    const untilMs = Date.now();
    // Aim for ~120 buckets — readable line without aliasing. Mas o mínimo
    // bate com o tick padrão do agent (60s) — senão buckets de 30s ficam
    // intercalados com nulls (cada tick cai num bucket sim, outro não), e
    // o LineChart frontend quebra a linha em segmentos de 1 ponto cada,
    // que renderizam invisíveis (path "M x,y" sem L não desenha nada).
    // Janela ≤ 1h → bucket = 60s = 60 pontos contínuos.
    const bucketSec = Math.max(60, Math.round(((untilMs - sinceMs) / 1000) / 120));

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
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const id = row.id;
    const { whm, agent } = await loadLatestSnapshots(id);
    const cpanelLatestMap = await getLatestCpanelVersions();
    res.json(toServerDTO(row, whm, agent, cpanelLatestMap));
  } catch (err) {
    next(err);
  }
});

// Último relatório de pacotes pendentes. Mesma lógica do /security: o agent
// só preenche `packageUpdatesJson` a cada ~1h, então a query filtra o último
// snapshot com o campo populado.
router.get('/:id/package-updates', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const _ownCheck = await loadOwnedServer(req, publicId);
    const id = _ownCheck.id;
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

// Inventário do Windows (hotfixes + programas instalados). O agente manda
// a cada ~6h, então buscamos o último snapshot que trouxe o campo.
router.get('/:id/windows-inventory', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const server = await loadOwnedServer(req, publicId);
    const snap = await prisma.snapshot.findFirst({
      where: { serverId: server.id, source: 'agent', windowsInventoryJson: { not: null } },
      orderBy: { collectedAt: 'desc' },
      select: { windowsInventoryJson: true },
    });
    res.json({
      inventory: parseJson<WindowsInventoryDTO | null>(snap?.windowsInventoryJson ?? null, null),
    });
  } catch (err) {
    next(err);
  }
});

// Último relatório de segurança válido (não-null). Como o agent só preenche
// `securityJson` a cada ~10min, o snapshot mais recente costuma estar vazio —
// por isso buscamos o último snapshot agent com `securityJson` populado.
router.get('/:id/security', requireFeature('security.read', { serverParam: 'id' }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const _ownCheck = await loadOwnedServer(req, publicId);
    const id = _ownCheck.id;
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
router.get('/:id/alerts', requireFeature('alerts.read', { serverParam: 'id' }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const row = await loadOwnedServer(req, publicId);
    const includeResolved = req.query.includeResolved === '1';
    const rows = await prisma.alert.findMany({
      where: { serverId: row.id, ...(includeResolved ? {} : { resolvedAt: null }) },
      orderBy: [{ resolvedAt: 'asc' }, { triggeredAt: 'desc' }],
      take: includeResolved ? 100 : 50,
      include: { server: { select: { label: true, publicId: true } } },
    });
    const { toAlertDTO } = await import('@/lib/alerts');
    // Sem security.read (Free) → mascara detalhe dos alertas de segurança.
    const ent = await getEntitlements(row.workspaceId);
    const maskSecurity = !hasFeature(ent, 'security.read', row.id);
    res.json(rows.map((r) => toAlertDTO(r, { maskSecurity })));
  } catch (err) {
    next(err);
  }
});

/**
 * Exclui um servidor *e tudo relacionado a ele*:
 *   • DB: snapshots, alerts, tasks (cascade via FK onDelete)
 *   • Fila: job repeatable do tick + jobs pendentes/ativos pra esse server
 *   • Cache: chaves `server:N`, `whm:collect:N` e a lista
 *   • SSE: dispara `server:deleted` pra todos os clientes refrescarem
 *
 * Idempotente — chamar 2x não erra (verifica existência antes).
 */
router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));

    // Confirma que existe E pertence ao workspace do caller antes de
    // deletar. Sem o filtro um admin de outro tenant poderia derrubar
    // servidores alheios.
    const wid = workspaceId(req);
    const existing = await prisma.server.findFirst({ where: { publicId, workspaceId: wid } });
    if (!existing) {
      res.status(204).end();
      return;
    }
    const id = existing.id;

    // 1) Limpa fila ANTES do delete: se um worker pegar um tick agora e tentar
    //    coletar de um server que não existe mais, gera ruído nos logs.
    const { collectionQueue, removeRepeatableForServer } = await import('@/jobs/queues');
    await removeRepeatableForServer(id);
    // Cancela qualquer job pendente/ativo desse server (manual refreshes, etc.)
    const jobs = await collectionQueue.getJobs(['waiting', 'delayed', 'paused', 'active']);
    for (const j of jobs) {
      if ((j.data as { serverId?: number } | undefined)?.serverId === id) {
        try {
          await j.remove();
        } catch {
          // Job pode já ter sido pego por um worker — segue o baile.
        }
      }
    }

    // 2) DB: o cascade do Prisma cuida de Snapshot, AgentTask e Alert
    //    (todos com `onDelete: Cascade` no schema).
    await prisma.server.delete({ where: { id } });

    // 3) Cache: invalida chaves diretas + o cache de coleta WHM
    await invalidateServerCache(existing.workspaceId, id);
    const { invalidate } = await import('@/lib/cache');
    await invalidate(`whm:collect:${id}`);

    // 4) SSE pros clientes conectados refrescarem a lista sozinhos
    eventBus.emitEvent({
      type: 'server:deleted',
      serverId: id,
      at: new Date().toISOString(),
    });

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
    await invalidateServerCache(s.workspaceId, serverId);
    return { errors: [lastError] };
  }

  const collectionErrors = result.snapshot.errors;
  if (collectionErrors.length > 0) lastError = collectionErrors.join(' · ');

  await prisma.$transaction([
    prisma.snapshot.create({
      data: {
        workspaceId: s.workspaceId,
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

  await invalidateServerCache(s.workspaceId, serverId);
  eventBus.emitEvent({
    type: 'snapshot:created',
    serverId,
    source: 'whm',
    at: new Date().toISOString(),
  });
  return { errors: collectionErrors };
}

// ── Scheduled shell tasks (cron gerenciado pelo sCenter) ─────────────────

const scheduledCreateSchema = z.object({
  name: z.string().min(1).max(120),
  command: z.string().min(1).max(8000),
  cronExpr: z.string().min(3).max(120),
  timeoutSec: z.coerce.number().int().min(1).max(7200).optional(),
  enabled: z.boolean().optional(),
});

const scheduledUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  command: z.string().min(1).max(8000).optional(),
  cronExpr: z.string().min(3).max(120).optional(),
  timeoutSec: z.coerce.number().int().min(1).max(7200).optional(),
  enabled: z.boolean().optional(),
});

// Toda a família scheduled-shell/* exige a feature `agent.shell.schedule`.
router.use(
  '/:id/scheduled-shell',
  requireFeature('agent.shell.schedule', { serverParam: 'id' }),
);

router.get('/:id/scheduled-shell', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const server = await loadOwnedServer(req, publicId);
    const rows = await prisma.scheduledShellTask.findMany({
      where: { serverId: server.id, workspaceId: server.workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(
      rows.map((r) =>
        toScheduledShellDTO({
          publicId: r.publicId,
          serverPublicId: server.publicId,
          serverLabel: server.label,
          name: r.name,
          command: r.command,
          timeoutSec: r.timeoutSec,
          cronExpr: r.cronExpr,
          enabled: r.enabled,
          nextRunAt: r.nextRunAt,
          lastRunAt: r.lastRunAt,
          lastTaskId: r.lastTaskId,
          lastOk: r.lastOk,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }),
      ),
    );
  } catch (err) {
    next(err);
  }
});

router.post('/:id/scheduled-shell', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = scheduledCreateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    if (!isValidCron(parsed.data.cronExpr)) {
      throw new ValidationError(t('backend-api:common.invalid_cron', { expr: parsed.data.cronExpr }));
    }
    const server = await loadOwnedServer(req, publicId);
    const nextRunAt = nextCronAfter(parsed.data.cronExpr);
    const created = await prisma.scheduledShellTask.create({
      data: {
        workspaceId: server.workspaceId,
        serverId: server.id,
        name: parsed.data.name,
        command: parsed.data.command,
        cronExpr: parsed.data.cronExpr,
        timeoutSec: parsed.data.timeoutSec ?? 300,
        enabled: parsed.data.enabled ?? true,
        nextRunAt,
      },
    });
    res.status(201).json(
      toScheduledShellDTO({
        publicId: created.publicId,
        serverPublicId: server.publicId,
        serverLabel: server.label,
        name: created.name,
        command: created.command,
        timeoutSec: created.timeoutSec,
        cronExpr: created.cronExpr,
        enabled: created.enabled,
        nextRunAt: created.nextRunAt,
        lastRunAt: created.lastRunAt,
        lastTaskId: created.lastTaskId,
        lastOk: created.lastOk,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      }),
    );
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/:id/scheduled-shell/:scheduledId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const scheduledPublicId = (req.params.scheduledId ?? '').trim();
      if (!publicId || !scheduledPublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const parsed = scheduledUpdateSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
      if (parsed.data.cronExpr && !isValidCron(parsed.data.cronExpr)) {
        throw new ValidationError(t('backend-api:common.invalid_cron', { expr: parsed.data.cronExpr }));
      }
      const server = await loadOwnedServer(req, publicId);
      const existing = await prisma.scheduledShellTask.findFirst({
        where: { publicId: scheduledPublicId, serverId: server.id, workspaceId: server.workspaceId },
      });
      if (!existing) throw new NotFoundError(t('backend-api:servers.schedule_missing'));

      const data: Record<string, unknown> = {};
      if (parsed.data.name !== undefined) data.name = parsed.data.name;
      if (parsed.data.command !== undefined) data.command = parsed.data.command;
      if (parsed.data.timeoutSec !== undefined) data.timeoutSec = parsed.data.timeoutSec;
      if (parsed.data.enabled !== undefined) data.enabled = parsed.data.enabled;
      if (parsed.data.cronExpr !== undefined) {
        data.cronExpr = parsed.data.cronExpr;
        // Recalcula nextRunAt sempre que o cron muda — assim user vê o efeito
        // imediato sem ter que esperar o próximo tick.
        data.nextRunAt = nextCronAfter(parsed.data.cronExpr);
      }

      const updated = await prisma.scheduledShellTask.update({
        where: { id: existing.id },
        data,
      });
      res.json(
        toScheduledShellDTO({
          publicId: updated.publicId,
          serverPublicId: server.publicId,
          serverLabel: server.label,
          name: updated.name,
          command: updated.command,
          timeoutSec: updated.timeoutSec,
          cronExpr: updated.cronExpr,
          enabled: updated.enabled,
          nextRunAt: updated.nextRunAt,
          lastRunAt: updated.lastRunAt,
          lastTaskId: updated.lastTaskId,
          lastOk: updated.lastOk,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        }),
      );
    } catch (err) {
      next(err);
    }
  },
);

router.delete(
  '/:id/scheduled-shell/:scheduledId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const scheduledPublicId = (req.params.scheduledId ?? '').trim();
      if (!publicId || !scheduledPublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const server = await loadOwnedServer(req, publicId);
      const existing = await prisma.scheduledShellTask.findFirst({
        where: { publicId: scheduledPublicId, serverId: server.id, workspaceId: server.workspaceId },
      });
      if (!existing) throw new NotFoundError(t('backend-api:servers.schedule_missing'));
      await prisma.scheduledShellTask.delete({ where: { id: existing.id } });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Dispara um agendamento NOW — enfileira a AgentTask sem esperar o tick.
 * Não muda o `nextRunAt` (a rotação automática segue independente).
 */
router.post(
  '/:id/scheduled-shell/:scheduledId/run-now',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const scheduledPublicId = (req.params.scheduledId ?? '').trim();
      if (!publicId || !scheduledPublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const server = await loadOwnedServer(req, publicId);
      const sched = await prisma.scheduledShellTask.findFirst({
        where: { publicId: scheduledPublicId, serverId: server.id, workspaceId: server.workspaceId },
      });
      if (!sched) throw new NotFoundError(t('backend-api:servers.schedule_missing'));

      const commandB64 = Buffer.from(sched.command, 'utf8').toString('base64');
      const task = await prisma.agentTask.create({
        data: {
          workspaceId: server.workspaceId,
          serverId: server.id,
          tool: 'run_shell',
          paramsJson: JSON.stringify({
            commandB64,
            command: sched.command,
            timeoutSec: sched.timeoutSec,
            scheduledTaskId: sched.publicId,
            scheduledTaskName: sched.name,
            manualTrigger: true,
          }),
        },
      });
      await prisma.scheduledShellTask.update({
        where: { id: sched.id },
        data: { lastRunAt: new Date(), lastTaskId: task.id, lastOk: null },
      });
      res.status(201).json(taskToDTO(task));
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Ping ICMP ad-hoc — dispara 3 pacotes do backend pro hostname/IP do
 * servidor e devolve latência média + loss%. Target opcional via query:
 *   ?target=<ip|hostname>  → pinga isso em vez do hostname registrado
 *
 * Resposta no formato `ProxyTestResult` pra compat com a UI atual (campos
 * `latencyMs` + `status` reusados como ms + lossPct×100; `observedRemoteIp`
 * fica null — ICMP não tem "IP visto pelo destino").
 */
router.post(
  '/:id/proxy-probe',
  // Probe de conectividade (ICMP/HTTP a partir do backend) é recurso pago —
  // mesma feature dos probes agendados. Free não tem.
  requireFeature('monitoring.probes', { serverParam: 'id' }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const server = await loadOwnedServer(req, publicId);
      const target =
        typeof req.query.target === 'string' ? req.query.target.trim() : server.hostname;
      if (!target) throw new ValidationError(t('backend-api:probes.target_empty'));
      const result = await pingHost(target, { timeoutSec: 8 });
      res.json({
        ok: result.ok,
        latencyMs: result.latencyMs != null ? Math.round(result.latencyMs) : null,
        status: Math.round(result.lossPct * 100),
        observedRemoteIp: null,
        error: result.error,
      });
    } catch (err) {
      next(err);
    }
  },
);

// ── Scheduled proxy probes (ping HTTP via proxy) ─────────────────────────

// Validação de `target` é específica por kind:
//   - icmp/tcp/dns/ssl_expiry: hostname/IP (charset seguro)
//   - http:                    URL completa (http/https)
// Pra simplificar o zod, aceitamos qualquer string aqui e validamos
// per-kind no helper `validateProbePayload` abaixo.
const probeKindSchema = z.enum(['icmp', 'http', 'tcp', 'dns', 'ssl_expiry']);

const probeCreateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  kind: probeKindSchema.optional(),
  target: z.string().min(1).max(500).optional(),
  /** Config type-specific. Schema validado por kind em validateProbePayload. */
  params: z.record(z.string(), z.unknown()).optional(),
  timeoutSec: z.coerce.number().int().min(1).max(60).optional(),
  cronExpr: z.string().min(3).max(120),
  enabled: z.boolean().optional(),
});

const probeUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  kind: probeKindSchema.optional(),
  target: z.string().min(1).max(500).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  timeoutSec: z.coerce.number().int().min(1).max(60).optional(),
  cronExpr: z.string().min(3).max(120).optional(),
  enabled: z.boolean().optional(),
});

const HOSTNAME_RE = /^[a-zA-Z0-9._:\-]+$/;

/**
 * Valida e normaliza o par (kind, target, params) ANTES de gravar.
 * Retorna `{ target, paramsJson }` prontos pra Prisma — paramsJson é
 * string serializada (ou null quando o kind não usa params).
 *
 * Throws ValidationError com mensagem clara quando o input não bate.
 */
function validateProbePayload(
  kind: 'icmp' | 'http' | 'tcp' | 'dns' | 'ssl_expiry',
  target: string,
  params: Record<string, unknown> | undefined,
): { target: string; paramsJson: string | null } {
  const trimmed = target.trim();
  if (!trimmed) throw new ValidationError(t('backend-api:probes.target_empty'));
  switch (kind) {
    case 'icmp':
      if (!HOSTNAME_RE.test(trimmed)) {
        throw new ValidationError(t('backend-api:probes.target_invalid_icmp'));
      }
      return { target: trimmed, paramsJson: null };
    case 'http': {
      try {
        const u = new URL(trimmed);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          throw new Error('protocolo deve ser http ou https');
        }
      } catch (err) {
        throw new ValidationError(
          t('backend-api:probes.target_invalid_http', { reason: err instanceof Error ? err.message : String(err) }),
        );
      }
      const p = params ?? {};
      const expectedStatuses = Array.isArray(p.expectedStatuses)
        ? (p.expectedStatuses as unknown[]).filter((s): s is number => typeof s === 'number' && s >= 100 && s <= 599)
        : undefined;
      const expectStringMatch =
        typeof p.expectStringMatch === 'string' && p.expectStringMatch.length > 0
          ? (p.expectStringMatch as string).slice(0, 500)
          : undefined;
      const method = p.method === 'HEAD' ? 'HEAD' : 'GET';
      const followRedirects = p.followRedirects !== false;
      return {
        target: trimmed,
        paramsJson: JSON.stringify({ expectedStatuses, expectStringMatch, method, followRedirects }),
      };
    }
    case 'tcp': {
      if (!HOSTNAME_RE.test(trimmed)) {
        throw new ValidationError(t('backend-api:probes.target_invalid_tcp'));
      }
      const port = typeof params?.port === 'number' ? params.port : NaN;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new ValidationError(t('backend-api:probes.tcp_port_invalid'));
      }
      return { target: trimmed, paramsJson: JSON.stringify({ port }) };
    }
    case 'dns': {
      if (!HOSTNAME_RE.test(trimmed)) {
        throw new ValidationError(t('backend-api:probes.target_invalid_dns'));
      }
      const allowed = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'] as const;
      const recordType = (params?.recordType as string) ?? 'A';
      if (!(allowed as readonly string[]).includes(recordType)) {
        throw new ValidationError(t('backend-api:probes.dns_record_type_invalid', { allowed: allowed.join('/') }));
      }
      const expectedValue =
        typeof params?.expectedValue === 'string' && (params.expectedValue as string).length > 0
          ? (params.expectedValue as string).slice(0, 255)
          : undefined;
      const resolver =
        typeof params?.resolver === 'string' && HOSTNAME_RE.test(params.resolver as string)
          ? (params.resolver as string)
          : undefined;
      return {
        target: trimmed,
        paramsJson: JSON.stringify({ recordType, expectedValue, resolver }),
      };
    }
    case 'ssl_expiry': {
      if (!HOSTNAME_RE.test(trimmed)) {
        throw new ValidationError(t('backend-api:probes.target_invalid_ssl'));
      }
      const port = typeof params?.port === 'number' && Number.isInteger(params.port)
        ? (params.port as number)
        : 443;
      if (port < 1 || port > 65535) {
        throw new ValidationError(t('backend-api:probes.ssl_port_invalid'));
      }
      const warnDaysBeforeExpiry =
        typeof params?.warnDaysBeforeExpiry === 'number' && (params.warnDaysBeforeExpiry as number) >= 1
          ? Math.min(180, Math.floor(params.warnDaysBeforeExpiry as number))
          : 14;
      const serverName =
        typeof params?.serverName === 'string' && HOSTNAME_RE.test(params.serverName as string)
          ? (params.serverName as string)
          : undefined;
      return {
        target: trimmed,
        paramsJson: JSON.stringify({ port, warnDaysBeforeExpiry, serverName }),
      };
    }
  }
}

function toProxyProbeDTO(
  p: {
    publicId: string;
    name: string;
    kind: string;
    target: string;
    paramsJson: string | null;
    timeoutSec: number;
    cronExpr: string;
    enabled: boolean;
    nextRunAt: Date;
    lastRunAt: Date | null;
    lastLatencyMs: number | null;
    lastStatus: number | null;
    lastOk: boolean | null;
    lastError: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  serverPublicId: string,
  serverLabel: string,
) {
  let params: Record<string, unknown> | null = null;
  if (p.paramsJson) {
    try {
      params = JSON.parse(p.paramsJson) as Record<string, unknown>;
    } catch {
      params = null;
    }
  }
  return {
    id: p.publicId,
    serverId: serverPublicId,
    serverLabel,
    name: p.name,
    kind: p.kind,
    target: p.target,
    params,
    timeoutSec: p.timeoutSec,
    cronExpr: p.cronExpr,
    enabled: p.enabled,
    nextRunAt: p.nextRunAt.toISOString(),
    lastRunAt: p.lastRunAt ? p.lastRunAt.toISOString() : null,
    lastLatencyMs: p.lastLatencyMs,
    lastStatus: p.lastStatus,
    lastOk: p.lastOk,
    lastError: p.lastError,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

// Família scheduled-probes/* exige `monitoring.probes`.
router.use(
  '/:id/scheduled-probes',
  requireFeature('monitoring.probes', { serverParam: 'id' }),
);

router.get('/:id/scheduled-probes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const server = await loadOwnedServer(req, publicId);
    const rows = await prisma.scheduledProxyProbe.findMany({
      where: { serverId: server.id, workspaceId: server.workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(rows.map((r) => toProxyProbeDTO(r, server.publicId, server.label)));
  } catch (err) {
    next(err);
  }
});

router.post('/:id/scheduled-probes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = probeCreateSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    if (!isValidCron(parsed.data.cronExpr)) {
      throw new ValidationError(t('backend-api:common.invalid_cron', { expr: parsed.data.cronExpr }));
    }
    const server = await loadOwnedServer(req, publicId);
    const kind = parsed.data.kind ?? 'icmp';
    // Default target depende do kind: ICMP/TCP/DNS/SSL usam hostname cru;
    // HTTP exige URL completa (sem default sensato — exige input).
    const rawTarget =
      parsed.data.target ?? (kind === 'http' ? `https://${server.hostname}` : server.hostname);
    const { target, paramsJson } = validateProbePayload(kind, rawTarget, parsed.data.params);
    const nextRunAt = nextCronAfter(parsed.data.cronExpr);
    const defaultNameByKind: Record<string, string> = {
      icmp: 'Ping (ICMP)',
      http: 'HTTP check',
      tcp: 'TCP check',
      dns: 'DNS check',
      ssl_expiry: 'SSL expiry',
    };
    const created = await prisma.scheduledProxyProbe.create({
      data: {
        workspaceId: server.workspaceId,
        serverId: server.id,
        name: parsed.data.name ?? defaultNameByKind[kind] ?? 'Probe',
        kind,
        target,
        paramsJson,
        timeoutSec: parsed.data.timeoutSec ?? 8,
        cronExpr: parsed.data.cronExpr,
        enabled: parsed.data.enabled ?? true,
        nextRunAt,
      },
    });
    res.status(201).json(toProxyProbeDTO(created, server.publicId, server.label));
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/:id/scheduled-probes/:probeId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const probePublicId = (req.params.probeId ?? '').trim();
      if (!publicId || !probePublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const parsed = probeUpdateSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
      if (parsed.data.cronExpr && !isValidCron(parsed.data.cronExpr)) {
        throw new ValidationError(t('backend-api:common.invalid_cron', { expr: parsed.data.cronExpr }));
      }
      const server = await loadOwnedServer(req, publicId);
      const existing = await prisma.scheduledProxyProbe.findFirst({
        where: { publicId: probePublicId, serverId: server.id, workspaceId: server.workspaceId },
      });
      if (!existing) throw new NotFoundError(t('backend-api:servers.probe_missing'));
      const data: Record<string, unknown> = {};
      if (parsed.data.name !== undefined) data.name = parsed.data.name;
      if (parsed.data.timeoutSec !== undefined) data.timeoutSec = parsed.data.timeoutSec;
      if (parsed.data.enabled !== undefined) data.enabled = parsed.data.enabled;
      if (parsed.data.cronExpr !== undefined) {
        data.cronExpr = parsed.data.cronExpr;
        data.nextRunAt = nextCronAfter(parsed.data.cronExpr);
      }
      // Quando o user troca kind/target/params, revalidamos tudo junto —
      // params são interdependentes do kind, então mexer em qualquer um
      // exige re-validar o conjunto.
      if (
        parsed.data.kind !== undefined ||
        parsed.data.target !== undefined ||
        parsed.data.params !== undefined
      ) {
        const nextKind = (parsed.data.kind ?? existing.kind) as
          | 'icmp' | 'http' | 'tcp' | 'dns' | 'ssl_expiry';
        const nextTarget = parsed.data.target ?? existing.target;
        let nextParams: Record<string, unknown> | undefined = parsed.data.params;
        if (nextParams === undefined && existing.paramsJson) {
          try {
            nextParams = JSON.parse(existing.paramsJson) as Record<string, unknown>;
          } catch {
            nextParams = undefined;
          }
        }
        const validated = validateProbePayload(nextKind, nextTarget, nextParams);
        data.kind = nextKind;
        data.target = validated.target;
        data.paramsJson = validated.paramsJson;
      }
      const updated = await prisma.scheduledProxyProbe.update({
        where: { id: existing.id },
        data,
      });
      res.json(toProxyProbeDTO(updated, server.publicId, server.label));
    } catch (err) {
      next(err);
    }
  },
);

router.delete(
  '/:id/scheduled-probes/:probeId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const probePublicId = (req.params.probeId ?? '').trim();
      if (!publicId || !probePublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const server = await loadOwnedServer(req, publicId);
      const existing = await prisma.scheduledProxyProbe.findFirst({
        where: { publicId: probePublicId, serverId: server.id, workspaceId: server.workspaceId },
      });
      if (!existing) throw new NotFoundError(t('backend-api:servers.probe_missing'));
      await prisma.scheduledProxyProbe.delete({ where: { id: existing.id } });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
);

/** Dispara um probe NOW e grava o resultado. */
router.post(
  '/:id/scheduled-probes/:probeId/run-now',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const probePublicId = (req.params.probeId ?? '').trim();
      if (!publicId || !probePublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const server = await loadOwnedServer(req, publicId);
      const probe = await prisma.scheduledProxyProbe.findFirst({
        where: { publicId: probePublicId, serverId: server.id, workspaceId: server.workspaceId },
      });
      if (!probe) throw new NotFoundError(t('backend-api:servers.probe_missing'));
      // Ping ICMP. `target` pode vir como URL legacy — extrai host.
      const host = probe.target.replace(/^https?:\/\//i, '').split('/')[0]!.split(':')[0]!;
      const result = await pingHost(host, { timeoutSec: probe.timeoutSec });
      const latencyMs = result.latencyMs != null ? Math.round(result.latencyMs) : null;
      const statusEncoded = Math.round(result.lossPct * 100);
      const now = new Date();
      await prisma.$transaction([
        prisma.proxyProbeResult.create({
          data: {
            probeId: probe.id,
            workspaceId: probe.workspaceId,
            serverId: probe.serverId,
            at: now,
            ok: result.ok,
            latencyMs,
            status: statusEncoded,
            observedRemoteIp: null,
            error: result.error,
          },
        }),
        prisma.scheduledProxyProbe.update({
          where: { id: probe.id },
          data: {
            lastRunAt: now,
            lastLatencyMs: latencyMs,
            lastStatus: statusEncoded,
            lastOk: result.ok,
            lastError: result.error,
          },
        }),
      ]);
      res.json({
        ok: result.ok,
        latencyMs,
        status: statusEncoded,
        observedRemoteIp: null,
        error: result.error,
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Histórico de resultados — pontos pro gráfico de latência. Default
 * últimos 200 (≈3h@1min) ordenados crescente pra plottar direto.
 * `?sinceMin=N` filtra por janela.
 */
router.get(
  '/:id/scheduled-probes/:probeId/results',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const probePublicId = (req.params.probeId ?? '').trim();
      if (!publicId || !probePublicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const server = await loadOwnedServer(req, publicId);
      const probe = await prisma.scheduledProxyProbe.findFirst({
        where: { publicId: probePublicId, serverId: server.id, workspaceId: server.workspaceId },
        select: { id: true },
      });
      if (!probe) throw new NotFoundError(t('backend-api:servers.probe_missing'));
      const sinceMin = req.query.sinceMin ? Number(req.query.sinceMin) : null;
      const where: Record<string, unknown> = { probeId: probe.id };
      if (sinceMin && Number.isFinite(sinceMin) && sinceMin > 0) {
        where.at = { gte: new Date(Date.now() - sinceMin * 60_000) };
      }
      const rows = await prisma.proxyProbeResult.findMany({
        where,
        orderBy: { at: 'asc' },
        take: 1000,
        select: {
          at: true,
          ok: true,
          latencyMs: true,
          status: true,
          observedRemoteIp: true,
          error: true,
        },
      });
      res.json(
        rows.map((r) => ({
          at: r.at.toISOString(),
          ok: r.ok,
          latencyMs: r.latencyMs,
          status: r.status,
          observedRemoteIp: r.observedRemoteIp,
          error: r.error,
        })),
      );
    } catch (err) {
      next(err);
    }
  },
);

export default router;
