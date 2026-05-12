/**
 * Pure parsers for WHM JSON responses. Each function takes an `unknown` (the
 * raw envelope as the server returned it) and produces a typed domain model.
 * No I/O, no exceptions — invalid shapes return safe defaults so a single bad
 * response doesn't tank the whole collection.
 *
 * These are reused by:
 *   - `lib/whm.ts` after an HTTPS probe to api:2087 (external collector)
 *   - `routes/agent.ts` when the agent sends `whmRaw` (locally-collected via
 *     `/usr/local/cpanel/bin/whmapi1`) — same JSON shape, no HTTP involved
 */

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
} from '@repo/types';

// ── helpers ─────────────────────────────────────────────────────────

export function asBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v !== '0' && v.toLowerCase() !== 'false' && v !== '';
  return false;
}

export function asNumber(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function parseSize(raw: unknown): number {
  if (typeof raw !== 'string') return 0;
  const m = /^([\d.]+)\s*([KMGT]?)/.exec(raw.trim());
  if (!m) return 0;
  const n = Number.parseFloat(m[1]!);
  const unit = m[2] ?? 'M';
  switch (unit) {
    case 'K':
      return Math.round(n / 1024);
    case 'M':
      return Math.round(n);
    case 'G':
      return Math.round(n * 1024);
    case 'T':
      return Math.round(n * 1024 * 1024);
    default:
      return Math.round(n);
  }
}

// Walks `raw.data` or `raw` itself — some WHM endpoints flatten the envelope.
function unwrap(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'data' in raw) {
    return (raw as { data: unknown }).data;
  }
  return raw;
}

function asArray<T = unknown>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

// ── parsers ──────────────────────────────────────────────────────────

export function parseVersion(raw: unknown): string | null {
  const d = asObj(unwrap(raw));
  const v = d.version;
  return typeof v === 'string' ? v : null;
}

export function parseHostname(raw: unknown): string | null {
  const d = asObj(unwrap(raw));
  const v = d.hostname;
  return typeof v === 'string' ? v : null;
}

export function parseLoadAvg(raw: unknown): {
  one: number | null;
  five: number | null;
  fifteen: number | null;
} {
  // `loadavg` sometimes flattens (no `.data`) — accept both.
  const d = asObj(unwrap(raw)) as Record<string, unknown>;
  const top = asObj(raw) as Record<string, unknown>;
  const pick = (k: string) => asNumber(d[k] ?? top[k]);
  return { one: pick('one'), five: pick('five'), fifteen: pick('fifteen') };
}

export function parseAccounts(raw: unknown): ServerAccountSnapshot[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.acct).map((a) => ({
    user: typeof a.user === 'string' ? a.user : '',
    domain: typeof a.domain === 'string' ? a.domain : '',
    diskUsedMB: parseSize(a.diskused),
    bandwidthMB: parseSize(a.bwused),
    plan: typeof a.plan === 'string' ? a.plan : null,
    startDate: typeof a.startdate === 'string' ? a.startdate : null,
    email:
      typeof a.email === 'string' && a.email !== '*unknown*' && a.email.length > 0
        ? a.email
        : null,
    ip: typeof a.ip === 'string' ? a.ip : null,
    partition: typeof a.partition === 'string' ? a.partition : null,
    suspended: asBool(a.suspended),
    suspendReason:
      typeof a.suspendreason === 'string' && a.suspendreason !== 'not suspended'
        ? a.suspendreason
        : null,
    theme: typeof a.theme === 'string' ? a.theme : null,
    inodesUsed:
      typeof a.inodesused === 'number'
        ? a.inodesused
        : typeof a.inodesused === 'string' && a.inodesused.length > 0
          ? Number.parseInt(a.inodesused, 10)
          : null,
  }));
}

export function parseServices(raw: unknown): ServerService[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.service).map((s) => ({
    name: typeof s.name === 'string' ? s.name : '',
    displayName: typeof s.display_name === 'string' ? s.display_name : null,
    running: asBool(s.running),
    installed: asBool(s.installed),
    monitored: asBool(s.monitored),
    enabled: asBool(s.enabled),
    type: typeof s.type === 'string' ? s.type : null,
  }));
}

