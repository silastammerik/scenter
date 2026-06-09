import type {
  AutoSSLProblem,
  BackupDestination,
  DnsZone,
  Reseller,
  SSLCert,
  ServerAccountSnapshot,
  ServerIP,
  ServerPHPVersion,
  ServerService,
  ServerSnapshotDTO,
} from '@repo/types';
import { UpstreamError } from '@/lib/errors';
import { lenientHttpsGet } from '@/lib/lenientHttps';
import {
  combinePHPVersions,
  parseAccounts as parseAccountsRaw,
  parseAutoSSLProblems as parseAutoSSLProblemsRaw,
  parseBackupDestinations as parseBackupDestinationsRaw,
  parseDnsZones as parseDnsZonesRaw,
  parseFeaturesCount,
  parseHostname,
  parseIPs as parseIPsRaw,
  parseLoadAvg,
  parseMailQueueSize,
  parsePHPHandlers,
  parsePHPInstalled,
  parseResellers as parseResellersRaw,
  parseSSLCerts,
  parseServices as parseServicesRaw,
  parseVersion,
} from '@/lib/whmParsers';

interface WhmConnection {
  hostname: string;
  port: number;
  username: string;
  apiToken: string;
  insecureTLS: boolean;
}

const DEFAULT_TIMEOUT_MS = 30_000;

