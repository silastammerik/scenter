import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { WORKSPACE_AI_PROVIDERS, type WorkspaceAiProvider } from '@repo/types';
import { AIHttpError } from '@/lib/ai';
import { HttpError } from '@/lib/errors';
import { SECRETS_KEY_ENV, SECRETS_PREVIOUS_KEY_ENV, decryptSecret } from '@/lib/secretBox';
import {
  API_KEY_PATTERN,
  MODEL_PATTERN,
  WORKSPACE_AI_PROVIDER_SPECS,
  classifyProviderError,
  createWorkspaceAiService,
  effectiveDefaultProvider,
  redactSecrets,
  toWorkspaceAiKeyDTO,
  workspaceAiAad,
  type WorkspaceAiKeyRow,
} from '@/lib/workspaceAi';
import { createMemoryStore, installFakeFetch, okResponder, type FakeResponder } from '@/lib/workspaceAiTestKit';

// Chaves obviamente falsas — nunca use chave real em teste.
const FAKE_KEY = 'sk-test-FAKE-not-a-real-key-000000';
const OTHER_FAKE_KEY = 'xx-test-FAKE-another-fake-key-1111';
const WS = 7;

function row(provider: WorkspaceAiProvider, over: Partial<WorkspaceAiKeyRow> = {}): WorkspaceAiKeyRow {
  return {
    workspaceId: WS,
    provider,
    encryptedKey: 'v1.aaaa.bbbb.cccc',
    model: null,
    active: true,
    isDefault: false,
    lastTestedAt: null,
    lastTestOk: null,
    createdBy: null,
    updatedBy: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    ...over,
  };
}

async function rejectsHttp(p: Promise<unknown>, status: number): Promise<HttpError> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof HttpError, `esperava HttpError, veio ${String(err)}`);
    assert.equal(err.status, status);
    return err;
  }
  assert.fail('esperava erro');
}

