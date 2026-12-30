import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ??= 'test-secret';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
const { unsubUrl } = await import('./deployInvite');

/** Os links do convite têm que apontar pra própria instalação. */
function withEnv(env: Record<string, string>, fn: () => void): void {
  const keys = ['PUBLIC_APP_URL', 'PUBLIC_API_URL', 'CORS_ORIGIN'];
  const old = keys.map((k) => process.env[k]);
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env);
  try {
    fn();
  } finally {
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
  }
}

test('convite usa a URL da API quando configurada', () => {
  withEnv({ PUBLIC_APP_URL: 'https://app.example.com', PUBLIC_API_URL: 'https://api.example.com' }, () =>
    assert.ok(unsubUrl(1).startsWith('https://api.example.com/')),
  );
});

test('convite sem URL da API usa o painel, nunca um domínio fixo', () => {
  withEnv({ CORS_ORIGIN: 'https://monitor.example.com' }, () =>
    assert.ok(unsubUrl(1).startsWith('https://monitor.example.com/')),
  );
  withEnv({}, () => assert.ok(!unsubUrl(1).includes('scenter.cloud')));
});
