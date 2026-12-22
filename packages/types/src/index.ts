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

/** Tipo legado pra dados mockados da landing — diferente do ServerDTO real. */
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

// (Tipo legado pra dados mockados da home antiga. Mantido temporariamente
// até remover o uso. Ver ActivityDTO mais abaixo pro modelo real.)
export type MockActivityTone = 'ok' | 'warn' | 'crit' | 'info';

export interface ActivityItem {
  t: string;
  kind: MockActivityTone;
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
  /**
   * Versão mais nova publicada pelo cPanel dentro do MESMO major do
   * `cpanelVersion` instalado. null quando: não tem cPanel, já está na
   * mais nova, ou ainda não conseguimos consultar o feed cpanelsync.
   */
  latestCpanelVersion: string | null;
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
  /** Sessões ativas no momento da coleta (who): usuário, tty, origem, login. */
  activeSessions: ActiveSession[];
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

  /** Servidor precisa de reboot (kernel/libs core foram atualizadas
   *  mas ainda não aplicadas). null em servidores WHM-only (sem agent). */
  rebootRequired: boolean | null;
  /** Lista de pacotes que pediram o reboot — vazia quando não precisa. */
  rebootRequiredPkgs: string[];
  /** IP primário do servidor (interface local). Vem do agent — costuma ser
   *  privado (NAT). Use publicIp4/publicIp6 pro IP público. null sem agent. */
  primaryIp: string | null;
  /** IP público IPv4 (detectado pelo agent via echo no backend). null se n/d. */
  publicIp4: string | null;
  /** IP público IPv6 (detectado pelo agent). null se o host não tem v6. */
  publicIp6: string | null;

  /**
   * Contagem do último audit de segurança — derivada do `securityJson`.
   * Permite a tabela `/servers` mostrar "5 vulneráveis, 1 aviso" sem
   * baixar o report completo. Null quando não há audit ainda.
   */
  securityCounts: {
    fail: number;
    warn: number;
    pass: number;
    unknown: number;
  } | null;

  /** Ficha do Windows — só em servidores com o agente Windows. */
  windows?: WindowsSystemInfo | null;

  source: 'whm' | 'agent' | 'merged';
}

/** Família do sistema operacional, derivada do heartbeat do agente. */
export type OsFamily = 'linux' | 'windows';

/** Ficha do sistema enviada pelo agente Windows em todo heartbeat. */
export interface WindowsSystemInfo {
  /** "10.0.20348" */
  version?: string | null;
  /** "10.0.20348.2849" (versão + UBR). */
  build?: string | null;
  /** "21H2" */
  displayVersion?: string | null;
  /** "ServerStandard" */
  edition?: string | null;
  /** "Server", "Server Core" ou "Client". */
  installType?: string | null;
  isServer?: boolean;
  domain?: string | null;
  partOfDomain?: boolean;
  psVersion?: string | null;
}

export interface WindowsHotfix {
  /** "KB5031364" */
  id: string;
  description?: string | null;
  installedOn?: string | null;
}

export interface WindowsSoftware {
  name: string;
  version?: string | null;
  publisher?: string | null;
  /** "x64" | "x86" */
  arch?: string | null;
}

/** Inventário do Windows (enviado a cada ~6h). */
export interface WindowsInventoryDTO {
  collectedAt: string;
  hotfixes: WindowsHotfix[];
  software: WindowsSoftware[];
}

export type ServerMode = 'agent-only' | 'whm-only' | 'both' | 'pending';

export interface ServerDTO {
  /** publicId (cuid) — o id seguro pra URLs e ações externas. */
  id: string;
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
  /** Null enquanto o agente não mandou o primeiro heartbeat. */
  osFamily?: OsFamily | null;
}

// ── Administration: AI settings ───────────────────────────────────

export type AIProvider = 'ollama' | 'openai' | 'anthropic' | 'vllm' | 'gemini';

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

/**
 * Código de idioma do sCenter (ex: `pt-BR`, `en`, `es`). É o nome de uma pasta
 * em `apps/frontend/src/locales/`. É `string` de propósito: a comunidade
 * adiciona idiomas criando uma pasta, sem alterar tipos (docs/TRANSLATING.md).
 */
export type Locale = string;

export interface UserDTO {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  /**
   * URL https da foto de perfil. Preenchido quando o user logou via Google
   * (atualizado a cada login Google). null pra contas só com email+senha.
   */
  avatarUrl: string | null;
  createdAt: string;
}

export interface UserPreferences {
  dark: boolean;
  accent: string;
  displayFont: string;
  /**
   * Override do usuário pra visualização do feed "Atividade recente".
   * Quando undefined, o frontend usa o default do sistema. Sempre
   * clampado pelo `SystemSettingsDTO.activityRetentionMaxRows` /
   * `activityRetentionDays` no backend antes de retornar dados.
   */
  activityViewMaxCount?: number;
  activityViewMaxDays?: number;
  /**
   * Severidades de vulnerabilidade pelas quais o usuário quer ser notificado
   * por email. Default recomendado = só `critical` (evita avalanche). KEV já
   * cai em `critical` via override no matcher.
   */
  vulnNotifySeverities?: VulnSeverity[];
  /** Idioma do usuário. Source-of-truth pra emails (que não têm UI). No
   *  frontend, persistência cross-device — URL prefix tem prioridade. */
  locale?: Locale;
  /**
   * Auto-logout por inatividade (em minutos). Quando undefined, usa o default
   * do sistema (30). Range 5–480. É só a camada de UX/segurança no cliente — o
   * teto duro continua sendo o refresh token (7 dias) + logout-all.
   */
  sessionIdleTimeoutMin?: number;
  /**
   * Última versão de changelog/Novidades que o usuário visualizou. Usado pro
   * badge "novidade não vista" (mostra quando `latest !== este valor`).
   */
  changelogLastSeenVersion?: string;
  /**
   * Timestamp ISO da atividade mais recente que o usuário já viu no
   * sininho de notificações. Tudo com `occurredAt > notificationsLastSeenAt`
   * conta como não-lido (bolinha vermelha + filtro do dropdown).
   * Persistido server-side pra funcionar cross-device.
   */
  notificationsLastSeenAt?: string;
  /**
   * Habilita notificações nativas do browser pra alertas (abertos +
   * resolvidos). Requer também `Notification.permission === 'granted'` —
   * o toggle UI só liga quando ambas as condições são verdade.
   * Default false: o user precisa optar (e dar permissão) explicitamente.
   */
  notificationsBrowserEnabled?: boolean;
  /**
   * Timestamp ISO do último "digest" enviado (notification de resumo
   * de alertas críticos antigos). Usado pra rate-limit: dispara no
   * máximo 1× por dia, mesmo que o user abra o sCenter várias vezes.
   */
  notificationsLastDigestAt?: string;
}