describe('workspaceAi — lógica pura', () => {
  it('provedores permitidos são só os quatro de nuvem, com URL oficial fixa', () => {
    assert.deepEqual([...WORKSPACE_AI_PROVIDERS].sort(), ['anthropic', 'gemini', 'openai', 'xai']);
    assert.deepEqual(
      Object.fromEntries(WORKSPACE_AI_PROVIDERS.map((p) => [p, WORKSPACE_AI_PROVIDER_SPECS[p].baseUrl])),
      {
        anthropic: 'https://api.anthropic.com/v1',
        openai: 'https://api.openai.com/v1',
        gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
        xai: 'https://api.x.ai/v1',
      },
    );
  });

  it('AAD amarra workspace e provedor', () => {
    assert.equal(workspaceAiAad(12, 'xai'), 'ws:12:ai:xai');
  });

  it('DTO nunca contém a chave, nem cifrada', () => {
    const r = row('openai', {
      encryptedKey: `v1.iv.tag.${FAKE_KEY}`,
      model: 'model-fake-1',
      lastTestedAt: new Date('2026-02-03T04:05:06Z'),
      lastTestOk: true,
      createdBy: 'quem-criou',
      updatedBy: 'quem-alterou',
    });
    const dto = toWorkspaceAiKeyDTO('openai', r, 'openai');
    assert.deepEqual(Object.keys(dto).sort(), [
      'active',
      'defaultModel',
      'hasKey',
      'isDefault',
      'lastTestOk',
      'lastTestedAt',
      'model',
      'provider',
      'updatedAt',
    ]);
    const json = JSON.stringify(dto);
    assert.ok(!json.includes(FAKE_KEY));
    assert.ok(!json.includes('v1.iv.tag'));
    assert.ok(!/key"\s*:\s*"/i.test(json.replace('"hasKey"', '')));
    assert.equal(dto.hasKey, true);
    assert.equal(dto.lastTestedAt, '2026-02-03T04:05:06.000Z');
  });

  it('DTO de provedor sem chave', () => {
    assert.deepEqual(toWorkspaceAiKeyDTO('gemini', null, null), {
      provider: 'gemini',
      hasKey: false,
      model: null,
      defaultModel: WORKSPACE_AI_PROVIDER_SPECS.gemini.defaultModel,
      active: false,
      isDefault: false,
      lastTestedAt: null,
      lastTestOk: null,
      updatedAt: null,
    });
  });

  it('provedor padrão efetivo: marcado e ativo, senão o primeiro ativo', () => {
    assert.equal(effectiveDefaultProvider([]), null);
    assert.equal(effectiveDefaultProvider([row('xai'), row('openai')]), 'openai');
    assert.equal(effectiveDefaultProvider([row('xai', { isDefault: true }), row('openai')]), 'xai');
    assert.equal(effectiveDefaultProvider([row('xai', { isDefault: true, active: false }), row('gemini')]), 'gemini');
    assert.equal(effectiveDefaultProvider([row('xai', { active: false })]), null);
  });

  it('validação de chave e de modelo', () => {
    assert.ok(API_KEY_PATTERN.test(FAKE_KEY));
    for (const bad of ['curta', 'tem espaco no meio 123', 'quebra\nde-linha-123', 'acento-ç-12345', 'a'.repeat(513)]) {
      assert.ok(!API_KEY_PATTERN.test(bad), bad);
    }
    for (const ok of ['gpt-6-luna', 'claude-haiku-5-5', 'gemini-3.5-flash-lite', 'grok-4.3', 'models/x:1']) {
      assert.ok(MODEL_PATTERN.test(ok), ok);
    }
    for (const bad of ['', ' a', 'a b', 'http://x?y', '../x', 'a'.repeat(129)]) {
      assert.ok(!MODEL_PATTERN.test(bad), bad);
    }
  });

  it('redactSecrets remove a chave inteira, codificada e mascarada', () => {
    const b64 = Buffer.from(FAKE_KEY).toString('base64');
    const samples = [
      `Incorrect API key provided: ${FAKE_KEY}.`,
      `duas vezes ${FAKE_KEY} e ${FAKE_KEY}`,
      `{"error":{"message":"bad key \\"${FAKE_KEY}\\""}}`,
      `basic ${b64}`,
      `mascarada sk-t***************************0000 aqui`,
      `mascarada sk-te...0000`,
      `mascarada ****0000`,
    ];
    for (const s of samples) {
      const out = redactSecrets(s, [FAKE_KEY]);
      assert.ok(!out.includes(FAKE_KEY), out);
      assert.ok(!out.includes(b64), out);
      assert.ok(!out.includes('0000'), out);
      assert.ok(!out.includes('sk-t'), out);
      assert.ok(out.includes('[redacted]'), out);
    }
    const encoded = 'k/+=fake key&000000';
    assert.ok(!redactSecrets(`url?key=${encodeURIComponent(encoded)}`, [encoded]).includes('fake'));
  });

  it('redactSecrets preserva texto sem segredo, aceita vários segredos e corta o tamanho', () => {
    assert.equal(redactSecrets('HTTP 401: invalid x-api-key', [FAKE_KEY]), 'HTTP 401: invalid x-api-key');
    assert.equal(redactSecrets('nada', [null, undefined, '']), 'nada');
    const out = redactSecrets(`${FAKE_KEY} ${OTHER_FAKE_KEY}`, [FAKE_KEY, OTHER_FAKE_KEY]);
    assert.equal(out, '[redacted] [redacted]');
    assert.equal(redactSecrets('x'.repeat(1000), [FAKE_KEY], 50).length, 51);
    // O corte acontece DEPOIS da redação: chave no limite não sobra pela metade.
    const edge = redactSecrets(`${'x'.repeat(40)}${FAKE_KEY}`, [FAKE_KEY], 50);
    assert.ok(!edge.includes('sk-test'));
  });

  it('classifyProviderError', () => {
    const code = (e: unknown) => classifyProviderError(e).code;
    assert.equal(code(new AIHttpError(401, 'x')), 'invalid_key');
    assert.equal(code(new AIHttpError(403, 'x')), 'invalid_key');
    assert.equal(code(new AIHttpError(400, 'API key not valid')), 'invalid_key');
    assert.equal(code(new AIHttpError(429, 'x')), 'rate_limited');
    assert.equal(code(new AIHttpError(503, 'x')), 'provider_unavailable');
    assert.equal(code(new AIHttpError(404, 'x')), 'unknown');
    assert.equal(code(new DOMException('aborted', 'AbortError')), 'timeout');
    assert.equal(code(new TypeError('fetch failed')), 'network');
    assert.equal(code(new Error('qualquer')), 'unknown');
  });
});

