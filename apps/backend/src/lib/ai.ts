import type { AIChatMessage, AIProvider } from '@repo/types';

/**
 * Thin chat clients for the supported providers. Each one takes a small
 * config + prompt and returns the assistant's first response text.
 *
 * We don't depend on the official SDKs to keep deps lean — these are basic
 * HTTP calls against the well-known endpoints. When we add streaming or tool
 * use later, swap in `@anthropic-ai/sdk` / `openai`.
 */

export interface AIConfig {
  provider: AIProvider;
  apiKey: string | null;
  baseUrl: string | null;
  model: string | null;
  /**
   * Nome do campo de limite de tokens nas APIs compatíveis com OpenAI.
   * Padrão `max_tokens` (aceito por servidores compatíveis antigos); os
   * modelos atuais de OpenAI e xAI pedem `max_completion_tokens`.
   */
  maxTokensParam?: 'max_tokens' | 'max_completion_tokens';
  /**
   * Quando true, a chamada falha em vez de seguir um redirecionamento HTTP.
   * Usado com chaves de workspace: a credencial só vai pro host oficial.
   */
  noRedirect?: boolean;
}

/**
 * Erro HTTP devolvido pelo provedor. `status` permite classificar a falha.
 * `body` é a resposta inteira (não enumerável, fora de JSON/console.log):
 * quem precisa remover segredos do texto faz isso ANTES de cortar o tamanho.
 */
export class AIHttpError extends Error {
  declare readonly body: string;

  constructor(
    public readonly status: number,
    detail: string,
    body: string = detail,
  ) {
    super(`HTTP ${status}: ${detail}`);
    this.name = 'AIHttpError';
    Object.defineProperty(this, 'body', { value: body, enumerable: false });
  }
}

export interface AIChatResult {
  reply: string;
  model: string;
}

const DEFAULT_BASE_URL: Record<AIProvider, string> = {
  ollama: 'http://localhost:11434',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  vllm: 'http://localhost:8000/v1',
  // Google's OpenAI-compatible surface — same /chat/completions + /models shape.
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  // xAI (Grok) — API compatível com OpenAI: /chat/completions + /models.
  xai: 'https://api.x.ai/v1',
};

/** API nativa do Gemini — usada só pra listar modelos com `x-goog-api-key`. */
const GEMINI_NATIVE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const DEFAULT_MODEL: Record<AIProvider, string> = {
  ollama: 'llama3.1',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5',
  // vLLM serves whatever model was started with --model; no universal default.
  vllm: '',
  gemini: 'gemini-2.0-flash',
  xai: 'grok-4.3',
};

// Gemini's /models endpoint returns ids prefixed with "models/" (e.g.
// "models/gemini-2.0-flash"), but /chat/completions wants the bare name.
// Normalize both ways so a dropdown-selected id works in chat unchanged.
function stripGeminiPrefix(model: string): string {
  return model.replace(/^models\//, '');
}

const TIMEOUT_MS = 30_000;

async function postJSON(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  noRedirect = false,
): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      ...(noRedirect ? { redirect: 'error' as const } : {}),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // some endpoints return text on error
    }
    if (!res.ok) {
      const detail =
        parsed && typeof parsed === 'object' && parsed && 'error' in parsed
          ? JSON.stringify((parsed as { error: unknown }).error).slice(0, 300)
          : text.slice(0, 300);
      throw new AIHttpError(res.status, detail, text);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

async function getJSON(
  url: string,
  headers: Record<string, string>,
  noRedirect = false,
): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers,
      signal: ctrl.signal,
      ...(noRedirect ? { redirect: 'error' as const } : {}),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // some endpoints return non-JSON on error
    }
    if (!res.ok) {
      const detail =
        parsed && typeof parsed === 'object' && parsed && 'error' in parsed
          ? JSON.stringify((parsed as { error: unknown }).error).slice(0, 300)
          : text.slice(0, 300);
      throw new AIHttpError(res.status, detail, text);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

async function chatOllama(cfg: AIConfig, messages: AIChatMessage[], maxTokens: number): Promise<AIChatResult> {
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.ollama).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL.ollama;
  const resp = (await postJSON(`${base}/api/chat`, {
    model,
    stream: false,
    messages,
    options: { num_predict: maxTokens },
  }, {})) as { message?: { content?: string } };
  const reply = resp?.message?.content?.trim() ?? '';
  return { reply, model };
}

