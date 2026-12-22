import type {
  ActivityDTO,
  AdminStatsDTO,
  AIChatInput,
  AIChatReply,
  AlertDTO,
  AlertRuleStateDTO,
  AlertRuleUpdateInput,
  ServerAlertRuleStateDTO,
  PackageUpdatesReport,
  WindowsInventoryDTO,
  SecurityAuditReport,
  AIListModelsInput,
  AIListModelsResult,
  AISettingsDTO,
  AISettingsUpdateInput,
  AITestInput,
  AITestResult,
  AddWhmCredentialsInput,
  AgentTaskCreateInput,
  AgentTaskDTO,
  BackupMatrixResponse,
  BackupRunDTO,
  ObjectStorageSettingsDTO,
  ObjectStorageSettingsUpdateInput,
  ObjectStorageTestResult,
  ScheduledShellTaskDTO,
  ProxyProbeResultPoint,
  ProxySettingsDTO,
  ReapplyDefaultProbesResult,
  ProxySettingsUpdateInput,
  ProxyTestResult,
  ScheduledProxyProbeCreateInput,
  ScheduledProxyProbeDTO,
  ScheduledProxyProbeUpdateInput,
  ScheduledShellTaskCreateInput,
  ScheduledShellTaskUpdateInput,
  UpdateServerInput,
  AddonDTO,
  AuthResponse,
  BillingMeResponse,
  CreateServerInput,
  CveCatalogSummary,
  CveSettingsDTO,
  CveSettingsUpdateInput,
  CveTestResult,
  SecurityFindingDTO,
  SecurityFindingsSummary,
  AdminUsersQuery,
  AdminUsersResponse,
  AdminCancelPlanInput,
  AdminCancelPlanResponse,
  AdminUserUpdateInput,
  AdminPlansResponse,
  AdminPlanDTO,
  AdminPlanCreateInput,
  AdminPlanUpdateInput,
  BillingSettingsResponse,
  BillingSettingsUpdateInput,
  BillingTrialUpdateInput,
  BillingProvider,
  BillingEventsResponse,
  BillingEventDetail,
  CheckoutSubscriptionInput,
  CheckoutSubscriptionResponse,
  StartTrialResponse,
  InvoiceListResponse,
  AdminFinanceDashboard,
  AdminInvoicesQuery,
  EmailLogDTO,
  EmailLogsQuery,
  EntitlementsDTO,
  PlanDTO,
  SignupInput,
  SignupResendResponse,
  SignupStartResponse,
  SignupVerifyInput,
  WhoamiResponse,
  HistoryMetric,
  HistoryResponse,
  LoginInput,
  ServerDTO,
  SmtpSettingsDTO,
  SmtpSettingsUpdateInput,
  SmtpTestInput,
  SmtpTestResult,
  SystemSettingsDTO,
  SystemSettingsUpdateInput,
  UserDTO,
  UserPreferences,
  TicketDTO,
  TicketAttachmentDTO,
  CreateTicketInput,
  ReplyTicketInput,
  AdminTicketsResponse,
  AdminTicketDTO,
  AdminTicketUpdateInput,
  RoadmapItemDTO,
  CreateRoadmapItemInput,
  AdminRoadmapUpdateInput,
  RoadmapCapabilitiesDTO,
} from '@repo/types';
import { clearAuth, getStoredToken } from '@/lib/auth';
import i18n from '@/i18n';

export interface CreateServerResponse extends ServerDTO {
  agentToken: string;
}

export interface ApiKeyDTO {
  id: string;
  name: string;
  prefix: string;
  role: 'user' | 'admin';
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
}

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

/**
 * Base URL where /agent/install.sh lives. Resolution order:
 *   1) VITE_API_URL (production builds bake this in)
 *   2) If we're on any *.scenter.cloud (or the apex) host, force the install
 *      URL to api.scenter.cloud — that subdomain is where /agent lives
 *      regardless of which front host (app., or apex) the user came from
 *   3) Fallback: current origin (local dev via Vite proxy /agent, and
 *      self-hosted — where the reverse proxy serves /agent on the same
 *      domain, so the origin IS the API).
 */
function resolveAgentBase(): string {
  let base = BASE;
  if (!base && typeof location !== 'undefined') {
    const onScenterCloud = /^(?:[a-z0-9-]+\.)?scenter\.cloud$/i.test(location.hostname);
    base = onScenterCloud ? 'https://api.scenter.cloud' : location.origin;
  }
  return base;
}

/** Builds the public URL the user should curl on their server (token flow). */
export function agentInstallCommand(agentToken: string): string {
  return `curl -fsSL "${resolveAgentBase()}/agent/install.sh?token=${agentToken}" | sudo bash`;
}

/** Install command for the landing hero (no token — device-code flow). */
export function heroInstallCommand(): string {
  return `curl -fsSL ${resolveAgentBase()}/agent/install.sh | sudo bash`;
}

/** Sistema do servidor que vai receber o agent — define qual comando mostrar. */
export type InstallOs = 'linux' | 'windows';

// O Windows PowerShell 5.1 pode negociar TLS antigo por padrão; o prefixo
// força TLS 1.2 antes do download. No PowerShell 7 é inofensivo.
const WINDOWS_TLS_PREFIX =
  '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ';

/** Windows: comando pra colar num PowerShell elevado (fluxo com token). */
export function agentInstallCommandWindows(agentToken: string): string {
  return `${WINDOWS_TLS_PREFIX}irm "${resolveAgentBase()}/agent/install.ps1?token=${agentToken}" | iex`;
}

