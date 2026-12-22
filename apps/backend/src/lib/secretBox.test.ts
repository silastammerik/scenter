import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  SECRETS_KEY_ENV,
  SECRETS_PREVIOUS_KEY_ENV,
  SecretBoxError,
  decryptSecret,
  encryptSecret,
  openSecret,
  parseMasterKey,
  secretBoxStatus,
} from '@/lib/secretBox';

// Segredo obviamente falso — nunca use chave real em teste.
const FAKE_SECRET = 'sk-test-FAKE-not-a-real-key-000000';
const AAD = 'ws:7:ai:openai';

const newKeyHex = () => randomBytes(32).toString('hex');

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof SecretBoxError, 'esperava SecretBoxError');
    return err.code;
  }
  assert.fail('esperava erro');
}

describe('secretBox', () => {
  const saved = { cur: process.env[SECRETS_KEY_ENV], prev: process.env[SECRETS_PREVIOUS_KEY_ENV] };

  beforeEach(() => {
    process.env[SECRETS_KEY_ENV] = newKeyHex();
    delete process.env[SECRETS_PREVIOUS_KEY_ENV];
  });

  afterEach(() => {
    for (const [name, value] of [
      [SECRETS_KEY_ENV, saved.cur],
      [SECRETS_PREVIOUS_KEY_ENV, saved.prev],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('cifra e decifra (ida e volta)', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    assert.equal(decryptSecret(token, AAD), FAKE_SECRET);
    assert.deepEqual(openSecret(token, AAD), { plaintext: FAKE_SECRET, usedPreviousKey: false });
  });

  it('preserva unicode e string vazia', () => {
    for (const value of ['', 'chave-ç-ã-🔑-fake']) {
      assert.equal(decryptSecret(encryptSecret(value, AAD), AAD), value);
    }
  });

  it('usa o formato versionado v1.<iv>.<tag>.<ciphertext> em base64url', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    const parts = token.split('.');
    assert.equal(parts.length, 4);
    assert.equal(parts[0], 'v1');
    assert.equal(Buffer.from(parts[1]!, 'base64url').length, 12);
    assert.equal(Buffer.from(parts[2]!, 'base64url').length, 16);
    assert.match(token, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it('nunca deixa o texto puro no valor cifrado', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    assert.ok(!token.includes(FAKE_SECRET));
    assert.ok(!token.includes(Buffer.from(FAKE_SECRET).toString('base64url')));
  });

  it('gera IV novo a cada registro', () => {
    const a = encryptSecret(FAKE_SECRET, AAD);
    const b = encryptSecret(FAKE_SECRET, AAD);
    assert.notEqual(a, b);
    assert.notEqual(a.split('.')[1], b.split('.')[1]);
  });

  it('detecta adulteração do texto cifrado, da tag e do IV', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    const [v, iv, tag, ct] = token.split('.') as [string, string, string, string];
    const flip = (part: string): string => {
      const buf = Buffer.from(part, 'base64url');
      buf[0] = buf[0]! ^ 0x01;
      return buf.toString('base64url');
    };
    assert.equal(codeOf(() => decryptSecret([v, iv, tag, flip(ct)].join('.'), AAD)), 'decrypt_failed');
    assert.equal(codeOf(() => decryptSecret([v, iv, flip(tag), ct].join('.'), AAD)), 'decrypt_failed');
    assert.equal(codeOf(() => decryptSecret([v, flip(iv), tag, ct].join('.'), AAD)), 'decrypt_failed');
  });

  it('rejeita dono errado (AAD): outro workspace ou outro provedor', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    assert.equal(codeOf(() => decryptSecret(token, 'ws:8:ai:openai')), 'decrypt_failed');
    assert.equal(codeOf(() => decryptSecret(token, 'ws:7:ai:anthropic')), 'decrypt_failed');
    assert.equal(codeOf(() => decryptSecret(token, '')), 'decrypt_failed');
  });

  it('rejeita chave mestra diferente', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    process.env[SECRETS_KEY_ENV] = newKeyHex();
    assert.equal(codeOf(() => decryptSecret(token, AAD)), 'decrypt_failed');
  });

  it('rotação: decifra com a chave anterior e avisa pra regravar', () => {
    const oldKey = process.env[SECRETS_KEY_ENV]!;
    const token = encryptSecret(FAKE_SECRET, AAD);

    process.env[SECRETS_KEY_ENV] = newKeyHex();
    process.env[SECRETS_PREVIOUS_KEY_ENV] = oldKey;
    assert.deepEqual(openSecret(token, AAD), { plaintext: FAKE_SECRET, usedPreviousKey: true });

    // Regravado com a chave nova, não depende mais da anterior.
    const rewrapped = encryptSecret(FAKE_SECRET, AAD);
    delete process.env[SECRETS_PREVIOUS_KEY_ENV];
    assert.deepEqual(openSecret(rewrapped, AAD), { plaintext: FAKE_SECRET, usedPreviousKey: false });
    assert.equal(codeOf(() => decryptSecret(token, AAD)), 'decrypt_failed');
  });

  it('rotação: chave anterior inválida é ignorada, e o AAD continua valendo', () => {
    const oldKey = process.env[SECRETS_KEY_ENV]!;
    const token = encryptSecret(FAKE_SECRET, AAD);
    process.env[SECRETS_KEY_ENV] = newKeyHex();
    process.env[SECRETS_PREVIOUS_KEY_ENV] = 'curta-demais';
    assert.equal(codeOf(() => decryptSecret(token, AAD)), 'decrypt_failed');
    process.env[SECRETS_PREVIOUS_KEY_ENV] = oldKey;
    assert.equal(codeOf(() => decryptSecret(token, 'ws:8:ai:openai')), 'decrypt_failed');
  });

  it('sem chave mestra: falha ao cifrar e ao decifrar, sem fallback pra texto puro', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    for (const empty of [undefined, '', '   ']) {
      if (empty === undefined) delete process.env[SECRETS_KEY_ENV];
      else process.env[SECRETS_KEY_ENV] = empty;
      assert.equal(codeOf(() => encryptSecret(FAKE_SECRET, AAD)), 'key_missing');
      assert.equal(codeOf(() => decryptSecret(token, AAD)), 'key_missing');
      assert.equal(secretBoxStatus(), 'key_missing');
    }
  });

  it('a chave anterior sozinha não substitui a chave mestra', () => {
    const oldKey = process.env[SECRETS_KEY_ENV]!;
    const token = encryptSecret(FAKE_SECRET, AAD);
    delete process.env[SECRETS_KEY_ENV];
    process.env[SECRETS_PREVIOUS_KEY_ENV] = oldKey;
    assert.equal(codeOf(() => decryptSecret(token, AAD)), 'key_missing');
  });

  it('chave mestra inválida (tamanho ou formato errado)', () => {
    const bad = [
      'abc',
      randomBytes(16).toString('hex'),
      randomBytes(31).toString('base64'),
      randomBytes(33).toString('base64'),
      `${randomBytes(32).toString('hex')}zz`,
      'não é base64 nem hex!',
    ];
    for (const value of bad) {
      process.env[SECRETS_KEY_ENV] = value;
      assert.equal(codeOf(() => encryptSecret(FAKE_SECRET, AAD)), 'key_invalid', value);
      assert.equal(secretBoxStatus(), 'key_invalid');
    }
  });

  it('aceita chave mestra em hex, base64 e base64url', () => {
    const raw = randomBytes(32);
    for (const encoded of [raw.toString('hex'), raw.toString('base64'), raw.toString('base64url')]) {
      assert.ok(parseMasterKey(encoded).equals(raw));
      process.env[SECRETS_KEY_ENV] = encoded;
      assert.equal(secretBoxStatus(), null);
    }
    // Cifrado com uma codificação, decifrado com outra da MESMA chave.
    process.env[SECRETS_KEY_ENV] = raw.toString('hex');
    const token = encryptSecret(FAKE_SECRET, AAD);
    process.env[SECRETS_KEY_ENV] = raw.toString('base64');
    assert.equal(decryptSecret(token, AAD), FAKE_SECRET);
  });

  it('versão ou formato desconhecido é rejeitado', () => {
    const token = encryptSecret(FAKE_SECRET, AAD);
    const [, iv, tag, ct] = token.split('.') as [string, string, string, string];
    const bad = [
      ['v2', iv, tag, ct].join('.'),
      ['v0', iv, tag, ct].join('.'),
      [iv, tag, ct].join('.'),
      `${token}.extra`,
      ['v1', 'AAAA', tag, ct].join('.'),
      ['v1', iv, 'AAAA', ct].join('.'),
      ['v1', iv, tag, 'tem+barra/'].join('.'),
      '',
      FAKE_SECRET, // texto puro guardado por engano nunca é aceito
    ];
    for (const value of bad) {
      assert.equal(codeOf(() => decryptSecret(value, AAD)), 'bad_format', value);
    }
  });

  it('erros não carregam o segredo nem a chave mestra', () => {
    const master = process.env[SECRETS_KEY_ENV]!;
    const token = encryptSecret(FAKE_SECRET, AAD);
    try {
      decryptSecret(token, 'ws:999:ai:openai');
      assert.fail('esperava erro');
    } catch (err) {
      const text = `${(err as Error).message} ${(err as Error).stack} ${JSON.stringify(err)}`;
      assert.ok(!text.includes(FAKE_SECRET));
      assert.ok(!text.includes(master));
      assert.ok(!text.includes(token));
    }
  });
});