type OpenAICompatProvider = 'openai' | 'xai';

// OpenAI e xAI (Grok) falam o mesmo protocolo: Bearer + /chat/completions.
async function chatOpenAI(
  cfg: AIConfig,
  messages: AIChatMessage[],
  maxTokens: number,
  provider: OpenAICompatProvider = 'openai',
): Promise<AIChatResult> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL[provider]).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL[provider];
  const resp = (await postJSON(
    `${base}/chat/completions`,
    { model, messages, [cfg.maxTokensParam ?? 'max_tokens']: maxTokens },
    { Authorization: `Bearer ${cfg.apiKey}` },
    cfg.noRedirect,
  )) as { choices?: Array<{ message?: { content?: string } }> };
  const reply = resp?.choices?.[0]?.message?.content?.trim() ?? '';
  return { reply, model };
}

async function chatAnthropic(cfg: AIConfig, messages: AIChatMessage[], maxTokens: number): Promise<AIChatResult> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.anthropic).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL.anthropic;
  const resp = (await postJSON(
    `${base}/messages`,
    { model, max_tokens: maxTokens, messages },
    {
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
    },
    cfg.noRedirect,
  )) as { content?: Array<{ type: string; text?: string }> };
  const reply = resp?.content?.find((c) => c.type === 'text')?.text?.trim() ?? '';
  return { reply, model };
}

// vLLM exposes an OpenAI-compatible API on /v1/* — same chat completions
// shape, key usually optional (depends on how vllm was started).
async function chatVLLM(cfg: AIConfig, messages: AIChatMessage[], maxTokens: number): Promise<AIChatResult> {
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.vllm).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL.vllm;
  if (!model) throw new Error('model é obrigatório no vLLM (defina no campo "model")');
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const resp = (await postJSON(
    `${base}/chat/completions`,
    { model, messages, max_tokens: maxTokens },
    headers,
  )) as { choices?: Array<{ message?: { content?: string } }> };
  const reply = resp?.choices?.[0]?.message?.content?.trim() ?? '';
  return { reply, model };
}

// Gemini via the OpenAI-compatible endpoint — Bearer auth, same chat shape as
// OpenAI. Key is required; model id is normalized to drop any "models/" prefix.
async function chatGemini(cfg: AIConfig, messages: AIChatMessage[], maxTokens: number): Promise<AIChatResult> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.gemini).replace(/\/$/, '');
  const model = stripGeminiPrefix(cfg.model ?? DEFAULT_MODEL.gemini);
  const resp = (await postJSON(
    `${base}/chat/completions`,
    { model, messages, max_tokens: maxTokens },
    { Authorization: `Bearer ${cfg.apiKey}` },
    cfg.noRedirect,
  )) as { choices?: Array<{ message?: { content?: string } }> };
  const reply = resp?.choices?.[0]?.message?.content?.trim() ?? '';
  return { reply, model };
}

/**
 * Multi-turn chat. `messages` is the full conversation history with alternating
 * user/assistant roles. `maxTokens` caps the reply length.
 */
export async function aiChatMessages(
  cfg: AIConfig,
  messages: AIChatMessage[],
  maxTokens = 1024,
): Promise<AIChatResult> {
  switch (cfg.provider) {
    case 'ollama':
      return chatOllama(cfg, messages, maxTokens);
    case 'openai':
      return chatOpenAI(cfg, messages, maxTokens);
    case 'anthropic':
      return chatAnthropic(cfg, messages, maxTokens);
    case 'vllm':
      return chatVLLM(cfg, messages, maxTokens);
    case 'gemini':
      return chatGemini(cfg, messages, maxTokens);
    case 'xai':
      return chatOpenAI(cfg, messages, maxTokens, 'xai');
  }
}

/** Single-prompt helper used by /ai/test. Keeps the old call sites working. */
export async function aiChat(cfg: AIConfig, prompt: string): Promise<AIChatResult> {
  return aiChatMessages(cfg, [{ role: 'user', content: prompt }], 100);
}

// ── Streaming ─────────────────────────────────────────────────────────────
//
// Each provider has its own wire format for incremental tokens:
//   ollama: NDJSON (newline-delimited JSON), one obj per chunk
//   openai/vllm: SSE — "data: {...}\n\n", "data: [DONE]" terminator
//   anthropic: SSE — multiple event types; we pick `content_block_delta`
//
// We expose a single `aiChatStream` that yields incremental text chunks via
// the `onChunk` callback and resolves once the provider closes the stream.

