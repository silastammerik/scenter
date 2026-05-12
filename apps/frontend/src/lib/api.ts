import type {
  AIChatInput,
  AIChatReply,
  AlertDTO,
  PackageUpdatesReport,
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
  AuthResponse,
  CreateServerInput,
  HistoryMetric,
  HistoryResponse,
  LoginInput,
  ServerDTO,
  UserDTO,
  UserPreferences,
} from '@repo/types';
import { clearAuth, getStoredToken } from '@/lib/auth';

export interface CreateServerResponse extends ServerDTO {
  agentToken: string;
}

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

/**
 * Builds the public URL the user should curl on their server. Resolution
 * order:
 *   1) VITE_API_URL (production builds bake this in)
 *   2) If we're on any *.scenter.cloud (or the apex) host, force the install
 *      URL to api.scenter.cloud — that subdomain is where /agent lives
 *      regardless of which front host (app., or apex) the user came from
 *   3) Fallback: current origin (works in local dev via Vite proxy /agent)
 */
export function agentInstallCommand(agentToken: string): string {
  let base = BASE;
  if (!base && typeof location !== 'undefined') {
    const onScenterCloud = /^(?:[a-z0-9-]+\.)?scenter\.cloud$/i.test(location.hostname);
    base = onScenterCloud ? 'https://api.scenter.cloud' : location.origin;
  }
  return `curl -fsSL "${base}/agent/install.sh?token=${agentToken}" | sudo bash`;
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    // Token rejected (expired or invalid). Wipe local state and let
    // listeners (AuthProvider) bring up the login screen.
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

export const api = {
  listServers: () => request<ServerDTO[]>('/api/servers'),
  getServer: (id: number) => request<ServerDTO>(`/api/servers/${id}`),
  createServer: (input: CreateServerInput) =>
    request<CreateServerResponse>('/api/servers', { method: 'POST', body: JSON.stringify(input) }),
  refreshServer: (id: number) =>
    request<{ ok: true; errors: string[] }>(`/api/servers/${id}/refresh`, { method: 'POST' }),
  getHistory: (id: number, opts: { sinceMin?: number; metrics?: HistoryMetric[] } = {}) => {
    const q = new URLSearchParams();
    if (opts.sinceMin) q.set('sinceMin', String(opts.sinceMin));
    if (opts.metrics) q.set('metrics', opts.metrics.join(','));
    const qs = q.toString();
    return request<HistoryResponse>(`/api/servers/${id}/history${qs ? `?${qs}` : ''}`);
  },
  getSecurity: (id: number) =>
    request<{ report: SecurityAuditReport | null }>(`/api/servers/${id}/security`),
  listAlerts: (includeResolved = false) =>
    request<AlertDTO[]>(`/api/alerts${includeResolved ? '?includeResolved=1' : ''}`),
  listServerAlerts: (id: number) => request<AlertDTO[]>(`/api/servers/${id}/alerts`),
  getPackageUpdates: (id: number) =>
    request<{ report: PackageUpdatesReport | null }>(`/api/servers/${id}/package-updates`),
  deleteServer: (id: number) => request<void>(`/api/servers/${id}`, { method: 'DELETE' }),
  getAgentInstall: (id: number) =>
    request<{ agentToken: string; base: string; installCommand: string }>(
      `/api/servers/${id}/agent-token`,
    ),
  regenerateAgentToken: (id: number) =>
    request<{ agentToken: string }>(`/api/servers/${id}/regenerate-agent-token`, { method: 'POST' }),
  addWhmCredentials: (id: number, input: AddWhmCredentialsInput) =>
    request<{ ok: true }>(`/api/servers/${id}/whm-credentials`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  removeWhmCredentials: (id: number) =>
    request<void>(`/api/servers/${id}/whm-credentials`, { method: 'DELETE' }),
  enqueueTask: (id: number, input: AgentTaskCreateInput) =>
    request<AgentTaskDTO>(`/api/servers/${id}/tasks`, { method: 'POST', body: JSON.stringify(input) }),
  getTask: (serverId: number, taskId: number) =>
    request<AgentTaskDTO>(`/api/servers/${serverId}/tasks/${taskId}`),
  listTasks: (serverId: number) => request<AgentTaskDTO[]>(`/api/servers/${serverId}/tasks`),

  // Auth
  login: (input: LoginInput) =>
    request<AuthResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify(input) }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<UserDTO>('/api/auth/me'),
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

  // Admin: AI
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
      throw new Error('não autorizado');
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
};

export type AIChatStreamEvent =
  | { type: 'chunk'; text: string }
  | { type: 'done'; model: string | null; latencyMs: number; provider: string }
  | { type: 'error'; error: string };
