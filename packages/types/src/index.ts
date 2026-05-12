export type ServerStatus = 'ok' | 'warn' | 'crit' | 'info' | 'idle';

export type PanelKind = 'cpanel' | 'plesk';

export interface Provider {
  id: string;
  name: string;
  region: string;
}

export interface Panel {
  kind: PanelKind;
  label: string;
  version: string;
}

export interface BackupInfo {
  size: string;
  at: string;
  ok: boolean;
  dest: string;
  lock: boolean;
  retention: string;
}

export interface CertInfo {
  days: number;
}

export interface LicenseInfo {
  type: string;
  expires: string;
  status: 'ativa' | 'expirando';
}

export interface Server {
  id: number;
  hostname: string;
  short: string;
  domain: string;
  panel: Panel;
  provider: Provider;
  status: ServerStatus;
  accounts: number;
  cpu: number;
  ram: number;
  disk: number;
  io: number;
  uptime: number;
  heart: string;
  ip: string;
  ipPriv: string;
  sparkline: number[];
  backup: BackupInfo;
  cert: CertInfo;
  os: string;
  kernel: string;
  db: string;
  mta: string;
  license: LicenseInfo;
}

export interface Account {
  user: string;
  domain: string;
  disk: string;
  bw: string;
}

export type ActivityKind = 'ok' | 'warn' | 'crit' | 'info';

export interface ActivityItem {
  t: string;
  kind: ActivityKind;
  msg: string;
  detail: string;
}

export interface BackupHistoryItem {
  date: string;
  size: number;
  dur: number;
  ok: boolean;
}

export type BackupHeatmapCell = 'ok' | 'late' | 'partial' | 'fail';

export interface BackupTimelinePoint {
  label: string;
  ok: number;
  fail: number;
}

// ── API DTOs ────────────────────────────────────────────────────────

export interface ServerAccountSnapshot {
  user: string;
  domain: string;
  diskUsedMB: number;
  bandwidthMB: number;
  plan: string | null;
  startDate: string | null;
  email: string | null;
  ip: string | null;
  partition: string | null;
  suspended: boolean;
  suspendReason: string | null;
  theme: string | null;
  inodesUsed: number | null;
}

export interface ServerService {
  name: string;
  displayName: string | null;
  running: boolean;
  installed: boolean;
  monitored: boolean;
  enabled: boolean;
  type: string | null;
}

export interface ServerIP {
  ip: string;
  publicIp: string | null;
  netmask: string | null;
  network: string | null;
  interface: string | null;
  used: boolean;
  isMain: boolean;
  isDedicated: boolean;
  active: boolean;
}

export interface ServerPHPVersion {
  version: string;
  handler: string | null;
  availableHandlers: string[];
}

export interface ServerSnapshotDTO {
  collectedAt: string;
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
  accounts: ServerAccountSnapshot[];
  services: ServerService[];
  ips: ServerIP[];
  phpVersions: ServerPHPVersion[];
  cpanelFeaturesCount: number | null;
  errors: string[];

  // OS-level — populated by the agent, null on WHM-only servers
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
  filesystems: ServerFilesystem[];
  interfaces: ServerInterface[];
  processes: ServerProcess[];
  diskstats: ServerDiskstat[];
  mdadm: ServerMdArray[];
  panels: ServerDetectedPanel[];

  // WHM-side enrichments
  backups: BackupDestination[];
  certs: SSLCert[];
  autosslProblems: AutoSSLProblem[];
  resellers: Reseller[];
  mailQueueSize: number | null;
  dnsZones: DnsZone[];

  source: 'whm' | 'agent' | 'merged';
}

export type ServerMode = 'agent-only' | 'whm-only' | 'both' | 'pending';

export interface ServerDTO {
  id: number;
  label: string;
  hostname: string;
  /** Null until WHM credentials are added. */
  port: number | null;
  username: string | null;
  group: string | null;
  insecureTLS: boolean;
  /** True once an apiToken is on file for the panel side. */
  hasWhmCredentials: boolean;
  /** True when the agent is collecting WHM data locally via whmapi1 — no external token needed. */
  hasLocalWhm: boolean;
  /** Convenience flag: agent saw a panel but neither credentials nor local-whm is available. */
  needsPanelCredentials: boolean;
  /** Derived: where this server gets its data from. */
  mode: ServerMode;
  createdAt: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  latestSnapshot: ServerSnapshotDTO | null;
  agent: AgentInfoDTO;
}