export function parseIPs(raw: unknown): ServerIP[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.ip).map((i) => ({
    ip: typeof i.ip === 'string' ? i.ip : '',
    publicIp: typeof i.public_ip === 'string' ? i.public_ip : null,
    netmask: typeof i.netmask === 'string' ? i.netmask : null,
    network: typeof i.network === 'string' ? i.network : null,
    interface: typeof i.if === 'string' ? i.if : null,
    used: asBool(i.used),
    isMain: asBool(i.mainaddr),
    isDedicated: asBool(i.dedicated),
    active: asBool(i.active),
  }));
}

export function parseFeaturesCount(raw: unknown): number | null {
  const d = asObj(unwrap(raw));
  const apps = d.app;
  return Array.isArray(apps) ? apps.length : null;
}

export function parseBackupDestinations(raw: unknown): BackupDestination[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.backups).map((b) => ({
    id: typeof b.id === 'string' ? b.id : String(b.id ?? ''),
    name: typeof b.name === 'string' ? b.name : '',
    type: typeof b.type === 'string' ? b.type : '',
    disabled: asBool(b.disabled),
  }));
}

export function parseSSLCerts(raw: unknown, nowMs = Date.now()): SSLCert[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.crt).map((c) => {
    const domain =
      (typeof c.domain === 'string' ? c.domain : null) ??
      (typeof c.domains === 'string' ? c.domains : '') ??
      '';
    const issuer =
      (typeof c['issuer.organizationName'] === 'string'
        ? (c['issuer.organizationName'] as string)
        : null) ?? (typeof c.issuer === 'string' ? c.issuer : '');
    const expiresRaw = c.not_after;
    let expiresAt: string | null = null;
    let daysToExpire: number | null = null;
    if (expiresRaw != null) {
      const ms =
        typeof expiresRaw === 'number'
          ? expiresRaw * 1000
          : Number.parseInt(String(expiresRaw), 10) * 1000;
      if (Number.isFinite(ms)) {
        expiresAt = new Date(ms).toISOString();
        daysToExpire = Math.round((ms - nowMs) / 86400000);
      }
    }
    return {
      domain,
      issuer,
      expiresAt,
      daysToExpire,
      isWildcard: domain.startsWith('*.'),
      user: typeof c.user === 'string' ? c.user : null,
    };
  });
}

export function parseAutoSSLProblems(raw: unknown): AutoSSLProblem[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.problems).map((p) => {
    const t = p.time_detected;
    let detectedAt: string | null = null;
    if (t != null) {
      const ms = typeof t === 'number' ? t * 1000 : Number.parseInt(String(t), 10) * 1000;
      if (Number.isFinite(ms)) detectedAt = new Date(ms).toISOString();
    }
    return {
      user: typeof p.user === 'string' ? p.user : '',
      domain: typeof p.domain === 'string' ? p.domain : '',
      problem: typeof p.problem === 'string' ? p.problem : 'unknown',
      detectedAt,
    };
  });
}

export function parseResellers(raw: unknown, accounts: ServerAccountSnapshot[]): Reseller[] {
  const d = asObj(unwrap(raw));
  const names = asArray<string>(d.reseller).filter((n): n is string => typeof n === 'string');
  const out: Reseller[] = names.map((name) => ({
    user: name.toLowerCase(),
    accountCount: 0,
    diskUsedMB: 0,
    bandwidthMB: 0,
  }));
  if (accounts.length > 0 && !out.some((r) => r.user === 'root')) {
    out.unshift({
      user: 'root',
      accountCount: accounts.length,
      diskUsedMB: accounts.reduce((s, a) => s + a.diskUsedMB, 0),
      bandwidthMB: accounts.reduce((s, a) => s + a.bandwidthMB, 0),
    });
  }
  return out;
}

export function parseMailQueueSize(raw: unknown): number | null {
  const d = asObj(unwrap(raw));
  return asNumber(d.count);
}

export function parseDnsZones(raw: unknown): DnsZone[] {
  const d = asObj(unwrap(raw));
  return asArray<Record<string, unknown>>(d.zone).map((z) => ({
    domain:
      (typeof z.domain === 'string' ? z.domain : null) ??
      (typeof z.zone === 'string' ? z.zone : '') ??
      '',
    serial: z.serialnum != null ? String(z.serialnum) : null,
  }));
}

export function parsePHPInstalled(raw: unknown): string[] {
  const d = asObj(unwrap(raw));
  return asArray<string>(d.versions).filter((v): v is string => typeof v === 'string');
}