export type VulnSeverity = 'critical' | 'high' | 'medium' | 'low';

/**
 * Configurações globais do sistema, expostas pela rota /api/admin/system
 * (admin-only). O frontend usa esses valores como teto do override
 * por-usuário e como default quando o usuário não personalizou.
 */
export interface SystemSettingsDTO {
  activityRetentionDays: number;
  activityRetentionMaxRows: number;
  brandAccent: string;
  brandFont: string;
  brandThemeDefault: 'dark' | 'light';
  /** Cron 5-field UTC pro probe HTTP default criado em cada servidor. */
  defaultPingCronExpr: string;
  /** Liga o botão "Gerar descrição com IA" no formulário de sugestão do roadmap. */
  roadmapAiDescribe: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

export interface SystemSettingsUpdateInput {
  activityRetentionDays?: number;
  activityRetentionMaxRows?: number;
  brandAccent?: string;
  brandFont?: string;
  brandThemeDefault?: 'dark' | 'light';
  defaultPingCronExpr?: string;
  roadmapAiDescribe?: boolean;
}

/**
 * Resultado de reaplicar o cron default em probes que ainda têm o nome
 * "Ping (default)". `updated` = probes que tinham cron antigo e agora
 * usam o novo; `skipped` = probes que o user customizou (deixou intactos).
 */
export interface ReapplyDefaultProbesResult {
  updated: number;
  skipped: number;
  total: number;
}

// ── SMTP / Email ──────────────────────────────────────────────────────────

export type EmailProvider = 'smtp' | 'mailbaby' | 'ses';

/** Como a conexão SMTP é protegida. */
export type SmtpSecurity = 'starttls' | 'tls' | 'none';

export interface SmtpSettingsDTO {
  provider: EmailProvider;
  /** true quando o provider selecionado tem tudo que precisa pra enviar. */
  configured: boolean;
  // ── mail.baby ──
  /** Mascarado — backend só retorna se está preenchido, nunca o valor. */
  hasApiKey: boolean;
  baseUrl: string | null;
  // ── SMTP genérico ──
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecurity: SmtpSecurity | null;
  smtpUser: string | null;
  /** Mascarado — nunca devolvemos a senha. */
  hasSmtpPass: boolean;
  // ── Amazon SES ──
  sesRegion: string | null;
  sesAccessKeyId: string | null;
  /** Mascarado — nunca devolvemos a secret. */
  hasSesSecret: boolean;
  fromEmail: string | null;
  fromName: string | null;
  active: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

export interface SmtpSettingsUpdateInput {
  provider?: EmailProvider;
  apiKey?: string;
  baseUrl?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecurity?: SmtpSecurity;
  /** String vazia limpa o usuário (SMTP sem autenticação). */
  smtpUser?: string;
  smtpPass?: string;
  sesRegion?: string;
  sesAccessKeyId?: string;
  sesSecretAccessKey?: string;
  fromEmail?: string;
  fromName?: string;
  active?: boolean;
}

export interface SmtpTestInput {
  toEmail: string;
  toName?: string;
  subject?: string;
  body?: string;
}

export interface SmtpTestResult {
  ok: boolean;
  /** Latência total da request ao provider em ms. */
  latencyMs: number;
  /** ID/handle retornado pelo provider (message id do SMTP/SES ou transaction id do mail.baby). */
  messageId?: string | null;
  error?: string;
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

/**
 * Edit dos metadados do servidor. `apiToken` NÃO entra aqui — rotacionar
 * credenciais usa o fluxo dedicado `AddWhmCredentialsInput` que valida
 * via `probeVersion` antes de gravar.
 */
export interface UpdateServerInput {
  label?: string;
  hostname?: string;
  group?: string | null;
  port?: number | null;
  username?: string | null;
  insecureTLS?: boolean;
}

// ── Backups (cPanel/Plesk/external) ──────────────────────────────────────

export type BackupSource = 'cpanel' | 'jetbackup' | 'plesk' | 'external';
export type BackupStatus = 'ok' | 'partial' | 'fail' | 'late' | 'unknown';

export interface BackupRunDTO {
  id: string;
  serverId: string;
  serverLabel: string;
  source: BackupSource;
  status: BackupStatus;
  /** Data nominal (00:00 UTC do dia). ISO. */
  runDate: string;
  startedAt: string;
  finishedAt: string | null;
  sizeBytes: number | null;
  itemsCount: number | null;
  failedCount: number | null;
  failedItems: string[] | null;
  errorSummary: string | null;
}

export interface BackupDestinationDTO {
  id: string;
  serverId: string;
  serverLabel: string;
  source: BackupSource;
  externalId: string;
  name: string;
  type: string;
  enabled: boolean;
  lastUsedAt: string | null;
}

/**
 * Linha da matriz (heatmap) — 1 servidor com seu status por dia das
 * últimas N janelas. Usado pela página /backups.
 */
export interface BackupMatrixRow {
  serverId: string;
  serverLabel: string;
  serverHostname: string;
  source: BackupSource | null;
  /** Lista alinhada com `days` (mesmo índice). null = sem dado pra esse dia. */
  cells: Array<BackupStatus | null>;
  /** Última run nesse server (qualquer status). */
  lastStatus: BackupStatus | null;
  lastRunDate: string | null;
  lastSizeBytes: number | null;
  lastItemsCount: number | null;
  destinationsCount: number;
}

export interface BackupMatrixResponse {
  /** Datas em ordem cronológica (mais antiga → mais nova), formato YYYY-MM-DD. */
  days: string[];
  rows: BackupMatrixRow[];
}

// ── Scheduled proxy probes (ping agendado via proxy) ──────────────────────

/**
 * Tipo de probe agendado. Cada kind tem semântica própria pra `target`
 * e schema próprio de `params`:
 *
 *   - `icmp`       — ping ICMP (target = host/IP, sem params)
 *   - `http`       — GET na URL (target = URL completa, params = HttpProbeParams)
 *   - `tcp`        — open socket (target = host, params = { port })
 *   - `dns`        — resolve hostname (target = host, params = { recordType, expectedValue?, resolver? })
 *   - `ssl_expiry` — TLS handshake + lê cert expiry (target = host, params = { port?, warnDaysBeforeExpiry?, serverName? })
 */
export type ProbeKind = 'icmp' | 'http' | 'tcp' | 'dns' | 'ssl_expiry';

export interface HttpProbeParams {
  /** Status codes aceitos como OK. Default = [200..299]. */
  expectedStatuses?: number[];
  /** Substring que DEVE aparecer no body. Quando omitido, só valida status. */
  expectStringMatch?: string;
  method?: 'GET' | 'HEAD';
  followRedirects?: boolean;
}

export interface TcpProbeParams {
  port: number;
}

export interface DnsProbeParams {
  recordType: 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS';
  /** Substring que DEVE aparecer em pelo menos um registro retornado. */
  expectedValue?: string;
  /** IP do resolver custom (ex.: `8.8.8.8`). */
  resolver?: string;
}

export interface SslExpiryProbeParams {
  /** Default 443. */
  port?: number;
  /** Default 14. Probe vira ok=false quando daysToExpiry <= warnDays. */
  warnDaysBeforeExpiry?: number;
  /** SNI hostname (quando o cert é diferente do target). */
  serverName?: string;
}

export type ProbeParams =
  | HttpProbeParams
  | TcpProbeParams
  | DnsProbeParams
  | SslExpiryProbeParams
  | Record<string, never>;

export interface ScheduledProxyProbeDTO {
  /** publicId (cuid). */
  id: string;
  /** publicId do servidor. */
  serverId: string;
  serverLabel: string;
  name: string;
  /** Tipo do probe. */
  kind: ProbeKind;
  /** Alvo (semântica depende do `kind`). */
  target: string;
  /** Config type-specific (parseada de paramsJson). */
  params: Record<string, unknown> | null;
  timeoutSec: number;
  /** Cron 5-field UTC. */
  cronExpr: string;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastLatencyMs: number | null;
  /**
   * Semântica varia por kind:
   *   - icmp:       loss% × 100
   *   - http:       HTTP status code (200, 404, …)
   *   - tcp/dns:    0 quando OK
   *   - ssl_expiry: dias até expirar (negativo = expirou)
   */
  lastStatus: number | null;
  lastOk: boolean | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledProxyProbeCreateInput {
  name?: string;
  kind?: ProbeKind;
  target?: string;
  params?: Record<string, unknown>;
  timeoutSec?: number;
  cronExpr: string;
  enabled?: boolean;
}

export interface ScheduledProxyProbeUpdateInput {
  name?: string;
  kind?: ProbeKind;
  target?: string;
  params?: Record<string, unknown>;
  timeoutSec?: number;
  cronExpr?: string;
  enabled?: boolean;
}

/** Ponto histórico de latência — usado pelo gráfico de probe. */
export interface ProxyProbeResultPoint {
  at: string;
  ok: boolean;
  latencyMs: number | null;
  status: number | null;
  observedRemoteIp: string | null;
  error: string | null;
}

// ── Object Storage (S3-compatible, default Magalu Cloud) ─────────────────

/**
 * Configuração de Object Storage S3-compat exposta pelo backend. Secret
 * access key sempre mascarado — UI só sabe se foi setado, não o valor.
 */
export interface ObjectStorageSettingsDTO {
  provider: string;
  endpoint: string | null;
  region: string | null;
  accessKey: string | null;
  /** True se uma secret está gravada — valor real nunca volta. */
  hasSecret: boolean;
  defaultBucket: string | null;
  /** Bucket dos anexos de chamados (fallback → defaultBucket). */
  ticketsBucket: string | null;
  /** Bucket dos backups de servidores (fallback → defaultBucket). */
  backupsBucket: string | null;
  pathStyle: boolean;
  active: boolean;
  updatedAt: string;
}

export interface ObjectStorageSettingsUpdateInput {
  provider?: string;
  endpoint?: string | null;
  region?: string | null;
  accessKey?: string | null;
  /** Empty string = limpar; omitido = mantém atual; outro = grava. */
  secretKey?: string | null;
  defaultBucket?: string | null;
  ticketsBucket?: string | null;
  backupsBucket?: string | null;
  pathStyle?: boolean;
  active?: boolean;
}

/**
 * Resultado do teste de conexão S3. ListBuckets é o canário — se passa,
 * as credenciais são válidas e o endpoint está alcançável.
 */
export interface ObjectStorageTestResult {
  ok: boolean;
  /** Latência do request (DNS+TLS+resposta). null se falhou antes. */
  latencyMs: number | null;
  /** Lista de buckets encontrados (até 50). Útil pra UX "encontramos X buckets". */
  buckets: string[];
  error: string | null;
}

// ── Proxy outbound (webshare etc.) ────────────────────────────────────────

export type ProxyProtocol = 'http' | 'socks5';

/**
 * Configuração de proxy outbound exposta pelo backend. Password sempre
 * mascarado na resposta (UI só sabe se foi setado, não o valor).
 */
export interface ProxySettingsDTO {
  protocol: ProxyProtocol;
  host: string | null;
  port: number | null;
  username: string | null;
  /** True se uma senha está gravada — valor real nunca volta. */
  hasPassword: boolean;
  active: boolean;
  /** Tag livre indicando origem da credencial (webshare, brightdata...). */
  provider: string;
  updatedAt: string;
}

export interface ProxySettingsUpdateInput {
  protocol?: ProxyProtocol;
  host?: string | null;
  port?: number | null;
  username?: string | null;
  /** Se string vazia, limpa a senha. Se omitido, mantém atual. */
  password?: string | null;
  active?: boolean;
  provider?: string;
}

/**
 * Resultado de um probe via proxy — usado tanto pelo botão "Testar"
 * do admin quanto pelo "Ping via proxy" do server detail.
 */
export interface ProxyTestResult {
  ok: boolean;
  /** Latência total do request (DNS+connect+TLS+resposta). null se falhou. */
  latencyMs: number | null;
  /** Status HTTP recebido (se chegou em resposta). null se falhou antes. */
  status: number | null;
  /** IP/host visto do outro lado (quando o probe alvo retorna isso). */
  observedRemoteIp: string | null;
  error: string | null;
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
  /** Sessões ativas no momento da coleta (who): usuário, tty, origem, login. */
  activeSessions: ActiveSession[];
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
  /**
   * Logins de root inéditos desde o último heartbeat. O agent mantém um
   * marcador em `/var/lib/scenter/last_login_seen` (timestamp epoch) e
   * envia só as entradas posteriores. Vazio na maior parte dos heartbeats.
   */
  recentRootLogins?: AgentRootLoginEntry[];
  /**
   * Indica se o servidor precisa ser reiniciado (kernel/libs core
   * atualizadas mas ainda não foram aplicadas). Backend usa pra disparar
   * alerta `reboot_required` (warning).
   */
  rebootRequired?: boolean;
  /** Pacotes que pediram o reboot (Ubuntu: /var/run/reboot-required.pkgs). */
  rebootRequiredPkgs?: string[];
  /** IP "primário" da interface local (`ip route get 1.1.1.1`) — pode ser privado. */
  primaryIp?: string | null;
  /** IP público v4/v6 detectado via echo no backend (curl -4/-6). */
  publicIp4?: string | null;
  publicIp6?: string | null;
}

// ── Package updates ───────────────────────────────────────────────────────

export type PackageManager = 'apt' | 'dnf' | 'yum' | 'zypper' | 'windows-update' | 'unknown';

export interface PackageUpdate {
  name: string;
  current: string | null;
  available: string;
  repo: string | null;
  /** True se vier de um repo de segurança (apt: `-security`/`-updates`,
   * dnf: `--security`, zypper: pattern). */
  security: boolean;
  /** Windows Update: título completo do update (`name` é o KB ou o UpdateID). */
  title?: string | null;
  /** Windows Update: severidade MSRC do update ("Critical", "Important"…). */
  severity?: string | null;
  /** Windows Update: tamanho máximo do download, em bytes. */
  sizeBytes?: number | null;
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
/**
 * Tipo de cada parâmetro tunável de uma regra — define apresentação +
 * validação no frontend. Backend valida com bounds do registry.
 */
export type AlertRuleParamType = 'percent' | 'minutes' | 'days' | 'ratio' | 'count';

export interface AlertRuleParamDef {
  type: AlertRuleParamType;
  default: number;
  min: number;
  max: number;
  label: string;
  unit: string;
}

export interface AlertRuleDef {
  id: AlertRuleId;
  category: 'resources' | 'availability' | 'security' | 'updates' | 'cpanel';
  severity: 'info' | 'warning' | 'critical';
  defaultEnabled: boolean;
  label: string;
  description: string;
  params: Record<string, AlertRuleParamDef>;
}

/**
 * Estado de uma regra no workspace — junta metadados do registry com o
 * override (se houver). UI usa pra renderizar lista + form de edit.
 */
export interface AlertRuleStateDTO {
  def: AlertRuleDef;
  /** Quando `null`, vale o defaultEnabled do `def`. */
  enabled: boolean | null;
  /** Override dos params; quando vazio, usa defaults do `def`. */
  params: Record<string, number> | null;
  /** Email do user que customizou (se houver override). */
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface AlertRuleUpdateInput {
  enabled?: boolean;
  params?: Record<string, number>;
}

/**
 * Estado de uma regra POR SERVIDOR — junta metadados + estado vigente
 * (effective) + snapshots das duas fontes (workspace / server) pra UI
 * mostrar "personalizado aqui vs herdado do workspace".
 */
export interface ServerAlertRuleSourceState {
  enabled: boolean;
  params: Record<string, number> | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface ServerAlertRuleStateDTO {
  def: AlertRuleDef;
  /** De onde veio o estado efetivo: server / workspace / default. */
  origin: 'server' | 'workspace' | 'default';
  effectiveEnabled: boolean;
  effectiveParams: Record<string, number> | null;
  workspaceState: ServerAlertRuleSourceState | null;
  serverState: ServerAlertRuleSourceState | null;
}

/**
 * Subconjunto de regras consideradas "monitoramento básico" — CPU/RAM/disco
 * e disponibilidade do agent. Esses são os alertas exibidos na página
 * /alerts (estado atual operacional). Os DEMAIS rule ids também viram
 * Alert no banco mas pertencem conceitualmente a outras páginas:
 *   - security_fail / security_warn → página Hardening
 *   - updates_* / reboot_required   → aba "Atualizações" do server detail
 *   - cpanel_outdated               → aba "Visão geral" do server detail
 *
 * Manter esse split mantém /alerts focado na pergunta "o que tá quebrado
 * AGORA?" sem inundar com hardening que vive em outro lugar.
 */
export const MONITORING_RULE_IDS = [
  'disk_critical',
  'disk_high',
  'disk_other_critical',
  'disk_other_high',
  'ram_high',
  'load_high',
  'agent_offline',
] as const;

export type MonitoringRuleId = (typeof MONITORING_RULE_IDS)[number];

export type AlertRuleId =
  | 'disk_critical'
  | 'disk_high'
  | 'disk_other_critical'
  | 'disk_other_high'
  | 'agent_offline'
  | 'security_fail'
  | 'security_warn'
  | 'updates_security'
  | 'updates_stale'
  | 'ram_high'
  | 'load_high'
  | 'reboot_required'
  | 'cpanel_outdated';

export interface AlertDTO {
  /** publicId (cuid). */
  id: string;
  /** publicId do servidor — string. */
  serverId: string;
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

// ── Atividades (feed) ─────────────────────────────────────────────────────

export type ActivityKind =
  | 'root_login'              // novo login do root no servidor
  | 'agent_online'            // 1º heartbeat após offline / instalação
  | 'agent_offline'           // agent ficou em silêncio > threshold
  | 'snapshot_first'          // 1ª coleta de dados desse servidor
  | 'alert_opened'            // threshold engine abriu um alerta
  | 'alert_resolved'          // threshold engine fechou um alerta
  | 'cpanel_update_available' // nova versão patch do cPanel disponível
  | 'cve_autoapply_dryrun'    // engine simulou (1ª vez) o que aplicaria
  | 'cve_autoapply_applied'   // engine aplicou updates de CVE automaticamente
  | 'cve_autoapply_reboot_needed' // CVEs de kernel/libc exigem reboot — não auto-aplicados
  | 'cve_autoapply_skipped_stale' // scan de pacotes obsoleto — auto-update pausado p/ o servidor
  | 'package_apply_noop';     // apply real não mudou nada ("Nothing to do") — finding já resolvido

export type ActivitySeverity = 'ok' | 'info' | 'warn' | 'crit';

export interface ActivityDTO {
  /** publicId (cuid). */
  id: string;
  /** publicId do servidor. */
  serverId: string;
  serverLabel: string;
  kind: ActivityKind;
  severity: ActivitySeverity;
  title: string;
  detail: string | null;
  /**
   * Payload bruto do evento. Tipagem aberta porque o conteúdo varia
   * por `kind`:
   *   - alert_opened/resolved → { ruleId, severity, found? }
   *   - root_login           → { at, via, from, status }
   * UI usa pra rotear contextualmente (ex.: load_high → tela de processos).
   */
  data: Record<string, unknown> | null;
  occurredAt: string;
}

/**
 * Login do root detectado pelo agent. Inclui canal (ssh/console), origem
 * (IP ou tty) e horário. Reportado em batch no heartbeat — só entries
 * inéditas desde o último envio.
 */
export interface AgentRootLoginEntry {
  /** ISO timestamp do login no servidor. */
  at: string;
  /** "ssh", "console", "tty1", etc. */
  via: string;
  /** IP de origem (ssh) ou string vazia (console). */
  from: string;
  /** "logged in" | "still logged in" | "logged out" */
  status: string;
  /** Windows: conta de administrador que entrou ("DOMINIO\\usuario"). */
  user?: string;
}

/** Sessão ATIVA no momento da coleta (via `who`). */
export interface ActiveSession {
  /** Usuário logado. */
  user: string;
  /** Terminal/linha (ex.: "pts/0", "tty1"). */
  tty: string;
  /** Origem (IP/host) — vazio em sessão local. */
  from: string;
  /** ISO timestamp do login (vazio se não parseável). */
  loginAt: string;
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
  | 'sudoers_perms'
  // ── Windows (agent.ps1) ───────────────────────────────────────────────
  | 'win_firewall_profiles'
  | 'win_defender_realtime'
  | 'win_defender_signatures'
  | 'win_rdp_nla'
  | 'win_smb1_disabled'
  | 'win_auto_updates'
  | 'win_admins_count'
  | 'win_guest_disabled'
  | 'win_password_policy'
  | 'win_account_lockout'
  | 'win_bitlocker'
  | 'win_tls_legacy';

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
  /** Estado do SELinux no host (`enforcing|permissive|disabled|n/a`).
   * Usado pelo frontend pra montar comandos de fix condicionais. */
  selinux?: string;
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
  | 'plesk_login'
  | 'package_updates_refresh'
  | 'package_apply_updates'
  | 'package_apply_one'              // upgrade alvo: 1 pacote específico
  // ── Audit de segurança ────────────────────────────────────────────────
  | 'security_refresh'             // invalida cache → próximo heartbeat re-audita
  // ── Fixes de segurança (only-safe — não causam lockout) ───────────────
  | 'sec_change_ssh_port'          // troca porta SSH (drop-in + SELinux + firewall)
  | 'sec_fix_shadow_perms'         // chmod 640 /etc/shadow
  | 'sec_fix_sudoers_perms'        // chmod 440 /etc/sudoers
  | 'sec_install_fail2ban'         // instala + enable + start fail2ban
  | 'sec_install_unattended_upgrades' // apt only (Debian/Ubuntu)
  | 'cpanel_upgrade'                  // /scripts/upcp --force (cPanel-only)
  | 'run_shell';                      // comando bash custom (RCE — gate por token do workspace)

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

// ── Scheduled shell tasks (cron gerenciado pelo sCenter) ──────────────────

export interface ScheduledShellTaskDTO {
  /** publicId (cuid). */
  id: string;
  /** publicId do servidor. */
  serverId: string;
  serverLabel: string;
  name: string;
  command: string;
  timeoutSec: number;
  /** Cron 5-field (min hour dom mon dow), interpretado em UTC. */
  cronExpr: string;
  enabled: boolean;
  /** Próxima execução prevista (ISO). */
  nextRunAt: string;
  /** Última execução real (ISO) ou null se nunca rodou. */
  lastRunAt: string | null;
  /** AgentTask id da última execução — pra UI linkar pro log. */
  lastTaskId: number | null;
  lastOk: boolean | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledShellTaskCreateInput {
  name: string;
  command: string;
  cronExpr: string;
  timeoutSec?: number;
  enabled?: boolean;
}

export interface ScheduledShellTaskUpdateInput {
  name?: string;
  command?: string;
  cronExpr?: string;
  timeoutSec?: number;
  enabled?: boolean;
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


// ─── Entitlements / Plans ────────────────────────────────────────────
//
// Espelha o struct `Entitlements` da lib backend. O frontend usa via
// hook `useEntitlements()` pra decidir o que renderizar/desabilitar.

export interface EntitlementsDTO {
  workspaceId: number;
  plan: {
    code: string;        // "free" | "pro" | "founder"
    name: string;
    maxServers: number | null;
    monthlyPriceCents: number;
  };
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'none';
  trialEndsAt: string | null;
  lifetime: boolean;
  /** Códigos de feature do plano atual. Wildcard `*` = tudo. */
  features: string[];
  /** Map server.publicId → feature codes vindos de addons ativos nele. */
  addonsByServer: Record<string, string[]>;
  /** Codes dos addons ativos no workspace (cpanel/plesk). */
  activeAddonCodes: string[];
}

export interface PlanDTO {
  code: string;
  name: string;
  maxServers: number | null;
  features: string[];
  /** Preço mensal em BRL (centavos) — cobrado via AbacatePay. */
  monthlyPriceCents: number;
  /** Preço mensal em USD (centavos) — cobrado via Stripe; null se não configurado. */
  usdPriceCents: number | null;
  publiclyListed: boolean;
}

export interface AddonDTO {
  code: string;
  name: string;
  scope: 'per_server' | 'workspace';
  features: string[];
  monthlyPriceCents: number;
}

// ─── Signup ──────────────────────────────────────────────────────────

export interface SignupInput {
  name: string;
  workspaceName: string;
  email: string;
  password: string;
}

// ─── Billing API ─────────────────────────────────────────────────────

export interface SubscriptionDTO {
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'none';
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  lifetime: boolean;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
}

export interface BillingMeResponse {
  subscription: SubscriptionDTO | null;
  entitlements: EntitlementsDTO;
  usage: {
    servers: number;
    maxServers: number | null;
  };
  /**
   * Oferta de trial Pro pós-signup. `available=true` → mostrar botão
   * "Iniciar trial Pro de N dias" (workspace no Free, nunca usou trial,
   * e admin habilitou). `days` = duração configurada.
   */
  trial: {
    available: boolean;
    days: number;
  };
  /** Moeda de cobrança resolvida (país via IP + override + gateway ativo). */
  currency: 'BRL' | 'USD';
}

export interface StartTrialResponse {
  ok: true;
  status: 'trialing';
  trialEndsAt: string;
}

// ─── Signup verification ─────────────────────────────────────────────

export interface SignupStartResponse {
  ok: true;
  email: string;
  expiresInMinutes: number;
  codeLength: number;
}

export interface SignupVerifyInput {
  email: string;
  code: string;
}

export interface SignupResendResponse {
  ok: true;
  email: string;
  expiresInMinutes: number;
  resendsRemaining: number;
}

// ─── Whoami (trust signals nas telas de login/signup) ────────────────

export interface WhoamiResponse {
  ip: string | null;
  userAgent: string | null;
  timestamp: string;
}

// ─── Email logs (admin debug) ────────────────────────────────────────

export interface EmailLogDTO {
  uuid: string;
  kind: string;
  recipient: string;
  subject: string;
  ok: boolean;
  providerMessageId: string | null;
  providerHttpStatus: number | null;
  providerResponse: string | null;
  latencyMs: number;
  workspaceId: number | null;
  sourceIp: string | null;
  sentAt: string;
}

export interface EmailLogsQuery {
  limit?: number;
  kind?: string;
  uuid?: string;
  recipient?: string;
  okOnly?: boolean;
  failOnly?: boolean;
}

// ─── CVE settings + sync status (admin) ──────────────────────────────

export interface CveSettingsDTO {
  hasApiKey: boolean;
  syncEnabled: boolean;
  syncIntervalMin: number;
  initialBackfillDays: number;
  lastSyncAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface CveSettingsUpdateInput {
  /** Vazio = limpar. Omitido = não alterar. */
  nvdApiKey?: string | null;
  syncEnabled?: boolean;
  syncIntervalMin?: number;
  initialBackfillDays?: number;
}

export interface CveTestResult {
  ok: boolean;
  rateLimit: string;
  latencyMs: number;
  totalResults?: number;
  error?: string;
}

// ─── Admin: Users + Plans (Fase 5a) ──────────────────────────────────
//
// Telas Administração → Usuários e Administração → Planos. Ambas
// admin-only (requireRole('admin')). A página de planos NÃO faz cobrança
// — só edita o catálogo (preço, features, limite). A integração com
// gateway é uma fase à parte.

/**
 * Linha da listagem global de usuários (admin vê de TODOS os workspaces).
 * `subscriptionStatus` é o status da assinatura do workspace, útil pra
 * filtrar "quem tá em trial expirado", "quem cancelou", etc.
 */
export interface AdminUserDTO {
  id: number;
  publicId: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
  /** Carimbo do /signup/verify; `null` = nunca verificou o e-mail. */
  emailVerifiedAt: string | null;
  workspace: {
    id: number;
    publicId: string;
    name: string;
    slug: string;
    planCode: string;
    serverLimit: number | null;
    deletedAt: string | null;
  };
  subscription: {
    planCode: string;
    status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'none';
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    lifetime: boolean;
  } | null;
  /** Contagem de servidores no workspace — sinal de uso. */
  serverCount: number;
  locale: Locale | null;
}

export interface AdminUsersQuery {
  /** Busca em email/name/workspace name (icontains). */
  q?: string;
  role?: UserRole;
  /** Filtra por status da subscription. */
  subscriptionStatus?: 'trialing' | 'active' | 'past_due' | 'canceled' | 'none';
  /** Filtra por workspace.deletedAt: true = só ativos, false = só deletados. */
  activeOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface AdminUsersResponse {
  users: AdminUserDTO[];
  total: number;
}

/** Patch de um usuário pelo admin (role, nada além por enquanto). */
export interface AdminUserUpdateInput {
  role?: UserRole;
}

/**
 * Catálogo de features (server-side). O admin usa essa lista pra montar
 * o checklist de features de cada plano sem chutar códigos. `wildcard`
 * é o `*` do founder — desbloqueia tudo, não pode coexistir com codes
 * específicos.
 */
export interface FeatureCatalogEntry {
  code: string;
  /** Domínio agrupador na UI (monitoring/agent/alerts/security/cpanel/...). */
  category: string;
  /** Curtinho — vai virar tooltip/legend. */
  description: string;
  /** Vem de addon? então o plano não pode incluir direto — só per-server. */
  fromAddon: boolean;
}

export interface AdminPlanDTO {
  id: number;
  code: string;
  name: string;
  maxServers: number | null;
  features: string[];
  /** Preço mensal em BRL (centavos) — AbacatePay. */
  monthlyPriceCents: number;
  /** Preço mensal em USD (centavos) — Stripe; null se não configurado. */
  usdPriceCents: number | null;
  publiclyListed: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  /** Quantas subscriptions ativas usam esse plano. */
  subscriberCount: number;
  /**
   * Plano "core" — não pode ser deletado/inativado (free/pro/founder).
   * O backend marca via lookup de `code`.
   */
  isCore: boolean;
}

export interface AdminPlansResponse {
  plans: AdminPlanDTO[];
  features: FeatureCatalogEntry[];
}

export interface AdminPlanCreateInput {
  code: string;
  name: string;
  maxServers: number | null;
  features: string[];
  monthlyPriceCents: number;
  /** Preço USD (centavos) — cria PlanPrice USD pro Stripe. 0/omitido = sem USD. */
  usdPriceCents?: number;
  publiclyListed?: boolean;
  active?: boolean;
}

export interface AdminPlanUpdateInput {
  name?: string;
  maxServers?: number | null;
  features?: string[];
  monthlyPriceCents?: number;
  /** Preço USD (centavos). 0 = remove o preço USD. */
  usdPriceCents?: number;
  publiclyListed?: boolean;
  active?: boolean;
  abacateProductId?: string | null;
}

// ─── Admin: cancelar assinatura ──────────────────────────────────────
export interface AdminCancelPlanInput {
  /** immediate = volta pro Free agora; period_end = até o fim do período pago. */
  mode: 'immediate' | 'period_end';
}

export interface AdminCancelPlanResponse {
  ok: true;
  mode: 'immediate' | 'period_end';
  /** Quantas faturas em aberto foram anuladas. */
  voidedInvoices: number;
  /** ISO do fim do período (só no modo period_end); null no immediate. */
  effectiveUntil: string | null;
}

// ─── Billing settings (admin) ────────────────────────────────────────
export type BillingProvider = 'abacatepay' | 'stripe';

/**
 * Configuração de UM gateway de pagamento. `apiKey`/`publishableKey`/
 * `webhookSecret` chegam mascarados pra UI (`***`); o backend rejeita PUT
 * que tente sobrescrever com `***`.
 */
export interface BillingSettingsDTO {
  provider: BillingProvider;
  apiKey: string | null; // mascarado quando vem do GET
  apiKeySet: boolean;
  /** Stripe: chave publicável (pk_...). null/ausente no AbacatePay. */
  publishableKey: string | null;
  publishableKeySet: boolean;
  webhookSecret: string | null; // mascarado quando vem do GET
  webhookSecretSet: boolean;
  webhookId: string | null;
  environment: 'dev' | 'live';
  active: boolean;
  webhookEndpointUrl: string; // URL pública pra registrar no dashboard do gateway
  updatedAt: string | null;
  updatedBy: string | null;
}

/**
 * Resposta de `GET /api/admin/billing-settings` — todos os gateways +
 * configs globais de trial.
 */
export interface BillingSettingsResponse {
  gateways: BillingSettingsDTO[];
  trialEnabled: boolean; // oferta de trial Pro pós-signup ligada/desligada
  trialDays: number; // duração do trial em dias
}

export interface BillingSettingsUpdateInput {
  provider: BillingProvider;
  apiKey?: string | null;
  publishableKey?: string | null;
  webhookSecret?: string | null;
  webhookId?: string | null;
  environment?: 'dev' | 'live';
  active?: boolean;
}

/** PUT `/api/admin/billing-settings/trial` — configs globais de trial. */
export interface BillingTrialUpdateInput {
  trialEnabled?: boolean;
  trialDays?: number;
}

// ─── Billing checkout (workspace user) ───────────────────────────────
/**
 * Resposta de `POST /api/billing/checkout/subscription` — frontend
 * abre `url` em nova aba (ou redireciona) pra o usuário concluir o
 * pagamento no checkout hospedado do AbacatePay.
 */
export interface CheckoutSubscriptionResponse {
  url: string;
  subscriptionId: string;
}

export interface CheckoutSubscriptionInput {
  /** Código do plano local (ex.: "pro"). */
  planCode: string;
  /** Métodos aceitos. Default: ["CARD"]. */
  methods?: ('PIX' | 'CARD')[];
  /** URL absoluta pra onde redirecionar após sucesso. */
  returnUrl?: string;
  /** Moeda do checkout. BRL → AbacatePay; USD → Stripe. Default BRL. */
  currency?: 'BRL' | 'USD';
}

// ─── Billing events log (admin) ──────────────────────────────────────
/**
 * Row da listagem unificada em `/api/admin/billing-events`. `kind`
 * discrimina webhook recebido vs chamada saindo pro gateway.
 */
export type BillingEventRow =
  | {
      kind: 'webhook';
      id: number;
      publicId: string;
      when: string;
      eventId: string;
      eventType: string;
      ok: boolean;
      summary: string;
    }
  | {
      kind: 'outgoing';
      id: number;
      publicId: string;
      when: string;
      method: string;
      path: string;
      status: number;
      durationMs: number;
      ok: boolean;
      summary: string;
      workspaceId: number | null;
    };

export interface BillingEventsResponse {
  rows: BillingEventRow[];
  total: number;
}

/** Resposta de `/api/admin/billing-events/:publicId` — detalhes. */
export type BillingEventDetail =
  | {
      kind: 'webhook';
      eventId: string;
      eventType: string;
      receivedAt: string;
      processedAt: string | null;
      error: string | null;
      payload: unknown;
    }
  | {
      kind: 'outgoing';
      method: string;
      path: string;
      status: number;
      durationMs: number;
      error: string | null;
      workspaceId: number | null;
      createdAt: string;
      requestBody: unknown;
      responseBody: unknown;
    };

// ── Invoices / Faturas ──────────────────────────────────────────────
export type InvoiceStatus = 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';

/** Fatura no histórico do usuário (ou no admin, com workspace/usuário). */
export interface InvoiceDTO {
  publicId: string;
  /** Número humano de 8 dígitos (fallback p/ publicId em faturas antigas sem número). */
  number: string;
  status: InvoiceStatus;
  amountCents: number;
  currency: string;
  description: string | null;
  periodStart: string;
  periodEnd: string;
  dueDate: string | null;
  paidAt: string | null;
  createdAt: string;
  planName: string | null;
  /** Só presente nas respostas admin. */
  workspaceName?: string | null;
  workspaceId?: number;
  userEmail?: string | null;
}

export interface InvoiceListResponse {
  invoices: InvoiceDTO[];
  total: number;
}

/** Filtro/paginação da listagem admin de faturas. */
export interface AdminInvoicesQuery {
  status?: InvoiceStatus;
  workspaceId?: number;
  limit?: number;
  offset?: number;
}

/** Dashboard financeiro do admin (`/api/admin/billing/dashboard`). */
/** Estatísticas globais do sistema (admin overview). Tudo agregado, read-only. */
export interface AdminStatsDTO {
  users: { total: number; admins: number; new7d: number };
  workspaces: { total: number };
  servers: { total: number; online: number; offline: number; new7d: number };
  /** Distribuição por plano (workspaces + servidores). */
  byPlan: { code: string; name: string; workspaces: number; servers: number }[];
  /** Clientes (dono do workspace) ordenados por nº de servidores (top N). */
  topCustomers: { name: string; email: string; plan: string; servers: number }[];
  security: { cveOpen: number; cveCritical: number; cveKev: number };
  alerts: { open: number; critical: number };
  collection: { heartbeat24h: number; lastCollectedAt: string | null };
  activity: { last24h: number };
  subscriptions: { active: number; trialing: number };
  /** Momento da consulta (ISO). */
  generatedAt: string;
}

export interface AdminFinanceDashboard {
  /** Receita recorrente mensal estimada (soma dos planos das subs ativas). */
  mrrCents: number;
  /** Soma de todas as faturas pagas (lifetime). */
  totalRevenueCents: number;
  /** Receita de faturas pagas no mês corrente. */
  monthRevenueCents: number;
  subscriptions: {
    active: number;
    trialing: number;
    pastDue: number;
    canceled: number;
  };
  /** Contagem de workspaces por código de plano (ativos). */
  planBreakdown: { code: string; name: string; count: number; mrrCents: number }[];
  /** Série de receita paga por mês (YYYY-MM), últimos 12 meses. */
  revenueByMonth: { month: string; cents: number }[];
  /** Faturas pagas mais recentes. */
  recentInvoices: InvoiceDTO[];
}

export interface CveIngestLogDTO {
  source: 'nvd' | 'cisa-kev' | 'cve-now' | string;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean;
  itemsFetched: number;
  itemsInserted: number;
  itemsUpdated: number;
  lastModEndDate: string | null;
  error: string | null;
  durationSec: number | null;
}

export interface CveCatalogSummary {
  total: number;
  bySeverity: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    none: number;
    unclassified: number;
  };
  inCisaKev: number;
  /** Contagem de advisories de distro ingeridos por source. */
  advisories: {
    ubuntu: number;
    rhel: number;
    debian: number;
  };
  lastSyncAt: string | null;
  recentLogs: CveIngestLogDTO[];
}

// ─── Security findings (matcher CVE × packages) ──────────────────────

export interface SecurityFindingDTO {
  publicId: string;
  server: { label: string; hostname: string; publicId: string };
  cveId: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'unknown' | string;
  cvss3Score: number | null;
  inCisaKev: boolean;
  packageName: string;
  installedVersion: string;
  fixedVersion: string | null;
  advisorySource: string | null;
  advisoryId: string | null;
  status: 'open' | 'resolved' | 'ignored' | string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface SecurityFindingsSummary {
  total: number;
  kev: number;
  bySeverity: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    unknown: number;
  };
}

// ─── Suporte / Tickets ───────────────────────────────────────────────

export type TicketStatus = 'open' | 'pending' | 'answered' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TicketCategory = 'technical' | 'billing' | 'question' | 'other';

export interface TicketAttachmentDTO {
  /** publicId do anexo — usado pra montar a URL de download. */
  id: string;
  filename: string;
  contentType: string;
  size: number;
  createdAt: string;
}

export interface TicketMessageDTO {
  /** publicId da mensagem. */
  id: string;
  authorRole: 'user' | 'staff';
  /** Nome de quem escreveu — null se o autor foi deletado. */
  authorName: string | null;
  body: string;
  /** Nota interna do staff. No lado do usuário esse campo nunca vem true. */
  isInternal: boolean;
  createdAt: string;
  attachments: TicketAttachmentDTO[];
}

export interface TicketDTO {
  /** publicId do ticket (usado em URLs e chamadas). */
  id: string;
  /** Número humano de 8 dígitos pro cliente referenciar. */
  number: string | null;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  /** publicId do servidor vinculado (opcional). */
  serverId: string | null;
  serverLabel: string | null;
  createdAt: string;
  updatedAt: string;
  lastReplyAt: string;
  messageCount: number;
  /** Presente só na resposta de detalhe (GET /:id). */
  messages?: TicketMessageDTO[];
}

export interface CreateTicketInput {
  subject: string;
  body: string;
  category?: TicketCategory;
  priority?: TicketPriority;
  /** publicId do servidor relacionado (opcional). */
  serverId?: string | null;
}

export interface ReplyTicketInput {
  body: string;
  /** Só o staff/admin pode marcar uma resposta como nota interna. */
  isInternal?: boolean;
}

/** Patch de status/prioridade — só admin. */
export interface AdminTicketUpdateInput {
  status?: TicketStatus;
  priority?: TicketPriority;
}

/** Ticket enriquecido com dados do cliente — visão do admin. */
export interface AdminTicketDTO extends TicketDTO {
  creatorName: string;
  creatorEmail: string;
  workspaceId: number;
  workspaceName: string | null;
}

export interface AdminTicketsQuery {
  status?: TicketStatus | 'all';
  priority?: TicketPriority;
  limit?: number;
}

export interface TicketStatusCounts {
  open: number;
  pending: number;
  answered: number;
  resolved: number;
  closed: number;
  all: number;
}

export interface AdminTicketsResponse {
  tickets: AdminTicketDTO[];
  counts: TicketStatusCounts;
}

// ─── Roadmap público ─────────────────────────────────────────────────

/**
 * Estágios de um item do roadmap. `pending`/`declined` não aparecem no board
 * público — `pending` espera moderação do admin; `declined` foi recusado.
 */
export type RoadmapStatus =
  | 'pending'
  | 'analyzing'
  | 'planned'
  | 'in_progress'
  | 'done'
  | 'declined';

/** Colunas visíveis no board público, na ordem em que aparecem. */
export const ROADMAP_BOARD_STATUSES: RoadmapStatus[] = [
  'analyzing',
  'planned',
  'in_progress',
  'done',
];

/** Título/descrição de um item num idioma específico (gerado por IA). */
export interface RoadmapTranslation {
  title: string;
  description: string | null;
}

export interface RoadmapItemDTO {
  /** publicId do item (usado em URLs e chamadas). */
  id: string;
  /** Texto original (idioma do autor) — usado como fallback de exibição. */
  title: string;
  description: string | null;
  status: RoadmapStatus;
  /** Total de votos no item. */
  voteCount: number;
  /** Se o usuário autenticado já votou neste item. */
  votedByMe: boolean;
  /** Nota/resposta oficial do admin exibida no card. */
  adminNote: string | null;
  /** Primeiro nome de quem sugeriu — só vem em contexto admin (moderação). */
  authorName: string | null;
  /** Idioma em que o autor escreveu (pt-BR|en|es). */
  sourceLocale: string | null;
  /** Traduções por idioma. O front resolve `translations[locale] ?? original`. */
  translations: Record<string, RoadmapTranslation>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRoadmapItemInput {
  title: string;
  description?: string;
  /** Idioma da interface de quem está sugerindo (vira `sourceLocale`). */
  sourceLocale?: string;
}

/** O que a IA habilita no roadmap — o front decide quais botões mostrar. */
export interface RoadmapCapabilitiesDTO {
  /** Botão "Gerar descrição com IA" (toggle do admin + IA ativa). */
  aiDescribe: boolean;
  /** Botão "Traduzir com IA" do admin (IA ativa). */
  aiTranslate: boolean;
}

/** Patch de um item — só admin (aprovar, mover de coluna, editar, nota). */
export interface AdminRoadmapUpdateInput {
  title?: string;
  description?: string | null;
  status?: RoadmapStatus;
  adminNote?: string | null;
}