describe('workspaceAi — serviço com fetch falso', () => {
  const savedEnv = { cur: process.env[SECRETS_KEY_ENV], prev: process.env[SECRETS_PREVIOUS_KEY_ENV] };
  let fake: ReturnType<typeof installFakeFetch> | null = null;
  const useFetch = (responder: FakeResponder = okResponder) => (fake = installFakeFetch(responder));

  beforeEach(() => {
    process.env[SECRETS_KEY_ENV] = randomBytes(32).toString('hex');
    delete process.env[SECRETS_PREVIOUS_KEY_ENV];
  });

  afterEach(() => {
    fake?.restore();
    fake = null;
    for (const [name, value] of [
      [SECRETS_KEY_ENV, savedEnv.cur],
      [SECRETS_PREVIOUS_KEY_ENV, savedEnv.prev],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('salva cifrado, amarrado ao workspace e ao provedor', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    const dto = await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY, model: 'model-fake-1' }, 'actor');
    assert.equal(dto.hasKey, true);
    assert.equal(dto.model, 'model-fake-1');
    assert.ok(!JSON.stringify(dto).includes(FAKE_KEY));

    const saved = store.rows[0]!;
    assert.match(saved.encryptedKey, /^v1\./);
    assert.ok(!JSON.stringify(store.rows).includes(FAKE_KEY));
    assert.equal(decryptSecret(saved.encryptedKey, workspaceAiAad(WS, 'openai')), FAKE_KEY);
    assert.throws(() => decryptSecret(saved.encryptedKey, workspaceAiAad(WS + 1, 'openai')));
  });

  it('lista sempre os quatro provedores e isola por workspace', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'xai', { apiKey: FAKE_KEY }, null);
    const mine = await svc.listKeys(WS);
    assert.deepEqual(mine.map((d) => d.provider), [...WORKSPACE_AI_PROVIDERS]);
    assert.deepEqual(mine.filter((d) => d.hasKey).map((d) => d.provider), ['xai']);
    assert.ok(!JSON.stringify(mine).includes(FAKE_KEY));

    const other = await svc.listKeys(WS + 1);
    assert.ok(other.every((d) => !d.hasKey));
    await rejectsHttp(svc.testKey(WS + 1, 'xai'), 404);
    await rejectsHttp(svc.deleteKey(WS + 1, 'xai'), 404);
    await rejectsHttp(svc.chat(WS + 1, 'xai', [{ role: 'user', content: 'oi' }]), 404);
  });

  it('sem chave mestra: salvar e usar falham com erro traduzido, nada é gravado em texto puro', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY }, null);

    delete process.env[SECRETS_KEY_ENV];
    const saveErr = await rejectsHttp(svc.saveKey(WS, 'gemini', { apiKey: OTHER_FAKE_KEY }, null), 503);
    assert.match(saveErr.message, /SECRETS_ENCRYPTION_KEY/);
    assert.equal(store.rows.length, 1);

    useFetch();
    await rejectsHttp(svc.testKey(WS, 'openai'), 503);
    await rejectsHttp(svc.chat(WS, 'openai', [{ role: 'user', content: 'oi' }]), 503);
    assert.equal(fake!.calls.length, 0);

    process.env[SECRETS_KEY_ENV] = 'invalida';
    const invalid = await rejectsHttp(svc.saveKey(WS, 'gemini', { apiKey: OTHER_FAKE_KEY }, null), 503);
    assert.ok(!invalid.message.includes('invalida'));
  });

  it('chave mestra trocada sem a anterior: pede pra salvar de novo', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY }, null);
    process.env[SECRETS_KEY_ENV] = randomBytes(32).toString('hex');
    useFetch();
    await rejectsHttp(svc.testKey(WS, 'openai'), 409);
    assert.equal(fake!.calls.length, 0);
  });

  it('rotação: usa a chave anterior e regrava com a atual', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    const oldMaster = process.env[SECRETS_KEY_ENV]!;
    await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY }, null);
    const before = store.rows[0]!.encryptedKey;

    process.env[SECRETS_KEY_ENV] = randomBytes(32).toString('hex');
    process.env[SECRETS_PREVIOUS_KEY_ENV] = oldMaster;
    useFetch();
    assert.equal((await svc.testKey(WS, 'openai')).ok, true);
    assert.notEqual(store.rows[0]!.encryptedKey, before);

    delete process.env[SECRETS_PREVIOUS_KEY_ENV];
    assert.equal((await svc.testKey(WS, 'openai')).ok, true);
  });

  it('linha copiada pra outro workspace não decifra', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY }, null);
    store.rows.push({ ...store.rows[0]!, workspaceId: WS + 1 });
    useFetch();
    await rejectsHttp(svc.testKey(WS + 1, 'openai'), 409);
    assert.equal(fake!.calls.length, 0);
  });

  it('teste da chave: monta a requisição certa pros quatro provedores', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    const expected: Record<WorkspaceAiProvider, { url: string; header: string; value: string; count: number }> = {
      anthropic: {
        url: 'https://api.anthropic.com/v1/models?limit=1000',
        header: 'x-api-key',
        value: FAKE_KEY,
        count: 2,
      },
      openai: {
        url: 'https://api.openai.com/v1/models',
        header: 'authorization',
        value: `Bearer ${FAKE_KEY}`,
        count: 2,
      },
      gemini: {
        url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
        header: 'x-goog-api-key',
        value: FAKE_KEY,
        count: 1,
      },
      xai: { url: 'https://api.x.ai/v1/models', header: 'authorization', value: `Bearer ${FAKE_KEY}`, count: 2 },
    };
    for (const provider of WORKSPACE_AI_PROVIDERS) {
      await svc.saveKey(WS, provider, { apiKey: FAKE_KEY }, null);
      const f = useFetch();
      const result = await svc.testKey(WS, provider);
      f.restore();

      assert.equal(result.ok, true, provider);
      assert.equal(result.errorCode, null);
      assert.equal(result.modelCount, expected[provider].count, provider);
      assert.equal(result.key.lastTestOk, true);
      assert.ok(result.key.lastTestedAt);
      assert.ok(!JSON.stringify(result).includes(FAKE_KEY));

      assert.equal(f.calls.length, 1, provider);
      const call = f.calls[0]!;
      assert.equal(call.method, 'GET');
      assert.equal(call.url, expected[provider].url);
      assert.equal(call.headers[expected[provider].header], expected[provider].value);
      assert.equal(call.redirect, 'error');
      // A chave vai só no header, nunca na URL.
      assert.ok(!call.url.includes(FAKE_KEY));
      if (provider === 'anthropic') assert.equal(call.headers['anthropic-version'], '2023-06-01');
    }
  });

  it('lista de modelos: ordenada, Gemini sem prefixo e só modelos de texto', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    for (const provider of WORKSPACE_AI_PROVIDERS) await svc.saveKey(WS, provider, { apiKey: FAKE_KEY }, null);
    useFetch();
    assert.deepEqual((await svc.listProviderModels(WS, 'anthropic')).models, ['claude-fake-a', 'claude-fake-b']);
    assert.deepEqual((await svc.listProviderModels(WS, 'gemini')).models, ['gemini-fake-chat']);
    assert.deepEqual((await svc.listProviderModels(WS, 'openai')).models, ['model-fake-1', 'model-fake-2']);
    assert.deepEqual((await svc.listProviderModels(WS, 'xai')).models, ['model-fake-1', 'model-fake-2']);
  });

  it('chat: monta a requisição certa pros quatro provedores', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    const messages = [{ role: 'user' as const, content: 'ping' }];
    const expected: Record<WorkspaceAiProvider, { url: string; header: string; value: string; body: unknown; reply: string }> = {
      anthropic: {
        url: 'https://api.anthropic.com/v1/messages',
        header: 'x-api-key',
        value: FAKE_KEY,
        body: { model: 'claude-haiku-5-5', max_tokens: 64, messages },
        reply: 'olá do claude',
      },
      openai: {
        url: 'https://api.openai.com/v1/chat/completions',
        header: 'authorization',
        value: `Bearer ${FAKE_KEY}`,
        body: { model: 'gpt-6-luna', messages, max_completion_tokens: 64 },
        reply: 'olá',
      },
      gemini: {
        url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        header: 'authorization',
        value: `Bearer ${FAKE_KEY}`,
        body: { model: 'gemini-3.5-flash-lite', messages, max_tokens: 64 },
        reply: 'olá',
      },
      xai: {
        url: 'https://api.x.ai/v1/chat/completions',
        header: 'authorization',
        value: `Bearer ${FAKE_KEY}`,
        body: { model: 'grok-4.3', messages, max_completion_tokens: 64 },
        reply: 'olá',
      },
    };
    for (const provider of WORKSPACE_AI_PROVIDERS) {
      await svc.saveKey(WS, provider, { apiKey: FAKE_KEY }, null);
      const f = useFetch();
      const result = await svc.chat(WS, provider, messages, { maxTokens: 64 });
      f.restore();

      assert.equal(result.provider, provider);
      assert.equal(result.reply, expected[provider].reply);
      assert.ok(!JSON.stringify(result).includes(FAKE_KEY));
      assert.equal(f.calls.length, 1);
      const call = f.calls[0]!;
      assert.equal(call.method, 'POST');
      assert.equal(call.url, expected[provider].url);
      assert.equal(call.headers[expected[provider].header], expected[provider].value);
      assert.equal(call.headers['content-type'], 'application/json');
      assert.equal(call.redirect, 'error');
      assert.deepEqual(call.body, expected[provider].body);
      assert.ok(!JSON.stringify(call.body).includes(FAKE_KEY));
      if (provider === 'anthropic') assert.equal(call.headers['anthropic-version'], '2023-06-01');
    }
  });

  it('chat: usa o modelo salvo, aceita override e resolve o provedor padrão', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    const messages = [{ role: 'user' as const, content: 'ping' }];
    await rejectsHttp(svc.chat(WS, 'default', messages), 404);

    await svc.saveKey(WS, 'xai', { apiKey: FAKE_KEY, model: 'grok-fake-salvo' }, null);
    await svc.saveKey(WS, 'gemini', { apiKey: OTHER_FAKE_KEY, model: 'models/gemini-fake-chat' }, null);
    const f = useFetch();

    // Sem padrão marcado: primeiro ativo na ordem fixa (gemini vem antes de xai).
    assert.equal((await svc.chat(WS, 'default', messages)).provider, 'gemini');
    assert.equal((f.calls.at(-1)!.body as { model: string }).model, 'gemini-fake-chat');
    assert.equal(f.calls.at(-1)!.headers.authorization, `Bearer ${OTHER_FAKE_KEY}`);

    await svc.updateKey(WS, 'xai', { isDefault: true }, null);
    assert.equal((await svc.chat(WS, 'default', messages)).provider, 'xai');
    assert.equal((f.calls.at(-1)!.body as { model: string }).model, 'grok-fake-salvo');
    assert.equal((await svc.listKeys(WS)).find((d) => d.isDefault)?.provider, 'xai');

    await svc.chat(WS, 'xai', messages, { model: 'grok-fake-override' });
    assert.equal((f.calls.at(-1)!.body as { model: string }).model, 'grok-fake-override');

    // Padrão desativado: cai pro próximo ativo; chamada direta é recusada.
    await svc.updateKey(WS, 'xai', { active: false }, null);
    assert.equal((await svc.chat(WS, 'default', messages)).provider, 'gemini');
    const calls = f.calls.length;
    await rejectsHttp(svc.chat(WS, 'xai', messages), 409);
    assert.equal(f.calls.length, calls);
  });

  it('teste com falha: devolve só o motivo classificado, sem texto do provedor nem a chave', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY }, null);

    useFetch(() => ({
      status: 401,
      json: { error: { message: `Incorrect API key provided: ${FAKE_KEY}. Dica secreta do provedor.` } },
    }));
    const denied = await svc.testKey(WS, 'openai');
    assert.equal(denied.ok, false);
    assert.equal(denied.errorCode, 'invalid_key');
    assert.equal(denied.modelCount, 0);
    assert.equal(denied.key.lastTestOk, false);
    const json = JSON.stringify(denied);
    assert.ok(!json.includes(FAKE_KEY));
    assert.ok(!json.includes('sk-test'));
    assert.ok(!json.includes('Dica secreta'));
    assert.ok(denied.error && denied.error.includes('OpenAI'));
    fake!.restore();

    useFetch(() => ({ status: 429, json: { error: 'quota' } }));
    assert.equal((await svc.testKey(WS, 'openai')).errorCode, 'rate_limited');
    fake!.restore();

    useFetch(() => ({ status: 500, text: '<html>erro</html>' }));
    assert.equal((await svc.testKey(WS, 'openai')).errorCode, 'provider_unavailable');
    fake!.restore();

    useFetch(() => new TypeError(`fetch failed for key ${FAKE_KEY}`));
    const net = await svc.testKey(WS, 'openai');
    assert.equal(net.errorCode, 'network');
    assert.ok(!JSON.stringify(net).includes(FAKE_KEY));
    fake!.restore();

    useFetch(() => new DOMException('This operation was aborted', 'AbortError'));
    assert.equal((await svc.testKey(WS, 'openai')).errorCode, 'timeout');
  });

  it('lista de modelos com falha: erro 502 traduzido, sem a chave', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'gemini', { apiKey: FAKE_KEY }, null);
    useFetch(() => ({ status: 400, json: { error: { message: `API key not valid: ${FAKE_KEY}` } } }));
    const err = await rejectsHttp(svc.listProviderModels(WS, 'gemini'), 502);
    assert.ok(!`${err.message} ${JSON.stringify(err.details ?? null)} ${err.stack}`.includes(FAKE_KEY));
    assert.equal(err.cause, undefined);
  });

  it('chat com falha: erro saneado quando o provedor ecoa a chave (inteira ou mascarada)', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'anthropic', { apiKey: FAKE_KEY }, null);
    const echoes = [
      { status: 401, json: { error: { type: 'authentication_error', message: `invalid x-api-key: ${FAKE_KEY}` } } },
      { status: 401, json: { error: { message: 'Incorrect API key provided: sk-t**********0000.' } } },
      { status: 500, text: `upstream dump Authorization=${FAKE_KEY} trailer` },
    ];
    for (const echo of echoes) {
      useFetch(() => echo);
      const err = await rejectsHttp(svc.chat(WS, 'anthropic', [{ role: 'user', content: 'oi' }]), 502);
      fake!.restore();
      const text = `${err.message} ${JSON.stringify(err.details ?? null)} ${err.stack} ${String(err.cause)}`;
      assert.ok(!text.includes(FAKE_KEY), text);
      assert.ok(!text.includes('sk-t'), text);
      assert.ok(!text.includes('0000'), text);
      assert.ok(text.includes('[redacted]'));
      assert.ok(text.includes(`HTTP ${echo.status}`));
    }

    // Chave ecoada bem em cima do limite de tamanho: não sobra pela metade.
    for (const pad of [270, 285, 290, 295, 299]) {
      useFetch(() => ({ status: 400, text: `${'x'.repeat(pad)}${FAKE_KEY} resto` }));
      const err = await rejectsHttp(svc.chat(WS, 'anthropic', [{ role: 'user', content: 'oi' }]), 502);
      fake!.restore();
      assert.ok(!err.message.includes('sk-'), `pad ${pad}: ${err.message}`);
      assert.ok(!err.message.includes('FAKE'), `pad ${pad}`);
    }

    useFetch(() => new TypeError(`fetch failed (key=${FAKE_KEY})`));
    const netErr = await rejectsHttp(svc.chat(WS, 'anthropic', [{ role: 'user', content: 'oi' }]), 502);
    assert.ok(!netErr.message.includes(FAKE_KEY));
  });

  it('substituir a chave zera o último teste; remover apaga a linha', async () => {
    const store = createMemoryStore();
    const svc = createWorkspaceAiService(store);
    await svc.saveKey(WS, 'openai', { apiKey: FAKE_KEY }, 'a');
    useFetch();
    assert.equal((await svc.testKey(WS, 'openai')).key.lastTestOk, true);

    const replaced = await svc.saveKey(WS, 'openai', { apiKey: OTHER_FAKE_KEY }, 'b');
    assert.equal(replaced.lastTestOk, null);
    assert.equal(replaced.lastTestedAt, null);
    assert.equal(store.rows.length, 1);
    assert.equal(decryptSecret(store.rows[0]!.encryptedKey, workspaceAiAad(WS, 'openai')), OTHER_FAKE_KEY);

    await svc.deleteKey(WS, 'openai');
    assert.equal(store.rows.length, 0);
    await rejectsHttp(svc.deleteKey(WS, 'openai'), 404);
    await rejectsHttp(svc.updateKey(WS, 'openai', { active: false }, null), 404);
  });
});