export function parsePHPHandlers(raw: unknown): Map<string, { handler: string | null; available: string[] }> {
  const d = asObj(unwrap(raw));
  const map = new Map<string, { handler: string | null; available: string[] }>();
  for (const v of asArray<Record<string, unknown>>(d.version_handlers)) {
    const version = typeof v.version === 'string' ? v.version : null;
    if (!version) continue;
    map.set(version, {
      handler: typeof v.current_handler === 'string' ? v.current_handler : null,
      available: asArray<string>(v.available_handlers).filter((x): x is string => typeof x === 'string'),
    });
  }
  return map;
}

export function combinePHPVersions(installed: string[], handlers: ReturnType<typeof parsePHPHandlers>): ServerPHPVersion[] {
  return installed.map((version) => {
    const h = handlers.get(version);
    return {
      version,
      handler: h?.handler ?? null,
      availableHandlers: h?.available ?? [],
    };
  });
}

// ── Bundle parser ────────────────────────────────────────────────────
// Takes the raw bag the agent sends in heartbeat.whmRaw — each key is a WHM
// function name, value is whatever `whmapi1 --output=jsonpretty` returned.
// Maps everything into the same domain types the HTTPS path produces, so
// downstream code (toServerDTO, snapshot persistence) doesn't care which
// source it came from.

export interface WhmRawBag {
  version?: unknown;
  gethostname?: unknown;
  loadavg?: unknown;
  listaccts?: unknown;
  servicestatus?: unknown;
  listips?: unknown;
  php_get_installed_versions?: unknown;
  php_get_handlers?: unknown;
  applist?: unknown;
  backup_destination_list?: unknown;
  listcrts?: unknown;
  get_autossl_problems?: unknown;
  listresellers?: unknown;
  exim_mailqueue_count?: unknown;
  listzones?: unknown;
  [k: string]: unknown;
}

export interface ParsedWhmBundle {
  cpanelVersion: string | null;
  hostname: string | null;
  loadAvg: { one: number | null; five: number | null; fifteen: number | null };
  accounts: ServerAccountSnapshot[];
  services: ServerService[];
  ips: ServerIP[];
  phpVersions: ServerPHPVersion[];
  cpanelFeaturesCount: number | null;
  backups: BackupDestination[];
  certs: SSLCert[];
  autosslProblems: AutoSSLProblem[];
  resellers: Reseller[];
  mailQueueSize: number | null;
  dnsZones: DnsZone[];
}

export function parseWhmRaw(bag: WhmRawBag): ParsedWhmBundle {
  const accounts = bag.listaccts != null ? parseAccounts(bag.listaccts) : [];
  const phpInstalled = bag.php_get_installed_versions != null ? parsePHPInstalled(bag.php_get_installed_versions) : [];
  const phpHandlers =
    bag.php_get_handlers != null ? parsePHPHandlers(bag.php_get_handlers) : new Map();
  return {
    cpanelVersion: bag.version != null ? parseVersion(bag.version) : null,
    hostname: bag.gethostname != null ? parseHostname(bag.gethostname) : null,
    loadAvg: bag.loadavg != null ? parseLoadAvg(bag.loadavg) : { one: null, five: null, fifteen: null },
    accounts,
    services: bag.servicestatus != null ? parseServices(bag.servicestatus) : [],
    ips: bag.listips != null ? parseIPs(bag.listips) : [],
    phpVersions: combinePHPVersions(phpInstalled, phpHandlers),
    cpanelFeaturesCount: bag.applist != null ? parseFeaturesCount(bag.applist) : null,
    backups: bag.backup_destination_list != null ? parseBackupDestinations(bag.backup_destination_list) : [],
    certs: bag.listcrts != null ? parseSSLCerts(bag.listcrts) : [],
    autosslProblems: bag.get_autossl_problems != null ? parseAutoSSLProblems(bag.get_autossl_problems) : [],
    resellers: bag.listresellers != null ? parseResellers(bag.listresellers, accounts) : [],
    mailQueueSize: bag.exim_mailqueue_count != null ? parseMailQueueSize(bag.exim_mailqueue_count) : null,
    dnsZones: bag.listzones != null ? parseDnsZones(bag.listzones) : [],
  };
}