/** Windows: comando da landing (sem token — fluxo device-code). */
export function heroInstallCommandWindows(): string {
  return `${WINDOWS_TLS_PREFIX}irm ${resolveAgentBase()}/agent/install.ps1 | iex`;
}

/** Comando de instalação com token pro sistema escolhido. */
export function agentInstallCommandFor(os: InstallOs, agentToken: string): string {
  return os === 'windows' ? agentInstallCommandWindows(agentToken) : agentInstallCommand(agentToken);
}

/** Comando da landing pro sistema escolhido. */
export function heroInstallCommandFor(os: InstallOs): string {
  return os === 'windows' ? heroInstallCommandWindows() : heroInstallCommand();
}

// Listeners get notified on 401 so the AuthProvider can react (clear state +
// show login). We use a tiny event bus rather than coupling api.ts to React.
type UnauthorizedHandler = () => void;
const onUnauthorizedHandlers: UnauthorizedHandler[] = [];
export function onUnauthorized(h: UnauthorizedHandler): () => void {
  onUnauthorizedHandlers.push(h);
  return () => {
    const i = onUnauthorizedHandlers.indexOf(h);
    if (i >= 0) onUnauthorizedHandlers.splice(i, 1);
  };
}

// Refresh token rotation — chamada ao /api/auth/refresh. Usa um único
// promise em flight pra evitar várias rotas batendo ao mesmo tempo
// quando o access expira (thundering herd).
let refreshInFlight: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${BASE}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Accept-Language': i18n.language || 'pt-BR' },
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      // Libera a próxima tentativa só depois desta resolver.
      setTimeout(() => {
        refreshInFlight = null;
      }, 0);
    }
  })();
  return refreshInFlight;
}