// ── Administration: AI settings ───────────────────────────────────

export type AIProvider = 'ollama' | 'openai' | 'anthropic' | 'vllm';

export interface AIListModelsInput {
  provider?: AIProvider;
  apiKey?: string;
  baseUrl?: string | null;
}

export interface AIListModelsResult {
  ok: boolean;
  provider: AIProvider;
  models: string[];
  /** Convenience: total available. */
  count: number;
  latencyMs: number;
  error: string | null;
}

export interface AISettingsDTO {
  provider: AIProvider;
  baseUrl: string | null;
  model: string | null;
  active: boolean;
  /** True if an API key is stored — the key itself is never returned. */
  hasApiKey: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AISettingsUpdateInput {
  provider?: AIProvider;
  /** Send empty string to clear, omit to keep existing. */
  apiKey?: string;
  baseUrl?: string | null;
  model?: string | null;
  active?: boolean;
}

export interface AITestInput {
  /** Optional: test transient values without saving them first. Falls back to
   * persisted settings for any field omitted. */
  provider?: AIProvider;
  apiKey?: string;
  baseUrl?: string | null;
  model?: string | null;
}

export interface AITestResult {
  ok: boolean;
  provider: AIProvider;
  model: string | null;
  latencyMs: number;
  reply: string | null;
  error: string | null;
}

export interface AIChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AIChatInput {
  messages: AIChatMessage[];
}

export interface AIChatReply {
  ok: boolean;
  provider: AIProvider;
  model: string | null;
  latencyMs: number;
  reply: string | null;
  error: string | null;
}

// ── Auth ──────────────────────────────────────────────────────────

export type UserRole = 'admin' | 'user';

export interface UserDTO {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface UserPreferences {
  dark: boolean;
  accent: string;
  displayFont: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: UserDTO;
}

export interface CreateServerInput {
  label: string;
  hostname: string;
  group?: string | null;
  /** Optional from day 1 — agent-first flow can create a server without WHM. */
  port?: number;
  username?: string;
  apiToken?: string;
  insecureTLS?: boolean;
}

export interface AddWhmCredentialsInput {
  port?: number;
  username?: string;
  apiToken: string;
  insecureTLS?: boolean;
}

// ── History (time-series) ──────────────────────────────────────────

export type HistoryMetric =
  | 'cpuPct'
  | 'ramPct'
  | 'loadAvg1'
  | 'pingLatencyMs'
  | 'connCount'
  | 'diskUsedPct';

export interface HistoryPoint {
  t: string; // ISO timestamp at bucket start
  v: number | null;
}

export interface HistorySeries {
  metric: HistoryMetric;
  unit: string;
  /** Last datapoint convenience for sparkline headers. */
  current: number | null;
  /** Min/max across the returned window, for axis scaling. */
  min: number | null;
  max: number | null;
  points: HistoryPoint[];
}

export interface HistoryResponse {
  serverId: number;
  since: string;
  until: string;
  bucketSec: number;
  series: HistorySeries[];
}

// ── Agent ──────────────────────────────────────────────────────────

export interface ServerFilesystem {
  mount: string;
  fs: string;
  totalKB: number;
  usedKB: number;
  inodesTotal: number | null;
  inodesUsed: number | null;
}

export interface ServerInterface {
  name: string;
  rxBytes: number;
  txBytes: number;
}

export interface ServerProcess {
  pid: number;
  ppid: number;
  user: string;
  cpuPct: number;
  memPct: number;
  rssKB: number;
  cmd: string;
}

export interface ServerDiskstat {
  device: string;
  readsCompleted: number;
  writesCompleted: number;
  sectorsRead: number;
  sectorsWritten: number;
}

export interface ServerMdArray {
  name: string;     // e.g. md0
  state: string;    // active, degraded, etc.
  level: string | null;
  members: string[];
}

// WHM-side enrichments
export interface BackupDestination {
  id: string;
  name: string;
  type: string;
  disabled: boolean;
}

export interface SSLCert {
  domain: string;
  issuer: string;
  expiresAt: string | null;
  daysToExpire: number | null;
  isWildcard: boolean;
  user: string | null;
}

export interface AutoSSLProblem {
  user: string;
  domain: string;
  problem: string;
  detectedAt: string | null;
}

export interface Reseller {
  user: string;
  accountCount: number;
  diskUsedMB: number;
  bandwidthMB: number;
}

export interface DnsZone {
  domain: string;
  serial: string | null;
}

// Panels the agent detected on the host. The UI uses `needsCredentials` to
// prompt the user to add the right API token after the first heartbeat.
export type DetectedPanelKind = 'cpanel' | 'plesk' | 'directadmin';

export interface ServerDetectedPanel {
  kind: DetectedPanelKind;
  version: string | null;
  port: number | null;
}

// What the agent sends every minute. Numbers are flat ints/floats so the
// schema is forgiving — agent's bash arithmetic doesn't have to be perfect.
export interface AgentHeartbeat {
  agentVersion: string;
  hostname: string;
  osRelease: string | null;
  kernel: string | null;
  uptimeSec: number | null;
  loadAvg1: number | null;
  loadAvg5: number | null;
  loadAvg15: number | null;
  cpuModel: string | null;
  cpuCores: number | null;
  cpuMHz: number | null;
  cpuPct: number | null;
  ramTotalKB: number | null;
  ramUsedKB: number | null;
  ramCachedKB: number | null;
  swapTotalKB: number | null;
  swapUsedKB: number | null;
  fdUsed: number | null;
  fdMax: number | null;
  pingLatencyMs: number | null;
  connCount: number | null;
  sshSessions: number | null;
  filesystems: ServerFilesystem[];
  interfaces: ServerInterface[];
  processes: ServerProcess[];
  diskstats: ServerDiskstat[];
  mdadm: ServerMdArray[];
  panels: ServerDetectedPanel[];
  /**
   * Raw WHM responses collected locally by the agent via `whmapi1`. Each key
   * is a function name (e.g. "listaccts", "servicestatus"), each value is the
   * raw JSON envelope WHM returned. Empty / absent when the server isn't
   * cPanel or when the agent couldn't reach the binary.
   */
  whmRaw?: Record<string, unknown>;
  /**
   * Saída crua das queries `plesk db` feitas localmente pelo agent. Cada
   * chave é o nome lógico da query (ex.: "subscriptions", "dnsZones") com
   * o resultado tab-separated lido como linhas/colunas. Backend tem um
   * parser que vira `accountsJson`/`dnsZonesJson` no Snapshot. Ausente
   * quando o host não é Plesk.
   */
  pleskRaw?: Record<string, unknown> | null;
  /**
   * Resultado do checklist de segurança. O agent só preenche a cada N ciclos
   * (cada ~10min) — fica null nos demais heartbeats e o backend mantém o
   * último report válido.
   */
  securityAudit?: SecurityAuditReport | null;
  /**
   * Lista de pacotes pendentes de atualização. Coletado do cache local do
   * gerenciador (apt/dnf/zypper) a cada ~1h. Refresh dos metadados é feito
   * 1x/24h pelo próprio agent ou sob demanda via task. Null nos heartbeats
   * intermediários — backend mantém o último válido.
   */
  packageUpdates?: PackageUpdatesReport | null;
  /**
   * Serviços systemd enabled. Usado quando o servidor NÃO é cPanel — pra
   * cPanel a lista vem do WHM `servicestatus`. Vazio quando systemd não
   * está disponível.
   */
  systemdServices?: ServerService[];
}

// ── Package updates ───────────────────────────────────────────────────────

export type PackageManager = 'apt' | 'dnf' | 'yum' | 'zypper' | 'unknown';

export interface PackageUpdate {
  name: string;
  current: string | null;
  available: string;
  repo: string | null;
  /** True se vier de um repo de segurança (apt: `-security`/`-updates`,
   * dnf: `--security`, zypper: pattern). */
  security: boolean;
}

export interface PackageUpdatesReport {
  collectedAt: string;
  /** Última vez que o agent rodou `apt update`/`zypper ref` (ISO). null se
   * nunca refrescou. */
  lastRefreshedAt: string | null;
  manager: PackageManager;
  distro: string | null;
  updates: PackageUpdate[];
  /** Indica se o agent encontrou erro no probe (ex.: gerenciador não
   * instalado). Quando true, `updates` é vazio mas reportamos pra UI. */
  error: string | null;
}

// ── Alertas (threshold engine) ────────────────────────────────────────────

export type AlertSeverity = 'critical' | 'warning' | 'info';

/**
 * IDs estáveis das regras. Renomear quebra histórico — adicione novos.
 * Mapping pra `Alert.ruleId` no banco.
 */
export type AlertRuleId =
  | 'disk_critical'
  | 'disk_high'
  | 'agent_offline'
  | 'security_fail'
  | 'security_warn'
  | 'updates_security'
  | 'updates_stale'
  | 'ram_high'
  | 'load_high';

export interface AlertDTO {
  id: number;
  serverId: number;
  /** Útil pra mostrar contexto na lista global de alertas. */
  serverLabel: string;
  ruleId: AlertRuleId;
  severity: AlertSeverity;
  title: string;
  message: string;
  found: string | null;
  triggeredAt: string;
  resolvedAt: string | null;
}

// ── Security audit ────────────────────────────────────────────────────────

/**
 * Identificadores estáveis dos checks. Se renomear, quebra histórico — só
 * acrescente novos.
 */
export type SecurityCheckId =
  | 'ssh_root_login'
  | 'ssh_password_auth'
  | 'ssh_port'
  | 'uid_zero_accounts'
  | 'firewall_active'
  | 'fail2ban_active'
  | 'shadow_perms'
  | 'sudoers_perms';

export type SecurityCheckStatus = 'pass' | 'fail' | 'warn' | 'unknown';

export type SecuritySeverity = 'high' | 'medium' | 'low';

export interface SecurityCheckResult {
  id: SecurityCheckId;
  /** Rótulo curto exibido na UI (pt-BR). */
  label: string;
  severity: SecuritySeverity;
  status: SecurityCheckStatus;
  /** Valor encontrado, ex.: "yes", "22", "root, foo (uid 0)". Pode ser null se
   * o agent não conseguiu detectar. */
  found: string | null;
  /** Valor esperado/seguro, ex.: "no", "≥1024", "440". */
  expected: string | null;
  /** Detalhe livre (motivo do warn/fail, ou comando que falhou). */
  detail?: string | null;
}

export interface SecurityAuditReport {
  /** Quando o agent rodou o audit (ISO). */
  collectedAt: string;
  /** Versão do conjunto de checks — útil pra invalidar histórico se
   * mudarmos a semântica de um id. */
  version: number;
  checks: SecurityCheckResult[];
}

export interface AgentInfoDTO {
  installed: boolean;
  online: boolean;
  lastSeenAt: string | null;
  version: string | null;
}

// Tools the worker can run on the host. Each tool has a fixed param schema
// validated server-side before being queued. New tools land here + on the
// agent side simultaneously.
export type AgentToolName =
  | 'ping'
  | 'list_processes'
  | 'tail_log'
  | 'plesk_login'
  | 'package_updates_refresh'
  | 'package_apply_updates';

export interface AgentTaskDTO {
  id: number;
  serverId: number;
  tool: AgentToolName;
  params: Record<string, unknown>;
  status: 'pending' | 'claimed' | 'done' | 'failed' | 'expired';
  createdAt: string;
  claimedAt: string | null;
  completedAt: string | null;
  ok: boolean | null;
  output: unknown;
  error: string | null;
  durationMs: number | null;
  /** Log streaming acumulado durante a execução. Cresce em tempo real
   * enquanto a task está `claimed` — útil pra terminal ao vivo (apt upgrade
   * etc). Null pra tasks que não fazem streaming. */
  outputLog?: string | null;
}

export interface AgentTaskCreateInput {
  tool: AgentToolName;
  params?: Record<string, unknown>;
}

// Queue pull (agent → backend "give me work")
export interface AgentTaskClaim {
  id: number;
  tool: AgentToolName;
  params: Record<string, unknown>;
}

// Result push (agent → backend "here's what came back")
export interface AgentTaskCompletion {
  ok: boolean;
  output: unknown;
  error?: string | null;
  durationMs: number;
}

