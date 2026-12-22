import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import type { WorkspaceAiKeysResponse, WorkspaceAiKeyTestResult } from '@repo/types';
import { localeMiddleware } from '@/lib/i18n';
import { createRateLimiter } from '@/lib/rateLimit';
import { SECRETS_KEY_ENV, SECRETS_PREVIOUS_KEY_ENV } from '@/lib/secretBox';
import { createWorkspaceAiService } from '@/lib/workspaceAi';
import { createMemoryStore, installFakeFetch, okResponder } from '@/lib/workspaceAiTestKit';
import { errorHandler } from '@/middlewares/errorHandler';
import { createWorkspaceAiRouter } from '@/routes/workspaceAi';

// Chave obviamente falsa — nunca use chave real em teste.
const FAKE_KEY = 'sk-test-FAKE-not-a-real-key-000000';

/** Usuários do teste: id → workspace + papel no banco. */
const USERS: Record<number, { wid: number; role: string }> = {
  1: { wid: 10, role: 'owner' },
  2: { wid: 10, role: 'user' },
  3: { wid: 20, role: 'owner' },
  4: { wid: 10, role: 'admin' },
};

describe('rotas /api/workspace/ai-keys', () => {
  const savedEnv = { cur: process.env[SECRETS_KEY_ENV], prev: process.env[SECRETS_PREVIOUS_KEY_ENV] };
  let store = createMemoryStore();
  let server: Server;
  let base = '';
  let fake: ReturnType<typeof installFakeFetch>;
  let logged: string[] = [];
  const realConsole = { log: console.log, warn: console.warn, error: console.error };

  function buildApp() {
    const app = express();
    app.use(express.json());
    app.use(localeMiddleware);
    // Substitui o requireAuth: o usuário vem de um header de teste.
    app.use((req, _res, next) => {
      const uid = Number(req.headers['x-test-user']);
      const user = USERS[uid];
      if (user) req.user = { uid, email: `user${uid}`, role: 'user', wid: user.wid };
      next();
    });
    app.use(
      '/api/workspace/ai-keys',
      createWorkspaceAiRouter({
        service: createWorkspaceAiService(store),
        getUserRole: async (uid, wid) => (USERS[uid]?.wid === wid ? USERS[uid]!.role : null),
        limiter: createRateLimiter({ windowMs: 60_000, max: 3 }),
      }),
    );
    app.use(errorHandler);
    return app;
  }

  async function call(
    method: string,
    path: string,
    uid: number | null,
    body?: unknown,
    lang = 'en',
  ): Promise<{ status: number; text: string; json: any; headers: Headers }> {
    const res = await fetch(`${base}/api/workspace/ai-keys${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': lang,
        ...(uid === null ? {} : { 'x-test-user': String(uid) }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // 204 etc.
    }
    return { status: res.status, text, json, headers: res.headers };
  }

  before(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      console[level] = (...args: unknown[]) => {
        logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(' '));
      };
    }
  });

  after(() => {
    Object.assign(console, realConsole);
  });

  beforeEach(async () => {
    process.env[SECRETS_KEY_ENV] = randomBytes(32).toString('hex');
    delete process.env[SECRETS_PREVIOUS_KEY_ENV];
    store = createMemoryStore();
    logged = [];
    fake = installFakeFetch(okResponder);
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    fake.restore();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [name, value] of [
      [SECRETS_KEY_ENV, savedEnv.cur],
      [SECRETS_PREVIOUS_KEY_ENV, savedEnv.prev],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('sem login: 401', async () => {
    assert.equal((await call('GET', '/', null)).status, 401);
    assert.equal((await call('PUT', '/openai', null, { apiKey: FAKE_KEY })).status, 401);
  });

  it('fluxo completo: a chave nunca aparece em resposta nem em log', async () => {
    const responses: string[] = [];
    const record = <T extends { text: string }>(r: T): T => (responses.push(r.text), r);

    const empty = record(await call('GET', '/', 1));
    assert.equal(empty.status, 200);
    const emptyBody = empty.json as WorkspaceAiKeysResponse;
    assert.equal(emptyBody.canManage, true);
    assert.equal(emptyBody.encryptionReady, true);
    assert.deepEqual(emptyBody.providers.map((p) => [p.provider, p.hasKey]), [
      ['anthropic', false],
      ['openai', false],
      ['gemini', false],
      ['xai', false],
    ]);

    const saved = record(await call('PUT', '/openai', 1, { apiKey: `  ${FAKE_KEY}  `, model: 'model-fake-1' }));
    assert.equal(saved.status, 200);
    assert.equal(saved.json.hasKey, true);
    assert.equal(saved.json.model, 'model-fake-1');
    assert.equal(saved.json.isDefault, true);
    assert.equal(store.rows[0]!.createdBy, 'user1');

    const tested = record(await call('POST', '/openai/test', 1));
    assert.equal(tested.status, 200);
    const testBody = tested.json as WorkspaceAiKeyTestResult;
    assert.equal(testBody.ok, true);
    assert.equal(testBody.modelCount, 2);
    assert.equal(testBody.key.lastTestOk, true);
    // O espaço em volta foi removido antes de cifrar.
    assert.equal(fake.calls.at(-1)!.headers.authorization, `Bearer ${FAKE_KEY}`);

    const models = record(await call('GET', '/openai/models', 1));
    assert.deepEqual(models.json.models, ['model-fake-1', 'model-fake-2']);

    const patched = record(await call('PATCH', '/openai', 1, { model: null, active: false }));
    assert.equal(patched.status, 200);
    assert.equal(patched.json.model, null);
    assert.equal(patched.json.active, false);
    assert.equal(patched.json.isDefault, false);

    const listed = record(await call('GET', '/', 1));
    assert.equal((listed.json as WorkspaceAiKeysResponse).providers.find((p) => p.provider === 'openai')!.hasKey, true);

    const removed = record(await call('DELETE', '/openai', 1));
    assert.equal(removed.status, 204);
    assert.equal(store.rows.length, 0);
    assert.equal(record(await call('DELETE', '/openai', 1)).status, 404);

    const everything = [...responses, ...logged].join('\n');
    assert.ok(!everything.includes(FAKE_KEY));
    assert.ok(!everything.includes('sk-test'));
    assert.ok(!/encryptedKey|v1\.[A-Za-z0-9_-]{16}\./.test(everything));
  });

  it('usuário somente leitura vê o estado mas não altera, testa nem lista modelos', async () => {
    await call('PUT', '/openai', 1, { apiKey: FAKE_KEY });
    const list = await call('GET', '/', 2);
    assert.equal(list.status, 200);
    assert.equal(list.json.canManage, false);
    assert.equal(list.json.providers[1].hasKey, true);

    const callsBefore = fake.calls.length;
    for (const [method, path, body] of [
      ['PUT', '/openai', { apiKey: FAKE_KEY }],
      ['PATCH', '/openai', { active: false }],
      ['DELETE', '/openai', undefined],
      ['POST', '/openai/test', undefined],
      ['GET', '/openai/models', undefined],
    ] as const) {
      const r = await call(method, path, 2, body);
      assert.equal(r.status, 403, `${method} ${path}`);
    }
    assert.equal(fake.calls.length, callsBefore);
    assert.equal(store.rows.length, 1);
    // Papel 'admin' no banco também gerencia.
    assert.equal((await call('PATCH', '/openai', 4, { active: false })).status, 200);
  });

  it('isolamento entre workspaces', async () => {
    await call('PUT', '/openai', 1, { apiKey: FAKE_KEY });
    const other = await call('GET', '/', 3);
    assert.ok((other.json as WorkspaceAiKeysResponse).providers.every((p) => !p.hasKey));
    assert.equal((await call('POST', '/openai/test', 3)).status, 404);
    assert.equal((await call('GET', '/openai/models', 3)).status, 404);
    assert.equal((await call('PATCH', '/openai', 3, { active: false })).status, 404);
    assert.equal((await call('DELETE', '/openai', 3)).status, 404);
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0]!.active, true);
  });

  it('validação: provedor fora da lista, URL própria e payload ruim são recusados sem ecoar a chave', async () => {
    for (const provider of ['ollama', 'vllm', 'outro']) {
      assert.equal((await call('PUT', `/${provider}`, 1, { apiKey: FAKE_KEY })).status, 400, provider);
    }
    const bad: unknown[] = [
      { apiKey: FAKE_KEY, baseUrl: 'http://169.254.169.254/' },
      { apiKey: FAKE_KEY, model: 'http://interno/x?y' },
      { apiKey: `${FAKE_KEY}\r\nX-Injetado: 1` },
      { apiKey: 'curta' },
      { apiKey: 12345678 },
      {},
    ];
    for (const body of bad) {
      const r = await call('PUT', '/openai', 1, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.ok(!r.text.includes(FAKE_KEY), r.text);
      assert.ok(!r.text.includes('169.254'), r.text);
    }
    assert.equal((await call('PATCH', '/openai', 1, {})).status, 400);
    assert.equal((await call('PATCH', '/openai', 1, { apiKey: FAKE_KEY })).status, 400);
    assert.equal(store.rows.length, 0);
    assert.equal(fake.calls.length, 0);
  });

  it('mensagens traduzidas (pt-BR, en, es)', async () => {
    const msg = async (lang: string) => (await call('PUT', '/openai', 1, { apiKey: 'curta' }, lang)).json.details[0].message;
    assert.match(await msg('pt-BR'), /chave inválida/);
    assert.match(await msg('en'), /invalid key/);
    assert.match(await msg('es'), /clave inválida/);
    assert.match((await call('DELETE', '/xai', 1, undefined, 'es')).json.error, /Grok \(xAI\)/);
  });

  it('sem chave mestra: GET avisa, salvar falha com erro claro e nada é gravado', async () => {
    delete process.env[SECRETS_KEY_ENV];
    assert.equal((await call('GET', '/', 1)).json.encryptionReady, false);
    const r = await call('PUT', '/openai', 1, { apiKey: FAKE_KEY }, 'pt-BR');
    assert.equal(r.status, 503);
    assert.match(r.json.error, /SECRETS_ENCRYPTION_KEY/);
    assert.ok(!r.text.includes(FAKE_KEY));
    assert.equal(store.rows.length, 0);
  });

  it('teste com chave recusada: 200 com motivo classificado, sem o texto do provedor', async () => {
    await call('PUT', '/xai', 1, { apiKey: FAKE_KEY });
    fake.restore();
    fake = installFakeFetch(() => ({
      status: 401,
      json: { error: `Incorrect API key provided: ${FAKE_KEY}. Texto interno do provedor.` },
    }));
    const r = await call('POST', '/xai/test', 1);
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.errorCode, 'invalid_key');
    assert.equal(r.json.key.lastTestOk, false);
    assert.ok(!r.text.includes(FAKE_KEY));
    assert.ok(!r.text.includes('Texto interno'));
    assert.ok(!logged.join('\n').includes(FAKE_KEY));

    const models = await call('GET', '/xai/models', 1);
    assert.equal(models.status, 502);
    assert.ok(!models.text.includes(FAKE_KEY));
  });

  it('limite de taxa no teste e na lista de modelos, por workspace', async () => {
    await call('PUT', '/openai', 1, { apiKey: FAKE_KEY });
    await call('PUT', '/openai', 3, { apiKey: FAKE_KEY });
    assert.equal((await call('POST', '/openai/test', 1)).status, 200);
    assert.equal((await call('GET', '/openai/models', 1)).status, 200);
    assert.equal((await call('POST', '/openai/test', 1)).status, 200);
    const callsBefore = fake.calls.length;
    const blocked = await call('POST', '/openai/test', 1);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    assert.equal((await call('GET', '/openai/models', 1)).status, 429);
    assert.equal(fake.calls.length, callsBefore);
    // Outro workspace tem a própria cota.
    assert.equal((await call('POST', '/openai/test', 3)).status, 200);
  });
});
