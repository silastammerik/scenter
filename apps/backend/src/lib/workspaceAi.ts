/**
 * Chaves de IA por workspace — cada cliente conecta a PRÓPRIA chave de API de
 * cada provedor (Anthropic, OpenAI, Gemini, xAI). Não existe chave
 * compartilhada da plataforma nem login com conta pessoal.
 *
 * Regras deste módulo:
 *  - A chave é só de escrita. Nenhum DTO, log, mensagem de erro ou exceção
 *    carrega a chave (nem mascarada, nem parcial).
 *  - No banco fica só o texto cifrado (`lib/secretBox`), amarrado a
 *    `ws:<workspaceId>:ai:<provider>`.
 *  - A URL de cada provedor é FIXA (a oficial). O workspace não escolhe URL:
 *    isso faria o servidor chamar endereços arbitrários (SSRF).
 *  - A chave em claro só existe em variável local, pelo tempo da chamada.
 *
 * Este arquivo não importa o Prisma: o acesso ao banco entra pelo
 * `WorkspaceAiStore` (ver `workspaceAiStore.ts`), o que deixa a lógica
 * testável sem banco.
 */
import {
  WORKSPACE_AI_PROVIDERS,
  type AIChatMessage,
  type WorkspaceAiKeyDTO,
  type WorkspaceAiKeyTestResult,
  type WorkspaceAiModelsResult,
  type WorkspaceAiProvider,
  type WorkspaceAiTestErrorCode,
} from '@repo/types';
import {
  AIHttpError,
  aiChatMessages,
  listModelsLive,
  type AIChatResult,
  type AIConfig,
} from '@/lib/ai';
import { ConflictError, HttpError, NotFoundError, UpstreamError } from '@/lib/errors';
import { t } from '@/lib/i18n';
import { SecretBoxError, encryptSecret, openSecret } from '@/lib/secretBox';

// ── Provedores (URLs oficiais fixas) ─────────────────────────────────

interface ProviderSpec {
  /** Nome de exibição (marca; não se traduz). */
  label: string;
  /** Base da API oficial. Nunca vem do usuário. */
  baseUrl: string;
  /** Modelo usado quando o workspace não escolheu um. */
  defaultModel: string;
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
}

export const WORKSPACE_AI_PROVIDER_SPECS: Readonly<Record<WorkspaceAiProvider, ProviderSpec>> = {
  anthropic: {
    label: 'Claude (Anthropic)',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-5-5',
    maxTokensParam: 'max_tokens',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    maxTokensParam: 'max_completion_tokens',
  },
  gemini: {
    label: 'Gemini (Google)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
    maxTokensParam: 'max_tokens',
  },
  xai: {
    label: 'Grok (xAI)',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-4.3',
    maxTokensParam: 'max_completion_tokens',
  },
};

export function isWorkspaceAiProvider(value: unknown): value is WorkspaceAiProvider {
  return typeof value === 'string' && (WORKSPACE_AI_PROVIDERS as readonly string[]).includes(value);
}

/** Chave de API: ASCII visível, sem espaço nem controle (vai num header HTTP). */
export const API_KEY_PATTERN = /^[\x21-\x7E]{8,512}$/;
/** Id de modelo: letras, dígitos e `. _ : / -`. */
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

/** AAD do secretBox: amarra o texto cifrado ao workspace e ao provedor. */
export function workspaceAiAad(workspaceId: number, provider: WorkspaceAiProvider): string {
  return `ws:${workspaceId}:ai:${provider}`;
}

// ── Redação de segredos em texto vindo de fora ───────────────────────

const REDACTED = '[redacted]';

/**
 * Remove de `text` qualquer ocorrência dos segredos (inteira, URL-encoded ou
 * em base64) e também versões "mascaradas" que alguns provedores devolvem
 * (ex: `sk-ab****wxyz`), que ainda revelariam pedaços da chave. Corta em
 * `maxLen`.
 */
export function redactSecrets(text: string, secrets: Array<string | null | undefined>, maxLen = 300): string {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (!secret) continue;
    const variants = new Set([
      secret,
      encodeURIComponent(secret),
      Buffer.from(secret, 'utf8').toString('base64'),
      Buffer.from(secret, 'utf8').toString('base64url'),
    ]);
    for (const v of variants) {
      if (v) out = out.split(v).join(REDACTED);
    }
    if (secret.length >= 8) {
      const head = secret.slice(0, 4);
      const tail = secret.slice(-4);
      // Palavras com máscara (`*`, `…`, `...`) que começam ou terminam como a chave.
      out = out.replace(/[A-Za-z0-9_\-*.…]{6,}/g, (word) => {
        const masked = word.includes('*') || word.includes('…') || word.includes('...');
        if (!masked) return word;
        const trimmed = word.replace(/^[.]+|[.]+$/g, '');
        return trimmed.startsWith(head) || trimmed.endsWith(tail) ? REDACTED : word;
      });
    }
  }
  return out.length > maxLen ? `${out.slice(0, maxLen)}…` : out;
}