async function whmCall<T>(conn: WhmConnection, fn: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`https://${conn.hostname}:${conn.port}/json-api/${fn}`);
  url.searchParams.set('api.version', '1');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  let res: Awaited<ReturnType<typeof lenientHttpsGet>>;
  try {
    res = await lenientHttpsGet({
      hostname: conn.hostname,
      port: conn.port,
      path: `${url.pathname}${url.search}`,
      headers: {
        Authorization: `whm ${conn.username}:${conn.apiToken}`,
        Accept: 'application/json',
        'User-Agent': 'sCenter/0.1',
        'Accept-Encoding': 'identity',
      },
      timeoutMs: DEFAULT_TIMEOUT_MS,
      insecureTLS: conn.insecureTLS,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new UpstreamError(`falha ao conectar em ${conn.hostname}:${conn.port} (${fn}): ${reason}`);
  }

  if (res.status >= 400) {
    throw new UpstreamError(`WHM ${fn} retornou HTTP ${res.status}`, res.body.slice(0, 500));
  }
  let body: unknown;
  try {
    body = JSON.parse(res.body);
  } catch {
    throw new UpstreamError(`WHM ${fn} não retornou JSON`, res.body.slice(0, 200));
  }
  if (typeof body === 'object' && body !== null && 'metadata' in body) {
    const meta = (body as { metadata: { result?: number; reason?: string } }).metadata;
    if (meta.result === 0) {
      throw new UpstreamError(`WHM ${fn}: ${meta.reason ?? 'erro desconhecido'}`);
    }
  }
  return body as T;
}

// All probes delegate to the pure parsers in `whmParsers.ts`. This keeps them
// in lockstep with the agent-side path (the agent ships raw JSON, the backend
// feeds it through the same parsers — no HTTP involved on that side).

export async function probeVersion(conn: WhmConnection): Promise<string> {
  const r = await whmCall<unknown>(conn, 'version');
  const v = parseVersion(r);
  if (!v) throw new UpstreamError('WHM version: resposta inesperada');
  return v;
}

export async function probeHostname(conn: WhmConnection): Promise<string> {
  const r = await whmCall<unknown>(conn, 'gethostname');
  const v = parseHostname(r);
  if (!v) throw new UpstreamError('WHM gethostname: resposta inesperada');
  return v;
}

export async function probeLoadAvg(
  conn: WhmConnection,
): Promise<{ one: number | null; five: number | null; fifteen: number | null }> {
  const r = await whmCall<unknown>(conn, 'loadavg');
  return parseLoadAvg(r);
}

export async function probeAccounts(conn: WhmConnection): Promise<ServerAccountSnapshot[]> {
  const r = await whmCall<unknown>(conn, 'listaccts');
  return parseAccountsRaw(r);
}

export async function probeServices(conn: WhmConnection): Promise<ServerService[]> {
  const r = await whmCall<unknown>(conn, 'servicestatus');
  return parseServicesRaw(r);
}

export async function probeIPs(conn: WhmConnection): Promise<ServerIP[]> {
  const r = await whmCall<unknown>(conn, 'listips');
  return parseIPsRaw(r);
}

export async function probeCpanelFeaturesCount(conn: WhmConnection): Promise<number> {
  const r = await whmCall<unknown>(conn, 'applist');
  return parseFeaturesCount(r) ?? 0;
}

export async function probeBackupDestinations(conn: WhmConnection): Promise<BackupDestination[]> {
  const r = await whmCall<unknown>(conn, 'backup_destination_list');
  return parseBackupDestinationsRaw(r);
}

export async function probeSSLCerts(conn: WhmConnection): Promise<SSLCert[]> {
  const r = await whmCall<unknown>(conn, 'listcrts');
  return parseSSLCerts(r);
}

export async function probeAutoSSLProblems(conn: WhmConnection): Promise<AutoSSLProblem[]> {
  const r = await whmCall<unknown>(conn, 'get_autossl_problems');
  return parseAutoSSLProblemsRaw(r);
}

export async function probeResellers(
  conn: WhmConnection,
  accounts: ServerAccountSnapshot[],
): Promise<Reseller[]> {
  const r = await whmCall<unknown>(conn, 'listresellers');
  return parseResellersRaw(r, accounts);
}

export async function probeMailQueueSize(conn: WhmConnection): Promise<number | null> {
  const r = await whmCall<unknown>(conn, 'exim_mailqueue_count');
  return parseMailQueueSize(r);
}

export async function probeDnsZones(conn: WhmConnection): Promise<DnsZone[]> {
  const r = await whmCall<unknown>(conn, 'listzones');
  return parseDnsZonesRaw(r);
}

export async function probePHPVersions(conn: WhmConnection): Promise<ServerPHPVersion[]> {
  const versionsRaw = await whmCall<unknown>(conn, 'php_get_installed_versions');
  const installed = parsePHPInstalled(versionsRaw);
  if (installed.length === 0) return [];
  let handlersMap = new Map<string, { handler: string | null; available: string[] }>();
  try {
    const h = await whmCall<unknown>(conn, 'php_get_handlers');
    handlersMap = parsePHPHandlers(h);
  } catch {
    // nice-to-have — bare versions if handlers endpoint is missing
  }
  return combinePHPVersions(installed, handlersMap);
}

export interface CollectResult {
  snapshot: Omit<ServerSnapshotDTO, 'collectedAt'>;
}

// Probes run sequentially. Some WHM builds throttle bursts of concurrent
// requests from the same IP, which surfaced as random "fetch failed" on
// servicestatus while neighbouring probes succeeded.
// Some WHM endpoints are present only on newer or specific cPanel builds.
// When a probe fails because the endpoint doesn't exist we log it as info but
// don't surface it as an error — the user can't do anything about it.
const OPTIONAL_PROBES = new Set(['get_autossl_problems', 'exim_mailqueue_count']);

function isUnknownAppError(msg: string): boolean {
  return /Unknown app/i.test(msg);
}

export async function collectServer(conn: WhmConnection): Promise<CollectResult> {
  const errors: string[] = [];
  const tryProbe = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (OPTIONAL_PROBES.has(name) && isUnknownAppError(msg)) {
        // Endpoint just isn't part of this cPanel build — silently skip.
        return null;
      }
      errors.push(`${name}: ${msg}`);
      return null;
    }
  };

  const version = await tryProbe('version', () => probeVersion(conn));
  const hostname = await tryProbe('hostname', () => probeHostname(conn));
  const load = await tryProbe('loadavg', () => probeLoadAvg(conn));
  const accounts = await tryProbe('listaccts', () => probeAccounts(conn));
  const services = await tryProbe('servicestatus', () => probeServices(conn));
  const ips = await tryProbe('listips', () => probeIPs(conn));
  const phpVersions = await tryProbe('php_get_installed_versions', () => probePHPVersions(conn));
  const cpanelFeaturesCount = await tryProbe('applist', () => probeCpanelFeaturesCount(conn));
  const backups = await tryProbe('backup_destination_list', () => probeBackupDestinations(conn));
  const certs = await tryProbe('listcrts', () => probeSSLCerts(conn));
  const autosslProblems = await tryProbe('get_autossl_problems', () => probeAutoSSLProblems(conn));
  const dnsZones = await tryProbe('listzones', () => probeDnsZones(conn));
  const mailQueueSize = await tryProbe('exim_mailqueue_count', () => probeMailQueueSize(conn));

  const accs = accounts ?? [];
  const accountsCollected = accounts !== null;
  const resellers = await tryProbe('listresellers', () => probeResellers(conn, accs));

  return {
    snapshot: {
      hostname,
      osRelease: null,
      kernel: null,
      loadAvg1: load?.one ?? null,
      loadAvg5: load?.five ?? null,
      loadAvg15: load?.fifteen ?? null,
      cpanelVersion: version,
      // Resolvido depois em toServerDTO usando o cache cpanelsync — aqui
      // só populamos null pra satisfazer o tipo no momento do collect.
      latestCpanelVersion: null,
      accountsTotal: accountsCollected ? accs.length : null,
      diskUsedMB: accountsCollected ? accs.reduce((sum, a) => sum + a.diskUsedMB, 0) : null,
      bandwidthMB: accountsCollected ? accs.reduce((sum, a) => sum + a.bandwidthMB, 0) : null,
      accounts: accs,
      services: services ?? [],
      ips: ips ?? [],
      phpVersions: phpVersions ?? [],
      cpanelFeaturesCount,
      errors,
      // WHM-side enrichments
      backups: backups ?? [],
      certs: certs ?? [],
      autosslProblems: autosslProblems ?? [],
      resellers: resellers ?? [],
      mailQueueSize: mailQueueSize ?? null,
      dnsZones: dnsZones ?? [],
      // OS-side fields belong to the agent — WHM collector leaves them null.
      ramTotalKB: null,
      ramUsedKB: null,
      ramCachedKB: null,
      swapTotalKB: null,
      swapUsedKB: null,
      cpuModel: null,
      cpuCores: null,
      cpuMHz: null,
      cpuPct: null,
      uptimeSec: null,
      fdUsed: null,
      fdMax: null,
      pingLatencyMs: null,
      connCount: null,
      sshSessions: null,
      // who só vem do agente; coleta WHM-only não tem sessões ativas.
      activeSessions: [],
      filesystems: [],
      interfaces: [],
      processes: [],
      diskstats: [],
      mdadm: [],
      panels: [],
      rebootRequired: null,
      rebootRequiredPkgs: [],
      primaryIp: null,
      publicIp4: null,
      publicIp6: null,
      securityCounts: null,
      source: 'whm',
    },
  };
}