async function doFetch(path: string, init?: RequestInit): Promise<Response> {
  // Token Bearer ainda enviado por compat (curl/legacy/API keys). Para
  // sessões de browser o cookie HttpOnly já cobre via `credentials`.
  const token = getStoredToken();
  return fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      // Locale ativa do i18next vai como Accept-Language. Backend usa
      // isso pra escolher idioma dos emails transacionais (signup, etc.)
      // quando ainda não existe pref persistida do user.
      'Accept-Language': i18n.language || 'pt-BR',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

/**
 * Baixa um arquivo binário (ex.: PDF de fatura) respeitando auth por
 * cookie/Bearer. Faz 1 retry com refresh em 401. Dispara o download via
 * <a download> a partir de um object URL temporário.
 */
async function downloadFile(path: string, filename: string): Promise<void> {
  let res = await doFetch(path);
  if (res.status === 401 && (await tryRefresh())) {
    res = await doFetch(path);
  }
  if (!res.ok) throw new Error(i18n.t('common:api_errors.download_failed', { status: res.status }));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Faz upload multipart de um arquivo. Diferente de `request`, NÃO seta
 * Content-Type — o browser injeta o boundary do FormData sozinho. Faz 1
 * retry com refresh em 401, igual às demais chamadas.
 */
async function uploadFile<T>(path: string, file: File, fieldName = 'file'): Promise<T> {
  const build = () => {
    const fd = new FormData();
    fd.append(fieldName, file);
    const token = getStoredToken();
    return fetch(`${BASE}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Accept-Language': i18n.language || 'pt-BR',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: fd,
    });
  };
  let res = await build();
  if (res.status === 401 && (await tryRefresh())) {
    res = await build();
  }
  if (!res.ok) {
    let detail: unknown = null;
    try {
      detail = await res.json();
    } catch {
      // ignore
    }
    const msg =
      detail && typeof detail === 'object' && 'error' in detail && typeof detail.error === 'string'
        ? detail.error
        : i18n.t('common:api_errors.upload_failed', { status: res.status });
    const err = new Error(msg) as Error & { status: number; details: unknown };
    err.status = res.status;
    err.details = detail;
    throw err;
  }
  return (await res.json()) as T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res = await doFetch(path, init);

  // Cookie de access expirado? Tenta 1 refresh, depois 1 retry. Nunca
  // refresh na própria rota /refresh ou /logout pra evitar loop.
  if (
    res.status === 401 &&
    !path.startsWith('/api/auth/refresh') &&
    !path.startsWith('/api/auth/logout')
  ) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      res = await doFetch(path, init);
    }
  }

  if (res.status === 401) {
    // Refresh falhou (ou nem tentamos). Estado de auth foi pro lixo.
    clearAuth();
    for (const h of onUnauthorizedHandlers) h();
  }
  if (!res.ok) {
    let detail: unknown = null;
    try {
      detail = await res.json();
    } catch {
      // ignore
    }
    const msg =
      detail && typeof detail === 'object' && 'error' in detail && typeof detail.error === 'string'
        ? detail.error
        : `HTTP ${res.status}`;
    const err = new Error(msg) as Error & { status: number; details: unknown };
    err.status = res.status;
    err.details = detail;
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface SearchResults {
  servers: { id: string; label: string; hostname: string; group: string | null }[];
  accounts: { user: string; domain: string; serverId: string; serverLabel: string }[];
}

export type CveSeverity = 'critical' | 'high' | 'medium' | 'low';
export type CveAutoApplyMode = 'window' | 'immediate';

/** Timing de auto-apply por servidor: override + efetivo + padrão do workspace. */
export interface ServerCveTiming {
  /** Override do servidor; mode/hourUtc null = herdando o workspace. */
  override: { mode: CveAutoApplyMode | null; hourUtc: number | null };
  effective: { mode: CveAutoApplyMode; hourUtc: number };
  workspace: { enabled: boolean; mode: CveAutoApplyMode; hourUtc: number };
}

export interface CveAutoApplyPolicy {
  enabled: boolean;
  severities: CveSeverity[];
  hourUtc: number;
  mode: CveAutoApplyMode;
  configured: boolean;
}

export interface ChangelogItem {
  text: string;
  scope: string | null;
  commitUrl: string | null;
}
export interface ChangelogGroup {
  title: string;
  items: ChangelogItem[];
}
export interface ChangelogEntry {
  version: string;
  date: string | null;
  url: string | null;
  groups: ChangelogGroup[];
}
export interface ChangelogResult {
  entries: ChangelogEntry[];
  latest: string | null;
}

export const api = {
  search: (q: string) => request<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`),
  getChangelog: () => request<ChangelogResult>('/api/changelog'),
  getCveAutoApply: () => request<CveAutoApplyPolicy>('/api/cve-auto-apply'),
  setCveAutoApply: (input: {
    enabled: boolean;
    severities: CveSeverity[];
    hourUtc: number;
    mode: CveAutoApplyMode;
  }) =>
    request<CveAutoApplyPolicy>('/api/cve-auto-apply', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  getServerCveTiming: (id: string) =>
    request<ServerCveTiming>(`/api/servers/${id}/cve-timing`),
  setServerCveTiming: (
    id: string,
    input: { timing: 'inherit' | 'window' | 'immediate'; hourUtc?: number },
  ) =>
    request<{ ok: true }>(`/api/servers/${id}/cve-timing`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  listServers: () => request<ServerDTO[]>('/api/servers'),
  getServer: (id: string) => request<ServerDTO>(`/api/servers/${id}`),
  createServer: (input: CreateServerInput) =>
    request<CreateServerResponse>('/api/servers', { method: 'POST', body: JSON.stringify(input) }),
  refreshServer: (id: string) =>
    request<{ ok: true; errors: string[] }>(`/api/servers/${id}/refresh`, { method: 'POST' }),
  getHistory: (id: string, opts: { sinceMin?: number; metrics?: HistoryMetric[] } = {}) => {
    const q = new URLSearchParams();
    if (opts.sinceMin) q.set('sinceMin', String(opts.sinceMin));
    if (opts.metrics) q.set('metrics', opts.metrics.join(','));
    const qs = q.toString();
    return request<HistoryResponse>(`/api/servers/${id}/history${qs ? `?${qs}` : ''}`);
  },
  getSecurity: (id: string) =>
    request<{ report: SecurityAuditReport | null }>(`/api/servers/${id}/security`),
  listAlerts: (includeResolved = false) =>
    request<AlertDTO[]>(`/api/alerts${includeResolved ? '?includeResolved=1' : ''}`),
  listServerAlerts: (id: string) => request<AlertDTO[]>(`/api/servers/${id}/alerts`),
  listActivities: (limit = 30, opts: { serverPublicId?: string } = {}) => {
    const q = new URLSearchParams({ limit: String(limit) });
    if (opts.serverPublicId) q.set('server', opts.serverPublicId);
    return request<ActivityDTO[]>(`/api/activities?${q.toString()}`);
  },
  getActivity: (id: string) => request<ActivityDTO>(`/api/activities/${id}`),
  /** Limpa atividades do workspace. Filtros opcionais: kind, olderThanDays. */
  clearActivities: (opts: { kind?: string; olderThanDays?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.kind) q.set('kind', opts.kind);
    if (opts.olderThanDays != null) q.set('olderThanDays', String(opts.olderThanDays));
    const qs = q.toString();
    return request<{ removed: number }>(`/api/activities${qs ? `?${qs}` : ''}`, {
      method: 'DELETE',
    });
  },
  getPackageUpdates: (id: string) =>
    request<{ report: PackageUpdatesReport | null }>(`/api/servers/${id}/package-updates`),
  getWindowsInventory: (id: string) =>
    request<{ inventory: WindowsInventoryDTO | null }>(`/api/servers/${id}/windows-inventory`),
  deleteServer: (id: string) => request<void>(`/api/servers/${id}`, { method: 'DELETE' }),
  updateServer: (id: string, patch: UpdateServerInput) =>
    request<ServerDTO>(`/api/servers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  getAgentInstall: (id: string) =>
    request<{ agentToken: string; base: string; installCommand: string }>(
      `/api/servers/${id}/agent-token`,
    ),
  regenerateAgentToken: (id: string) =>
    request<{ agentToken: string }>(`/api/servers/${id}/regenerate-agent-token`, { method: 'POST' }),
  addWhmCredentials: (id: string, input: AddWhmCredentialsInput) =>
    request<{ ok: true }>(`/api/servers/${id}/whm-credentials`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  removeWhmCredentials: (id: string) =>
    request<void>(`/api/servers/${id}/whm-credentials`, { method: 'DELETE' }),
  enqueueTask: (id: string, input: AgentTaskCreateInput) =>
    request<AgentTaskDTO>(`/api/servers/${id}/tasks`, { method: 'POST', body: JSON.stringify(input) }),
  getTask: (serverId: string, taskId: number) =>
    request<AgentTaskDTO>(`/api/servers/${serverId}/tasks/${taskId}`),
  listTasks: (serverId: string, tool?: string) =>
    request<AgentTaskDTO[]>(
      `/api/servers/${serverId}/tasks${tool ? `?tool=${encodeURIComponent(tool)}` : ''}`,
    ),
  /** Lista tasks rodando (pending/claimed) — light, sem outputLog. */
  listActiveTasks: (serverId: string, tool?: string) => {
    const q = tool ? `?tool=${encodeURIComponent(tool)}` : '';
    return request<
      Array<{
        id: number;
        tool: string;
        status: 'pending' | 'claimed';
        createdAt: string;
        claimedAt: string | null;
      }>
    >(`/api/servers/${serverId}/active-tasks${q}`);
  },
  cancelTask: (serverId: string, taskId: number) =>
    request<AgentTaskDTO>(`/api/servers/${serverId}/tasks/${taskId}/cancel`, { method: 'POST' }),

  // Scheduled shell tasks (cron gerenciado pelo sCenter)
  listScheduledShell: (serverId: string) =>
    request<ScheduledShellTaskDTO[]>(`/api/servers/${serverId}/scheduled-shell`),
  createScheduledShell: (serverId: string, input: ScheduledShellTaskCreateInput) =>
    request<ScheduledShellTaskDTO>(`/api/servers/${serverId}/scheduled-shell`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateScheduledShell: (
    serverId: string,
    scheduledId: string,
    patch: ScheduledShellTaskUpdateInput,
  ) =>
    request<ScheduledShellTaskDTO>(`/api/servers/${serverId}/scheduled-shell/${scheduledId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteScheduledShell: (serverId: string, scheduledId: string) =>
    request<void>(`/api/servers/${serverId}/scheduled-shell/${scheduledId}`, {
      method: 'DELETE',
    }),
  runScheduledShellNow: (serverId: string, scheduledId: string) =>
    request<AgentTaskDTO>(`/api/servers/${serverId}/scheduled-shell/${scheduledId}/run-now`, {
      method: 'POST',
    }),

  // Auth
  login: (input: LoginInput) =>
    request<AuthResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify(input) }),
  googleLogin: (credential: string) =>
    request<AuthResponse>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    }),
  googleConfig: () =>
    request<{ enabled: boolean; clientId: string | null }>('/api/auth/google/config'),
  adminGetGoogleOAuth: () =>
    request<{
      clientId: string | null;
      active: boolean;
      updatedAt: string | null;
      updatedBy: string | null;
    }>('/api/admin/google-oauth'),
  adminUpdateGoogleOAuth: (patch: { clientId?: string; active?: boolean }) =>
    request<{
      clientId: string | null;
      active: boolean;
      updatedAt: string | null;
      updatedBy: string | null;
    }>('/api/admin/google-oauth', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  /** Revoga todas as sessões deste user (logout em todos os dispositivos). */
  logoutAll: () => request<{ ok: true }>('/api/auth/logout-all', { method: 'POST' }),
  whoami: () => request<WhoamiResponse>('/api/auth/whoami'),

  // Landing content overrides — pública por locale (sem auth).
  getLandingOverrides: (locale: string) =>
    request<{ locale: string; overrides: Record<string, string> }>(
      `/api/landing-content/${encodeURIComponent(locale)}`,
    ),
  // Admin
  adminListLandingContent: () =>
    request<{
      locales: string[];
      keys: Array<{
        key: string;
        label: string;
        group: 'hero' | 'seo';
        multiline: boolean;
        hint?: string;
        maxChars?: number;
      }>;
      overrides: Record<string, Record<string, string>>;
    }>('/api/admin/landing-content'),
  adminPutLandingContent: (input: { locale: string; key: string; value: string }) =>
    request<{ ok: true; deleted: boolean }>('/api/admin/landing-content', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  adminDeleteLandingContent: (locale: string, key: string) =>
    request<{ ok: true }>(
      `/api/admin/landing-content/${encodeURIComponent(locale)}/${encodeURIComponent(key)}`,
      { method: 'DELETE' },
    ),

  // Device-code install flow (tokenless from landing)
  getInstallMeta: (code: string) =>
    request<{
      code: string;
      status: 'pending' | 'approved' | 'expired';
      hostnameReported: string | null;
      osReported: string | null;
      ipReported: string | null;
      createdAt: string;
      expiresAt: string;
      approvedAt: string | null;
    }>(`/api/install/${encodeURIComponent(code)}`),
  approveInstall: (
    code: string,
    input: { label: string; hostname: string; group?: string | null },
  ) =>
    request<{ ok: true; server: { id: string; label: string } }>(
      `/api/install/${encodeURIComponent(code)}/approve`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  // Alert rules (registry + per-workspace overrides)
  listAlertRules: () => request<{ rules: AlertRuleStateDTO[] }>('/api/alert-rules'),
  updateAlertRule: (ruleId: string, patch: AlertRuleUpdateInput) =>
    request<AlertRuleStateDTO>(`/api/alert-rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  resetAlertRule: (ruleId: string) =>
    request<void>(`/api/alert-rules/${ruleId}`, { method: 'DELETE' }),

  // Alert rules per-SERVER (overrides do workspace pra esse server)
  listServerAlertRules: (serverPublicId: string) =>
    request<{ rules: ServerAlertRuleStateDTO[]; server: { id: string; label: string } }>(
      `/api/servers/${serverPublicId}/alert-rules`,
    ),
  updateServerAlertRule: (serverPublicId: string, ruleId: string, patch: AlertRuleUpdateInput) =>
    request<void>(`/api/servers/${serverPublicId}/alert-rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  resetServerAlertRule: (serverPublicId: string, ruleId: string) =>
    request<void>(`/api/servers/${serverPublicId}/alert-rules/${ruleId}`, { method: 'DELETE' }),

  // Security findings (workspace-scoped)
  findingsSummary: () => request<SecurityFindingsSummary>('/api/findings/summary'),
  findingsHistory: (opts: { hours?: number; severities?: Array<'critical' | 'high' | 'medium' | 'low'> } = {}) => {
    const p = new URLSearchParams();
    if (opts.hours) p.set('hours', String(opts.hours));
    if (opts.severities && opts.severities.length > 0) p.set('severities', opts.severities.join(','));
    const qs = p.toString();
    return request<{
      hours: number;
      severities: Array<'critical' | 'high' | 'medium' | 'low'>;
      points: Array<{ at: string; openCount: number }>;
    }>(`/api/findings/history${qs ? `?${qs}` : ''}`);
  },
  listFindings: (opts: { kevOnly?: boolean; status?: 'open' | 'resolved' | 'ignored'; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (opts.kevOnly) p.set('kevOnly', '1');
    if (opts.status) p.set('status', opts.status);
    if (opts.limit) p.set('limit', String(opts.limit));
    const qs = p.toString();
    return request<SecurityFindingDTO[]>(`/api/findings${qs ? `?${qs}` : ''}`);
  },
  me: () => request<UserDTO>('/api/auth/me'),
  myEntitlements: () => request<EntitlementsDTO>('/api/auth/me/entitlements'),
  signupStart: (input: SignupInput) =>
    request<SignupStartResponse>('/api/auth/signup', { method: 'POST', body: JSON.stringify(input) }),
  signupVerify: (input: SignupVerifyInput) =>
    request<AuthResponse>('/api/auth/signup/verify', { method: 'POST', body: JSON.stringify(input) }),
  signupResend: (email: string) =>
    request<SignupResendResponse>('/api/auth/signup/resend', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  // Billing
  billingPlans: () => request<PlanDTO[]>('/api/billing/plans'),
  billingGateways: () => request<{ currencies: ('BRL' | 'USD')[] }>('/api/billing/gateways'),
  billingSetCurrency: (currency: 'BRL' | 'USD') =>
    request<{ ok: true; currency: 'BRL' | 'USD' }>('/api/billing/currency', {
      method: 'POST',
      body: JSON.stringify({ currency }),
    }),
  billingAddons: () => request<AddonDTO[]>('/api/billing/addons'),
  billingMe: () => request<BillingMeResponse>('/api/billing/me'),
  billingCheckoutSubscription: (input: CheckoutSubscriptionInput) =>
    request<CheckoutSubscriptionResponse>('/api/billing/checkout/subscription', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  billingCheckoutCancel: () =>
    request<{ ok: true }>('/api/billing/checkout/cancel', { method: 'POST' }),
  billingStartTrial: () =>
    request<StartTrialResponse>('/api/billing/trial/start', { method: 'POST' }),
  billingInvoices: () => request<InvoiceListResponse>('/api/billing/invoices'),
  billingInvoicePdf: (publicId: string) =>
    downloadFile(`/api/billing/invoices/${encodeURIComponent(publicId)}/pdf`, `fatura-${publicId}.pdf`),

  // Admin · Billing (AbacatePay + Stripe)
  adminGetBilling: () => request<BillingSettingsResponse>('/api/admin/billing-settings'),
  adminUpdateBilling: (patch: BillingSettingsUpdateInput) =>
    request<BillingSettingsResponse>('/api/admin/billing-settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  adminUpdateBillingTrial: (input: BillingTrialUpdateInput) =>
    request<BillingSettingsResponse>('/api/admin/billing-settings/trial', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  adminRegisterBillingWebhook: (provider: BillingProvider) =>
    request<BillingSettingsResponse>('/api/admin/billing-settings/register-webhook', {
      method: 'POST',
      body: JSON.stringify({ provider }),
    }),
  adminListBillingEvents: (opts: { type?: 'webhook' | 'outgoing'; status?: 'ok' | 'error'; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.type) q.set('type', opts.type);
    if (opts.status) q.set('status', opts.status);
    if (opts.limit != null) q.set('limit', String(opts.limit));
    const qs = q.toString();
    return request<BillingEventsResponse>(`/api/admin/billing-events${qs ? `?${qs}` : ''}`);
  },
  adminGetBillingEvent: (publicId: string) =>
    request<BillingEventDetail>(`/api/admin/billing-events/${publicId}`),

  // Admin · Financeiro (dashboard + faturas)
  adminFinanceDashboard: () =>
    request<AdminFinanceDashboard>('/api/admin/billing/dashboard'),
  adminInvoices: (q: AdminInvoicesQuery = {}) => {
    const p = new URLSearchParams();
    if (q.status) p.set('status', q.status);
    if (q.workspaceId != null) p.set('workspaceId', String(q.workspaceId));
    if (q.limit != null) p.set('limit', String(q.limit));
    if (q.offset != null) p.set('offset', String(q.offset));
    const qs = p.toString();
    return request<InvoiceListResponse>(`/api/admin/billing/invoices${qs ? `?${qs}` : ''}`);
  },
  adminInvoicePdf: (publicId: string) =>
    downloadFile(
      `/api/admin/billing/invoices/${encodeURIComponent(publicId)}/pdf`,
      `fatura-${publicId}.pdf`,
    ),

  // Admin · CVE feeds (NVD + CISA KEV)
  adminGetCve: () =>
    request<{ settings: CveSettingsDTO; summary: CveCatalogSummary }>('/api/admin/cve'),
  adminUpdateCve: (patch: CveSettingsUpdateInput) =>
    request<CveSettingsDTO>('/api/admin/cve', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  adminTestCveKey: (apiKey?: string) =>
    request<CveTestResult>('/api/admin/cve/test', {
      method: 'POST',
      body: JSON.stringify(apiKey !== undefined ? { apiKey } : {}),
    }),
  adminSyncCve: () =>
    request<{ ok: boolean; hint: string }>('/api/admin/cve/sync', { method: 'POST' }),

  // Admin · Email logs (auditoria de envios SMTP)
  adminEmailLogs: (q: EmailLogsQuery = {}) => {
    const params = new URLSearchParams();
    if (q.limit != null) params.set('limit', String(q.limit));
    if (q.kind) params.set('kind', q.kind);
    if (q.uuid) params.set('uuid', q.uuid);
    if (q.recipient) params.set('recipient', q.recipient);
    if (q.okOnly) params.set('okOnly', '1');
    if (q.failOnly) params.set('failOnly', '1');
    const qs = params.toString();
    return request<EmailLogDTO[]>(`/api/admin/email-logs${qs ? `?${qs}` : ''}`);
  },
  // Admin · Users
  adminListUsers: (q: AdminUsersQuery = {}) => {
    const params = new URLSearchParams();
    if (q.q) params.set('q', q.q);
    if (q.role) params.set('role', q.role);
    if (q.subscriptionStatus) params.set('subscriptionStatus', q.subscriptionStatus);
    if (q.activeOnly != null) params.set('activeOnly', String(q.activeOnly));
    if (q.limit != null) params.set('limit', String(q.limit));
    if (q.offset != null) params.set('offset', String(q.offset));
    const qs = params.toString();
    return request<AdminUsersResponse>(`/api/admin/users${qs ? `?${qs}` : ''}`);
  },
  adminUpdateUser: (id: number, patch: AdminUserUpdateInput) =>
    request<{ ok: true }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  adminDeleteUser: (id: number) =>
    request<{ ok: true }>(`/api/admin/users/${id}`, { method: 'DELETE' }),
  adminUpdateUserPlan: (id: number, planCode: string) =>
    request<{ ok: true }>(`/api/admin/users/${id}/plan`, {
      method: 'PATCH',
      body: JSON.stringify({ planCode }),
    }),
  adminCancelUserPlan: (id: number, mode: AdminCancelPlanInput['mode']) =>
    request<AdminCancelPlanResponse>(`/api/admin/users/${id}/plan/cancel`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  // Admin · Plans
  adminListPlans: () => request<AdminPlansResponse>('/api/admin/plans'),
  adminCreatePlan: (input: AdminPlanCreateInput) =>
    request<AdminPlanDTO>('/api/admin/plans', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  adminUpdatePlan: (id: number, patch: AdminPlanUpdateInput) =>
    request<AdminPlanDTO>(`/api/admin/plans/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  adminDeletePlan: (id: number) =>
    request<{ ok: true }>(`/api/admin/plans/${id}`, { method: 'DELETE' }),

  getPreferences: () => request<UserPreferences>('/api/auth/me/preferences'),
  updatePreferences: (patch: Partial<UserPreferences>) =>
    request<UserPreferences>('/api/auth/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>('/api/auth/me/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // API keys (account-level — gerenciamento de chaves pra integração externa)
  listApiKeys: () => request<ApiKeyDTO[]>('/api/account/api-keys'),
  createApiKey: (input: { name: string; role?: 'user' | 'admin'; expiresInDays?: number }) =>
    request<ApiKeyDTO & { key: string }>('/api/account/api-keys', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  revokeApiKey: (id: string) =>
    request<void>(`/api/account/api-keys/${id}`, { method: 'DELETE' }),

  // Admin: AI
  // Admin: System settings (retenção de atividades, etc)
  getAdminStats: () => request<AdminStatsDTO>('/api/admin/stats'),
  getSystemSettings: () => request<SystemSettingsDTO>('/api/admin/system'),
  updateSystemSettings: (patch: SystemSettingsUpdateInput) =>
    request<SystemSettingsDTO>('/api/admin/system', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  purgeActivities: () =>
    request<{ removedByAge: number; removedByCount: number }>(
      '/api/admin/system/purge-activities',
      { method: 'POST' },
    ),
  // Backups (matriz + drill-down)
  getBackupMatrix: (days?: number) => {
    const q = days ? `?days=${days}` : '';
    return request<BackupMatrixResponse>(`/api/backups/matrix${q}`);
  },
  listBackupRuns: (opts: { serverId?: string; limit?: number } = {}) => {
    const params = new URLSearchParams();
    if (opts.serverId) params.set('serverId', opts.serverId);
    if (opts.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return request<BackupRunDTO[]>(`/api/backups/runs${qs ? `?${qs}` : ''}`);
  },

  reapplyDefaultProbes: () =>
    request<ReapplyDefaultProbesResult>('/api/admin/system/reapply-default-probes', {
      method: 'POST',
    }),

  // SMTP
  getSmtpSettings: () => request<SmtpSettingsDTO>('/api/admin/smtp'),
  updateSmtpSettings: (patch: SmtpSettingsUpdateInput) =>
    request<SmtpSettingsDTO>('/api/admin/smtp', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  testSmtp: (input: SmtpTestInput) =>
    request<SmtpTestResult>('/api/admin/smtp/test', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Admin: Object Storage (S3-compat, default Magalu Cloud)
  getObjectStorageSettings: () =>
    request<ObjectStorageSettingsDTO>('/api/admin/object-storage'),
  updateObjectStorageSettings: (patch: ObjectStorageSettingsUpdateInput) =>
    request<ObjectStorageSettingsDTO>('/api/admin/object-storage', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  testObjectStorage: (input?: {
    override?: {
      endpoint: string;
      region: string;
      accessKey: string;
      secretKey?: string | null;
      pathStyle?: boolean;
    };
  }) =>
    request<ObjectStorageTestResult>('/api/admin/object-storage/test', {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    }),
  createObjectStorageBucket: (bucket: string) =>
    request<{ ok: boolean; created: boolean; error?: string }>(
      '/api/admin/object-storage/bucket',
      { method: 'POST', body: JSON.stringify({ bucket }) },
    ),

  // Admin: Proxy outbound (webshare etc.)
  getProxySettings: () => request<ProxySettingsDTO>('/api/admin/proxy'),
  updateProxySettings: (patch: ProxySettingsUpdateInput) =>
    request<ProxySettingsDTO>('/api/admin/proxy', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  testProxy: (input?: {
    override?: {
      protocol: 'http' | 'socks5';
      host: string;
      port: number;
      username?: string | null;
      password?: string | null;
    };
    target?: string;
    timeoutMs?: number;
  }) =>
    request<ProxyTestResult>('/api/admin/proxy/test', {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    }),
  probeServerViaProxy: (id: string, target?: string) => {
    const q = target ? `?target=${encodeURIComponent(target)}` : '';
    return request<ProxyTestResult>(`/api/servers/${id}/proxy-probe${q}`, { method: 'POST' });
  },

  // Scheduled proxy probes (ping HTTP via proxy agendado)
  listProxyProbes: (serverId: string) =>
    request<ScheduledProxyProbeDTO[]>(`/api/servers/${serverId}/scheduled-probes`),
  createProxyProbe: (serverId: string, input: ScheduledProxyProbeCreateInput) =>
    request<ScheduledProxyProbeDTO>(`/api/servers/${serverId}/scheduled-probes`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProxyProbe: (serverId: string, probeId: string, patch: ScheduledProxyProbeUpdateInput) =>
    request<ScheduledProxyProbeDTO>(`/api/servers/${serverId}/scheduled-probes/${probeId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteProxyProbe: (serverId: string, probeId: string) =>
    request<void>(`/api/servers/${serverId}/scheduled-probes/${probeId}`, { method: 'DELETE' }),
  runProxyProbeNow: (serverId: string, probeId: string) =>
    request<ProxyTestResult>(`/api/servers/${serverId}/scheduled-probes/${probeId}/run-now`, {
      method: 'POST',
    }),
  listProxyProbeResults: (serverId: string, probeId: string, sinceMin?: number) => {
    const q = sinceMin ? `?sinceMin=${sinceMin}` : '';
    return request<ProxyProbeResultPoint[]>(
      `/api/servers/${serverId}/scheduled-probes/${probeId}/results${q}`,
    );
  },

  /** Visão consolidada de monitoramento — agrega todos os probes do
   *  workspace. Usado pela página /monitoring. */
  getMonitoringResources: (windowMin?: number) => {
    const qs = windowMin != null ? `?windowMin=${windowMin}` : '';
    return request<{
      rows: Array<{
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
        points: Array<{
          at: string;
          cpuPct: number | null;
          ramPct: number | null;
          diskMaxPct: number | null;
          netRxBps: number | null;
          netTxBps: number | null;
        }>;
      }>;
      windowMin: number;
    }>(`/api/monitoring/resources${qs}`);
  },

  getMonitoringProxyProbes: (windowMin?: number, sparkPoints?: number) => {
    const params = new URLSearchParams();
    if (windowMin != null) params.set('windowMin', String(windowMin));
    if (sparkPoints != null) params.set('sparkPoints', String(sparkPoints));
    const qs = params.toString();
    return request<{
      rows: Array<{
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
        recentPoints: Array<{ at: string; latencyMs: number | null; ok: boolean }>;
        windowMin: number;
        windowTotal: number;
        windowOk: number;
        windowAvgLatencyMs: number | null;
        windowP95LatencyMs: number | null;
        agentInstalled: boolean;
        agentOnline: boolean;
        agentLastSeenAt: string | null;
      }>;
      windowMin: number;
      sparkPoints: number;
    }>(`/api/monitoring/proxy-probes${qs ? `?${qs}` : ''}`);
  },

  // Brand público (não exige auth)
  getBrand: () =>
    request<{ brandAccent: string; brandFont: string; brandThemeDefault: 'dark' | 'light' }>(
      '/api/brand',
    ),

  getAISettings: () => request<AISettingsDTO>('/api/admin/ai'),
  updateAISettings: (patch: AISettingsUpdateInput) =>
    request<AISettingsDTO>('/api/admin/ai', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  testAI: (input: AITestInput) =>
    request<AITestResult>('/api/admin/ai/test', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  listAIModels: (input: AIListModelsInput) =>
    request<AIListModelsResult>('/api/admin/ai/models', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  chatAI: (input: AIChatInput) =>
    request<AIChatReply>('/api/admin/ai/chat', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  /**
   * Streaming variant. `onEvent` é chamado pra cada evento SSE:
   *   { type: 'chunk', text }   — pedaço de texto pra anexar à resposta
   *   { type: 'done', model, latencyMs, provider }
   *   { type: 'error', error }
   * Resolve quando o servidor fecha o stream (ou rejeita se a conexão cair).
   */
  chatAIStream: async (
    input: AIChatInput,
    onEvent: (e: AIChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> => {
    const token = getStoredToken();
    const res = await fetch(`${BASE}/api/admin/ai/chat/stream`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
      signal,
    });
    if (res.status === 401) {
      clearAuth();
      for (const h of onUnauthorizedHandlers) h();
      throw new Error(i18n.t('common:api_errors.unauthorized'));
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      // SSE: eventos separados por linha em branco
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const evt = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of evt.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            onEvent(JSON.parse(line.slice(6)) as AIChatStreamEvent);
          } catch {
            // ignore parse errors
          }
        }
      }
    }
  },

  // ── Tickets de suporte (usuário) ───────────────────────────────────
  listTickets: () => request<TicketDTO[]>('/api/tickets'),
  getTicket: (id: string) => request<TicketDTO>(`/api/tickets/${id}`),
  createTicket: (input: CreateTicketInput) =>
    request<TicketDTO>('/api/tickets', { method: 'POST', body: JSON.stringify(input) }),
  replyTicket: (id: string, input: ReplyTicketInput) =>
    request<TicketDTO>(`/api/tickets/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  uploadTicketAttachment: (id: string, file: File) =>
    uploadFile<TicketAttachmentDTO>(`/api/tickets/${id}/attachments`, file),
  /** URL de um anexo (redirect 302 → URL assinada). `inline` rende preview
   * no navegador; sem ele, força download. */
  ticketAttachmentUrl: (id: string, attachmentId: string, opts: { inline?: boolean } = {}) =>
    `${BASE}/api/tickets/${id}/attachments/${attachmentId}${opts.inline ? '?disposition=inline' : ''}`,

  // ── Tickets de suporte (admin/staff) ───────────────────────────────
  adminListTickets: (opts: { status?: string; priority?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.status) q.set('status', opts.status);
    if (opts.priority) q.set('priority', opts.priority);
    const qs = q.toString();
    return request<AdminTicketsResponse>(`/api/admin/tickets${qs ? `?${qs}` : ''}`);
  },
  adminGetTicket: (id: string) => request<AdminTicketDTO>(`/api/admin/tickets/${id}`),
  adminReplyTicket: (id: string, input: ReplyTicketInput) =>
    request<AdminTicketDTO>(`/api/admin/tickets/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  adminUpdateTicket: (id: string, input: AdminTicketUpdateInput) =>
    request<AdminTicketDTO>(`/api/admin/tickets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  adminTicketAttachmentUrl: (id: string, attachmentId: string, opts: { inline?: boolean } = {}) =>
    `${BASE}/api/admin/tickets/${id}/attachments/${attachmentId}${opts.inline ? '?disposition=inline' : ''}`,

  // ── Roadmap público (usuário) ───────────────────────────────────────
  listRoadmap: () => request<RoadmapItemDTO[]>('/api/roadmap'),
  getRoadmapCapabilities: () => request<RoadmapCapabilitiesDTO>('/api/roadmap/capabilities'),
  /** Gera uma descrição a partir do título via IA (409 se toggle off / IA off). */
  describeRoadmap: (title: string, locale: string) =>
    request<{ description: string }>('/api/roadmap/describe', {
      method: 'POST',
      body: JSON.stringify({ title, locale }),
    }),
  createRoadmapItem: (input: CreateRoadmapItemInput) =>
    request<RoadmapItemDTO>('/api/roadmap', { method: 'POST', body: JSON.stringify(input) }),
  voteRoadmapItem: (id: string) =>
    request<RoadmapItemDTO>(`/api/roadmap/${id}/vote`, { method: 'POST' }),
  unvoteRoadmapItem: (id: string) =>
    request<RoadmapItemDTO>(`/api/roadmap/${id}/vote`, { method: 'DELETE' }),

  // ── Roadmap público (admin/moderação) ───────────────────────────────
  listRoadmapPending: () => request<RoadmapItemDTO[]>('/api/roadmap/pending'),
  updateRoadmapItem: (id: string, input: AdminRoadmapUpdateInput) =>
    request<RoadmapItemDTO>(`/api/roadmap/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  /** (Re)gera as traduções por IA. Lança 409 se a IA não estiver configurada. */
  translateRoadmapItem: (id: string) =>
    request<RoadmapItemDTO>(`/api/roadmap/${id}/translate`, { method: 'POST' }),
  deleteRoadmapItem: (id: string) =>
    request<void>(`/api/roadmap/${id}`, { method: 'DELETE' }),
};

export type AIChatStreamEvent =
  | { type: 'chunk'; text: string }
  | { type: 'done'; model: string | null; latencyMs: number; provider: string }
  | { type: 'error'; error: string };