type StreamChunkHandler = (text: string) => void;

async function* streamLines(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new AIHttpError(res.status, text.slice(0, 300), text);
  }
  if (!res.body) throw new Error('resposta sem body (não-stream?)');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      yield line;
    }
  }
  if (buf) yield buf;
}

async function streamOllama(
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<{ model: string }> {
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.ollama).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL.ollama;
  for await (const line of streamLines(
    `${base}/api/chat`,
    { model, stream: true, messages, options: { num_predict: maxTokens } },
    {},
    signal,
  )) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line) as { message?: { content?: string } };
      const text = obj?.message?.content;
      if (text) onChunk(text);
    } catch {
      // partial JSON between buffers — ignore
    }
  }
  return { model };
}

async function streamOpenAICompat(
  url: string,
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  maxTokens: number,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<void> {
  for await (const line of streamLines(
    url,
    { model: cfg.model, messages, [cfg.maxTokensParam ?? 'max_tokens']: maxTokens, stream: true },
    headers,
    signal,
  )) {
    if (!line.startsWith('data: ')) continue;
    const data = line.slice(6).trim();
    if (data === '[DONE]') break;
    try {
      const obj = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
      const text = obj?.choices?.[0]?.delta?.content;
      if (text) onChunk(text);
    } catch {
      // ignore
    }
  }
}

async function streamOpenAI(
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  maxTokens: number,
  signal?: AbortSignal,
  provider: OpenAICompatProvider = 'openai',
): Promise<{ model: string }> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL[provider]).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL[provider];
  await streamOpenAICompat(
    `${base}/chat/completions`,
    { ...cfg, model },
    messages,
    onChunk,
    maxTokens,
    { Authorization: `Bearer ${cfg.apiKey}` },
    signal,
  );
  return { model };
}

async function streamVLLM(
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<{ model: string }> {
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.vllm).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL.vllm;
  if (!model) throw new Error('model é obrigatório no vLLM');
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  await streamOpenAICompat(
    `${base}/chat/completions`,
    { ...cfg, model },
    messages,
    onChunk,
    maxTokens,
    headers,
    signal,
  );
  return { model };
}

async function streamGemini(
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<{ model: string }> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.gemini).replace(/\/$/, '');
  const model = stripGeminiPrefix(cfg.model ?? DEFAULT_MODEL.gemini);
  await streamOpenAICompat(
    `${base}/chat/completions`,
    { ...cfg, model },
    messages,
    onChunk,
    maxTokens,
    { Authorization: `Bearer ${cfg.apiKey}` },
    signal,
  );
  return { model };
}

async function streamAnthropic(
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<{ model: string }> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.anthropic).replace(/\/$/, '');
  const model = cfg.model ?? DEFAULT_MODEL.anthropic;
  for await (const line of streamLines(
    `${base}/messages`,
    { model, max_tokens: maxTokens, messages, stream: true },
    { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
    signal,
  )) {
    if (!line.startsWith('data: ')) continue;
    try {
      const obj = JSON.parse(line.slice(6)) as {
        type?: string;
        delta?: { type?: string; text?: string };
      };
      if (obj.type === 'content_block_delta' && obj.delta?.type === 'text_delta' && obj.delta.text) {
        onChunk(obj.delta.text);
      }
    } catch {
      // ignore
    }
  }
  return { model };
}

export async function aiChatStream(
  cfg: AIConfig,
  messages: AIChatMessage[],
  onChunk: StreamChunkHandler,
  signal?: AbortSignal,
  maxTokens = 1024,
): Promise<{ model: string }> {
  switch (cfg.provider) {
    case 'ollama':
      return streamOllama(cfg, messages, onChunk, maxTokens, signal);
    case 'openai':
      return streamOpenAI(cfg, messages, onChunk, maxTokens, signal);
    case 'anthropic':
      return streamAnthropic(cfg, messages, onChunk, maxTokens, signal);
    case 'vllm':
      return streamVLLM(cfg, messages, onChunk, maxTokens, signal);
    case 'gemini':
      return streamGemini(cfg, messages, onChunk, maxTokens, signal);
    case 'xai':
      return streamOpenAI(cfg, messages, onChunk, maxTokens, signal, 'xai');
  }
}

