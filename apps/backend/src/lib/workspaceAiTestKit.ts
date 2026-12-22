/**
 * Apoio pros testes das chaves de IA por workspace: store em memória e um
 * `fetch` falso que responde como os provedores. Nada aqui toca a rede.
 */
import type { WorkspaceAiProvider } from '@repo/types';
import type { WorkspaceAiKeyRow, WorkspaceAiStore } from '@/lib/workspaceAi';

export function createMemoryStore(): WorkspaceAiStore & { rows: WorkspaceAiKeyRow[] } {
  const rows: WorkspaceAiKeyRow[] = [];
  const find = (workspaceId: number, provider: string) =>
    rows.find((r) => r.workspaceId === workspaceId && r.provider === provider) ?? null;
  return {
    rows,
    async list(workspaceId) {
      return rows.filter((r) => r.workspaceId === workspaceId).map((r) => ({ ...r }));
    },
    async get(workspaceId, provider) {
      const row = find(workspaceId, provider);
      return row ? { ...row } : null;
    },
    async save(workspaceId, provider, data) {
      const now = new Date();
      const existing = find(workspaceId, provider);
      if (existing) {
        Object.assign(existing, {
          encryptedKey: data.encryptedKey,
          model: data.model,
          active: true,
          lastTestedAt: null,
          lastTestOk: null,
          updatedBy: data.actor,
          updatedAt: now,
        });
        return { ...existing };
      }
      const row: WorkspaceAiKeyRow = {
        workspaceId,
        provider,
        encryptedKey: data.encryptedKey,
        model: data.model,
        active: true,
        isDefault: false,
        lastTestedAt: null,
        lastTestOk: null,
        createdBy: data.actor,
        updatedBy: data.actor,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(row);
      return { ...row };
    },
    async update(workspaceId, provider, patch) {
      const row = find(workspaceId, provider);
      if (!row) return null;
      Object.assign(row, patch, { updatedAt: new Date() });
      return { ...row };
    },
    async setDefault(workspaceId, provider) {
      for (const r of rows) if (r.workspaceId === workspaceId) r.isDefault = r.provider === provider;
    },
    async remove(workspaceId, provider: WorkspaceAiProvider) {
      const idx = rows.findIndex((r) => r.workspaceId === workspaceId && r.provider === provider);
      if (idx === -1) return false;
      rows.splice(idx, 1);
      return true;
    },
  };
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect: string | undefined;
}

export type FakeResponder = (call: RecordedCall) => { status?: number; json?: unknown; text?: string } | Error;

const PROVIDER_HOSTS = new Set([
  'api.anthropic.com',
  'api.openai.com',
  'generativelanguage.googleapis.com',
  'api.x.ai',
]);

/**
 * Troca o `fetch` global. Chamadas pra 127.0.0.1/localhost (o próprio app em
 * teste) passam direto; hosts de provedores vão pro `responder`; qualquer
 * outro host falha o teste — garante que nenhum teste sai pra rede.
 */
export function installFakeFetch(responder: FakeResponder): { calls: RecordedCall[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const host = new URL(url).hostname;
    if (host === '127.0.0.1' || host === 'localhost') return original(input, init);
    if (!PROVIDER_HOSTS.has(host)) throw new Error(`teste tentou acessar host inesperado: ${host}`);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const call: RecordedCall = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      redirect: init?.redirect,
    };
    calls.push(call);
    const out = responder(call);
    if (out instanceof Error) throw out;
    const payload = out.text ?? JSON.stringify(out.json ?? {});
    return new Response(payload, {
      status: out.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

/** Respostas de sucesso no formato de cada provedor. */
export const okResponder: FakeResponder = (call) => {
  const { hostname, pathname } = new URL(call.url);
  if (hostname === 'api.anthropic.com') {
    if (pathname === '/v1/models') return { json: { data: [{ id: 'claude-fake-b' }, { id: 'claude-fake-a' }], has_more: false } };
    return { json: { content: [{ type: 'text', text: ' olá do claude ' }] } };
  }
  if (hostname === 'generativelanguage.googleapis.com' && pathname === '/v1beta/models') {
    return {
      json: {
        models: [
          { name: 'models/gemini-fake-chat', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-fake-embed', supportedGenerationMethods: ['embedContent'] },
        ],
      },
    };
  }
  if (pathname.endsWith('/models')) return { json: { data: [{ id: 'model-fake-2' }, { id: 'model-fake-1' }] } };
  return { json: { choices: [{ message: { content: ' olá ' } }] } };
};
