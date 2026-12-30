import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyPublicUrls, applySiteMode, renderLandingHtml } from './landingHtml';
import { getSiteMode, type SiteMode } from './siteMode';

function modeFor(env: Record<string, string>): SiteMode {
  const keys = ['SIGNUP_ENABLED', 'SHOWCASE_SITE'];
  const old = keys.map((k) => process.env[k]);
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env);
  try {
    return getSiteMode();
  } finally {
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
  }
}

const template = readFileSync(new URL('../../../frontend/index.html', import.meta.url), 'utf8');
const render = (site: SiteMode): string =>
  applyPublicUrls(
    renderLandingHtml({ template, locale: 'pt-BR', get: (k) => k, overrides: {}, site }),
    'https://monitor.example.com',
  );

test('cadastro aberto por padrão; as variáveis fecham', () => {
  assert.deepEqual(modeFor({}), { signupEnabled: true, showcase: false });
  assert.deepEqual(modeFor({ SIGNUP_ENABLED: 'true' }), { signupEnabled: true, showcase: false });
  assert.deepEqual(modeFor({ SIGNUP_ENABLED: 'False' }), { signupEnabled: false, showcase: false });
  assert.deepEqual(modeFor({ SHOWCASE_SITE: 'true', SIGNUP_ENABLED: 'true' }), {
    signupEnabled: false,
    showcase: true,
  });
});

test('landing padrão tem cadastro, login e o comando do agent', () => {
  const html = render({ signupEnabled: true, showcase: false });
  assert.match(html, /\/signup"/);
  assert.match(html, /\/login"/);
  assert.match(html, /https:\/\/monitor\.example\.com\/agent\/install\.sh/);
});

test('cadastro fechado tira só o criar conta', () => {
  const html = render({ signupEnabled: false, showcase: false });
  assert.doesNotMatch(html, /\/signup"/);
  assert.match(html, /\/login"/);
  assert.match(html, /agent\/install\.sh/);
});

test('modo apresentação não oferece conta nem o comando do agent', () => {
  const site = { signupEnabled: false, showcase: true };
  // O template cru é o que sai quando a renderização falha.
  for (const html of [render(site), applySiteMode(template, site)]) {
    assert.doesNotMatch(html, /\/signup"|\/login"|agent\/install\.sh/);
    assert.match(html, /git clone https:\/\/github\.com\/silastammerik\/scenter\.git/);
  }
});