/**
 * List the models the provider currently exposes. Lighter than `aiChat` —
 * uses 0 tokens, so it's the cheapest "is this reachable" check.
 *
 * Ollama:   GET /api/tags          → models já baixados
 * OpenAI:   GET /v1/models         → todos os modelos da org
 * vLLM:     GET /v1/models         → o(s) modelo(s) servido(s)
 * Gemini:   GET /openai/models     → modelos da conta (ids com prefixo models/)
 * xAI:      GET /v1/models         → modelos da conta
 * Anthropic: hard-coded snapshot   → Anthropic não publica /models público
 */
export async function listModels(cfg: AIConfig): Promise<string[]> {
  switch (cfg.provider) {
    case 'ollama': {
      const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.ollama).replace(/\/$/, '');
      const r = (await getJSON(`${base}/api/tags`, {})) as {
        models?: Array<{ name?: string; model?: string }>;
      };
      const names = (r.models ?? [])
        .map((m) => m.name ?? m.model ?? '')
        .filter((n): n is string => !!n);
      return names.sort();
    }
    case 'openai':
    case 'xai':
    case 'vllm': {
      const base = (cfg.baseUrl ?? DEFAULT_BASE_URL[cfg.provider]).replace(/\/$/, '');
      const headers: Record<string, string> = {};
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      const r = (await getJSON(`${base}/models`, headers, cfg.noRedirect)) as {
        data?: Array<{ id?: string }>;
      };
      const names = (r.data ?? []).map((m) => m.id ?? '').filter((n): n is string => !!n);
      return names.sort();
    }
    case 'gemini': {
      const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.gemini).replace(/\/$/, '');
      const headers: Record<string, string> = {};
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      const r = (await getJSON(`${base}/models`, headers)) as {
        data?: Array<{ id?: string }>;
      };
      const names = (r.data ?? [])
        .map((m) => stripGeminiPrefix(m.id ?? ''))
        .filter((n): n is string => !!n);
      return names.sort();
    }
    case 'anthropic': {
      // Anthropic doesn't expose a public list-models endpoint. Snapshot of
      // current GA models — update when a new family ships.
      return [
        'claude-opus-4-7',
        'claude-sonnet-4-7',
        'claude-sonnet-4-6',
        'claude-sonnet-4-5',
        'claude-haiku-4-5',
        'claude-haiku-4-6',
      ];
    }
  }
}

/**
 * Lista os modelos consultando de verdade a API do provedor, com a chave
 * informada. Diferente de `listModels`, nunca devolve lista fixa: serve pra
 * validar uma chave sem gastar tokens.
 *
 * Anthropic: GET /v1/models (x-api-key + anthropic-version)
 * Gemini:    GET /v1beta/models da API nativa (x-goog-api-key no header,
 *            nunca na URL), só modelos que aceitam generateContent
 * OpenAI/xAI: GET /v1/models (Bearer)
 */
export async function listModelsLive(cfg: AIConfig): Promise<string[]> {
  if (!cfg.apiKey) throw new Error('apiKey ausente');
  switch (cfg.provider) {
    case 'anthropic': {
      const base = (cfg.baseUrl ?? DEFAULT_BASE_URL.anthropic).replace(/\/$/, '');
      const r = (await getJSON(
        `${base}/models?limit=1000`,
        { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
        cfg.noRedirect,
      )) as { data?: Array<{ id?: string }> };
      return (r?.data ?? []).map((m) => m.id ?? '').filter((n) => !!n).sort();
    }
    case 'gemini': {
      const r = (await getJSON(
        `${GEMINI_NATIVE_BASE_URL}/models?pageSize=1000`,
        { 'x-goog-api-key': cfg.apiKey },
        cfg.noRedirect,
      )) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
      return (r?.models ?? [])
        .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => stripGeminiPrefix(m.name ?? ''))
        .filter((n) => !!n)
        .sort();
    }
    default:
      return listModels(cfg);
  }
}

/** Resolves a config from persisted settings + transient overrides. */
export function mergeConfig(
  saved: { provider: string; apiKey: string | null; baseUrl: string | null; model: string | null },
  override: Partial<AIConfig>,
): AIConfig {
  return {
    provider: (override.provider ?? (saved.provider as AIProvider)) as AIProvider,
    apiKey: override.apiKey ?? saved.apiKey ?? null,
    baseUrl: override.baseUrl !== undefined ? override.baseUrl : saved.baseUrl,
    model: override.model !== undefined ? override.model : saved.model,
  };
}

export { DEFAULT_BASE_URL, DEFAULT_MODEL };