/** Classifica uma falha de chamada ao provedor, sem expor o texto dele. */
export function classifyProviderError(err: unknown): { code: WorkspaceAiTestErrorCode; status: number | null } {
  if (err instanceof AIHttpError) {
    const s = err.status;
    // Gemini responde 400 (API_KEY_INVALID) pra chave errada.
    if (s === 400 || s === 401 || s === 403) return { code: 'invalid_key', status: s };
    if (s === 429) return { code: 'rate_limited', status: s };
    if (s >= 500) return { code: 'provider_unavailable', status: s };
    return { code: 'unknown', status: s };
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError' || name === 'TimeoutError') return { code: 'timeout', status: null };
  if (err instanceof TypeError) return { code: 'network', status: null };
  return { code: 'unknown', status: null };
}

function providerErrorMessage(code: WorkspaceAiTestErrorCode, provider: WorkspaceAiProvider): string {
  return t(`backend-api:workspace_ai.test_error.${code}`, {
    provider: WORKSPACE_AI_PROVIDER_SPECS[provider].label,
  });
}

// ── Persistência (interface) ─────────────────────────────────────────

export interface WorkspaceAiKeyRow {
  workspaceId: number;
  provider: string;
  encryptedKey: string;
  model: string | null;
  active: boolean;
  isDefault: boolean;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type WorkspaceAiKeyPatch = Partial<
  Pick<
    WorkspaceAiKeyRow,
    'encryptedKey' | 'model' | 'active' | 'isDefault' | 'lastTestedAt' | 'lastTestOk' | 'updatedBy'
  >
>;

/** Toda operação recebe `workspaceId`: não existe consulta sem escopo de tenant. */
export interface WorkspaceAiStore {
  list(workspaceId: number): Promise<WorkspaceAiKeyRow[]>;
  get(workspaceId: number, provider: WorkspaceAiProvider): Promise<WorkspaceAiKeyRow | null>;
  /** Cria ou substitui a chave do provedor. */
  save(
    workspaceId: number,
    provider: WorkspaceAiProvider,
    data: { encryptedKey: string; model: string | null; actor: string | null },
  ): Promise<WorkspaceAiKeyRow>;
  /** `null` quando não há chave salva pro provedor. */
  update(
    workspaceId: number,
    provider: WorkspaceAiProvider,
    patch: WorkspaceAiKeyPatch,
  ): Promise<WorkspaceAiKeyRow | null>;
  /** Marca `provider` como padrão e desmarca os outros (atômico). */
  setDefault(workspaceId: number, provider: WorkspaceAiProvider): Promise<void>;
  remove(workspaceId: number, provider: WorkspaceAiProvider): Promise<boolean>;
}

// ── DTO ──────────────────────────────────────────────────────────────

/**
 * Provedor padrão efetivo: o marcado como padrão (se ativo); senão o
 * primeiro ativo na ordem de `WORKSPACE_AI_PROVIDERS`.
 */
export function effectiveDefaultProvider(rows: WorkspaceAiKeyRow[]): WorkspaceAiProvider | null {
  const active = rows.filter((r) => r.active && isWorkspaceAiProvider(r.provider));
  const flagged = active.find((r) => r.isDefault);
  if (flagged) return flagged.provider as WorkspaceAiProvider;
  for (const p of WORKSPACE_AI_PROVIDERS) {
    if (active.some((r) => r.provider === p)) return p;
  }
  return null;
}

/**
 * Monta o DTO de um provedor. Lista de campos explícita, de propósito:
 * `encryptedKey` (e qualquer coluna futura) nunca vaza por spread.
 */
export function toWorkspaceAiKeyDTO(
  provider: WorkspaceAiProvider,
  row: WorkspaceAiKeyRow | null | undefined,
  defaultProvider: WorkspaceAiProvider | null,
): WorkspaceAiKeyDTO {
  return {
    provider,
    hasKey: !!row,
    model: row?.model ?? null,
    defaultModel: WORKSPACE_AI_PROVIDER_SPECS[provider].defaultModel,
    active: row?.active ?? false,
    isDefault: !!row && defaultProvider === provider,
    lastTestedAt: row?.lastTestedAt ? row.lastTestedAt.toISOString() : null,
    lastTestOk: row?.lastTestOk ?? null,
    updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

// ── Erros traduzidos ─────────────────────────────────────────────────

/** Converte falha do secretBox em erro HTTP traduzido (sem dado sensível). */
export function secretBoxHttpError(err: SecretBoxError): HttpError {
  switch (err.code) {
    case 'key_missing':
      return new HttpError(503, t('backend-core:secrets.key_missing'));
    case 'key_invalid':
      return new HttpError(503, t('backend-core:secrets.key_invalid'));
    default:
      return new ConflictError(t('backend-core:secrets.decrypt_failed'));
  }
}

function notConfigured(provider: WorkspaceAiProvider): NotFoundError {
  return new NotFoundError(
    t('backend-api:workspace_ai.not_configured', { provider: WORKSPACE_AI_PROVIDER_SPECS[provider].label }),
  );
}

// ── Serviço ──────────────────────────────────────────────────────────

export interface WorkspaceAiChatOptions {
  /** Limite de tokens da resposta (padrão 1024). */
  maxTokens?: number;
  /** Sobrescreve o modelo salvo no workspace só nesta chamada. */
  model?: string;
}

export interface WorkspaceAiChatResult extends AIChatResult {
  provider: WorkspaceAiProvider;
}

export function createWorkspaceAiService(store: WorkspaceAiStore) {
  async function dtoFor(workspaceId: number, provider: WorkspaceAiProvider): Promise<WorkspaceAiKeyDTO> {
    const rows = await store.list(workspaceId);
    return toWorkspaceAiKeyDTO(
      provider,
      rows.find((r) => r.provider === provider),
      effectiveDefaultProvider(rows),
    );
  }

  /**
   * Decifra a chave e roda `fn` com a config pronta. A chave em claro vive só
   * aqui dentro (escopo local) e some quando `fn` termina.
   */
  async function withKey<T>(
    row: WorkspaceAiKeyRow,
    provider: WorkspaceAiProvider,
    modelOverride: string | undefined,
    fn: (cfg: AIConfig, redact: (text: string) => string) => Promise<T>,
  ): Promise<T> {
    const aad = workspaceAiAad(row.workspaceId, provider);
    let apiKey: string;
    try {
      const opened = openSecret(row.encryptedKey, aad);
      apiKey = opened.plaintext;
      if (opened.usedPreviousKey) {
        // Rotação da chave mestra: regrava com a chave atual (melhor esforço).
        try {
          await store.update(row.workspaceId, provider, { encryptedKey: encryptSecret(apiKey, aad) });
        } catch {
          // segue: a leitura com a chave anterior continua funcionando
        }
      }
    } catch (err) {
      if (err instanceof SecretBoxError) throw secretBoxHttpError(err);
      throw err;
    }
    const spec = WORKSPACE_AI_PROVIDER_SPECS[provider];
    const cfg: AIConfig = {
      provider,
      apiKey,
      baseUrl: spec.baseUrl,
      model: modelOverride ?? row.model ?? spec.defaultModel,
      maxTokensParam: spec.maxTokensParam,
      noRedirect: true,
    };
    return fn(cfg, (text) => redactSecrets(text, [apiKey]));
  }

  return {
    /** Os quatro provedores, com ou sem chave salva. */
    async listKeys(workspaceId: number): Promise<WorkspaceAiKeyDTO[]> {
      const rows = await store.list(workspaceId);
      const def = effectiveDefaultProvider(rows);
      return WORKSPACE_AI_PROVIDERS.map((p) =>
        toWorkspaceAiKeyDTO(
          p,
          rows.find((r) => r.provider === p),
          def,
        ),
      );
    },

    /** Salva ou substitui a chave. Zera o resultado do último teste. */
    async saveKey(
      workspaceId: number,
      provider: WorkspaceAiProvider,
      input: { apiKey: string; model?: string | null },
      actor: string | null,
    ): Promise<WorkspaceAiKeyDTO> {
      let encryptedKey: string;
      try {
        encryptedKey = encryptSecret(input.apiKey, workspaceAiAad(workspaceId, provider));
      } catch (err) {
        if (err instanceof SecretBoxError) throw secretBoxHttpError(err);
        throw err;
      }
      await store.save(workspaceId, provider, { encryptedKey, model: input.model ?? null, actor });
      return dtoFor(workspaceId, provider);
    },

    /** Altera modelo / ativo / padrão sem precisar digitar a chave de novo. */
    async updateKey(
      workspaceId: number,
      provider: WorkspaceAiProvider,
      input: { model?: string | null; active?: boolean; isDefault?: boolean },
      actor: string | null,
    ): Promise<WorkspaceAiKeyDTO> {
      const patch: WorkspaceAiKeyPatch = { updatedBy: actor };
      if (input.model !== undefined) patch.model = input.model;
      if (input.active !== undefined) patch.active = input.active;
      if (input.isDefault === false) patch.isDefault = false;
      const row = await store.update(workspaceId, provider, patch);
      if (!row) throw notConfigured(provider);
      if (input.isDefault === true) await store.setDefault(workspaceId, provider);
      return dtoFor(workspaceId, provider);
    },

    async deleteKey(workspaceId: number, provider: WorkspaceAiProvider): Promise<void> {
      const removed = await store.remove(workspaceId, provider);
      if (!removed) throw notConfigured(provider);
    },

    /**
     * Testa a chave salva listando os modelos do provedor (não gasta tokens)
     * e grava o resultado. Em caso de falha devolve só o motivo classificado:
     * o texto do provedor não sai daqui.
     */
    async testKey(workspaceId: number, provider: WorkspaceAiProvider): Promise<WorkspaceAiKeyTestResult> {
      const row = await store.get(workspaceId, provider);
      if (!row) throw notConfigured(provider);
      const t0 = Date.now();
      let modelCount = 0;
      let errorCode: WorkspaceAiTestErrorCode | null = null;
      try {
        modelCount = await withKey(row, provider, undefined, async (cfg) => (await listModelsLive(cfg)).length);
      } catch (err) {
        if (err instanceof HttpError) throw err; // chave mestra ausente etc.
        errorCode = classifyProviderError(err).code;
      }
      const latencyMs = Date.now() - t0;
      await store.update(workspaceId, provider, { lastTestedAt: new Date(), lastTestOk: errorCode === null });
      return {
        ok: errorCode === null,
        provider,
        latencyMs,
        modelCount,
        errorCode,
        error: errorCode ? providerErrorMessage(errorCode, provider) : null,
        key: await dtoFor(workspaceId, provider),
      };
    },

    /** Modelos que a chave salva enxerga no provedor. */
    async listProviderModels(workspaceId: number, provider: WorkspaceAiProvider): Promise<WorkspaceAiModelsResult> {
      const row = await store.get(workspaceId, provider);
      if (!row) throw notConfigured(provider);
      try {
        const models = await withKey(row, provider, undefined, (cfg) => listModelsLive(cfg));
        return { provider, models, defaultModel: WORKSPACE_AI_PROVIDER_SPECS[provider].defaultModel };
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new UpstreamError(providerErrorMessage(classifyProviderError(err).code, provider));
      }
    },

    /**
     * Helper interno pra funcionalidades futuras: conversa com o provedor do
     * workspace usando a chave do próprio cliente. `'default'` usa o provedor
     * padrão do workspace. Decifra a chave na hora e a mantém só em escopo
     * local; erros saem traduzidos e sem a chave.
     *
     * NÃO decide o que pode ser enviado ao provedor: quem chamar responde
     * pelo conteúdo de `messages`.
     */
    async chat(
      workspaceId: number,
      providerOrDefault: WorkspaceAiProvider | 'default',
      messages: AIChatMessage[],
      opts: WorkspaceAiChatOptions = {},
    ): Promise<WorkspaceAiChatResult> {
      let provider: WorkspaceAiProvider;
      let row: WorkspaceAiKeyRow | null;
      if (providerOrDefault === 'default') {
        const rows = await store.list(workspaceId);
        const def = effectiveDefaultProvider(rows);
        if (!def) throw new NotFoundError(t('backend-api:workspace_ai.no_default'));
        provider = def;
        row = rows.find((r) => r.provider === def) ?? null;
      } else {
        provider = providerOrDefault;
        row = await store.get(workspaceId, provider);
      }
      if (!row) throw notConfigured(provider);
      const label = WORKSPACE_AI_PROVIDER_SPECS[provider].label;
      if (!row.active) throw new ConflictError(t('backend-api:workspace_ai.inactive', { provider: label }));

      return withKey(row, provider, opts.model, async (cfg, redact) => {
        try {
          const r = await aiChatMessages(cfg, messages, opts.maxTokens ?? 1024);
          return { ...r, provider };
        } catch (err) {
          // Erro novo, sem `cause`: o original pode conter a chave ecoada.
          // Redige sobre o corpo INTEIRO e só depois corta: uma chave que
          // cruzasse o corte sobraria pela metade.
          const detail =
            err instanceof AIHttpError
              ? `HTTP ${err.status}: ${redact(err.body)}`
              : redact(err instanceof Error ? err.message : String(err));
          throw new UpstreamError(t('backend-api:workspace_ai.upstream_failed', { provider: label, detail }));
        }
      });
    },
  };
}

export type WorkspaceAiService = ReturnType<typeof createWorkspaceAiService>;
