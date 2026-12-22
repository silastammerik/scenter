import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { evaluateAgentOffline, type RuleContext } from './alertRules';
import { violationColumns } from './alerts';
import { loadNamespace, listLocales } from './i18n';
import { packTexts, readText, ref, renderText, unpackTexts } from './storedText';

const now = new Date('2026-01-10T12:00:00Z');
const offline = (min: number, osFamily: 'linux' | 'windows' = 'linux') =>
  evaluateAgentOffline({
    snapshot: null,
    agentLastSeen: new Date(now.getTime() - min * 60_000),
    agentInstalled: true,
    securityReport: null,
    packageUpdates: null,
    now,
    osFamily,
  } satisfies RuleContext)!;

test('alerta grava pt-BR e é lido no idioma de quem abre', () => {
  const cols = violationColumns(offline(30));
  assert.match(cols.message, /parou de mandar heartbeat há 30 min\./);
  const msg = unpackTexts(cols.textJson).message;
  assert.match(renderText('en', msg), /stopped sending heartbeats 30 min ago\./);
  assert.match(renderText('es', msg), /dejó de enviar heartbeats hace 30 min\./);
});

test('singular e plural na variável aninhada', () => {
  assert.equal(renderText('en', offline(60 * 24).found), '1 day ago');
  assert.equal(renderText('pt-BR', offline(60 * 72).found), 'há 3 dias');
});

test('"Resolvido" traduz também o título do alerta', () => {
  const t = ref('activity.alert_resolved', { title: ref('alert.disk_high.title') });
  assert.equal(renderText('en', t), 'Resolved: High disk usage');
  assert.equal(renderText('en', ref('activity.alert_resolved', { title: 'Texto antigo' })), 'Resolved: Texto antigo');
});

test('linha antiga, JSON inválido ou campo literal mostram o texto gravado', () => {
  assert.equal(readText(null, 'title', 'Disco cheio'), 'Disco cheio');
  assert.equal(readText('{quebrado', 'title', 'Disco cheio'), 'Disco cheio');
  assert.equal(readText('{"title":{"x":1}}', 'title', 'Disco cheio'), 'Disco cheio');
  assert.equal(packTexts({ found: '91% (/)', detail: null }), null);
});

test('toda chave usada no código existe em todos os idiomas', () => {
  const files = ['lib/alertRules.ts', 'routes/agent.ts', 'jobs/cveAutoApplyEngine.ts'];
  const keys = new Set<string>();
  for (const f of files) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/'((?:alert|activity|ago)\.[a-z_]+(?:\.[a-z_]+)?)'/g)) keys.add(m[1]);
  }
  assert.ok(keys.size > 40, `poucas chaves encontradas: ${keys.size}`);
  const get = (b: unknown, k: string) =>
    k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], b);
  for (const locale of listLocales()) {
    const bundle = loadNamespace(locale, 'backend-events');
    for (const k of keys) {
      assert.ok(get(bundle, k) ?? get(bundle, `${k}_other`), `${locale}: falta ${k}`);
    }
  }
});
