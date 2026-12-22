import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseWindowsAgentVersion, renderInstaller } from './agent-assets';

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const asset = (name: string) => readFileSync(join(ASSETS, name), 'utf8');

test('renderInstaller troca os dois placeholders', () => {
  const out = renderInstaller(
    "$t = '__SCENTER_TOKEN__'; $b = '__SCENTER_BASE__'",
    'sct_agent_AbC-1_2',
    'https://painel.example:8443',
  );
  assert.equal(out, "$t = 'sct_agent_AbC-1_2'; $b = 'https://painel.example:8443'");
});

test('renderInstaller sem token deixa vazio (fluxo de device-code)', () => {
  assert.equal(renderInstaller('[__SCENTER_TOKEN__]', '', 'https://a.example'), '[]');
});

test('renderInstaller recusa token fora do formato', () => {
  for (const bad of ["sct_agent_x'; calc; '", 'outro_token', 'sct_agent_', 'sct_agent_a b', 'sct_agent_$(x)']) {
    assert.throws(() => renderInstaller('__SCENTER_TOKEN__', bad, 'https://a.example'), bad);
  }
});

test('renderInstaller recusa base que não seja esquema://host[:porta]', () => {
  for (const bad of [
    "https://a.example'; calc; '",
    'https://a.example/caminho',
    'https://a.example?x=1',
    'ftp://a.example',
    'https://a.example:123456',
    'https://a b.example',
    'https://$(x).example',
  ]) {
    assert.throws(() => renderInstaller('__SCENTER_BASE__', 'sct_agent_ok', bad), bad);
  }
});

test('os instaladores reais têm os placeholders e saem sem nenhum sobrando', () => {
  for (const name of ['install.sh', 'install.ps1']) {
    const tpl = asset(name);
    assert.ok(tpl.includes('__SCENTER_TOKEN__'), name);
    assert.ok(tpl.includes('__SCENTER_BASE__'), name);
    const out = renderInstaller(tpl, 'sct_agent_teste', 'https://painel.example');
    assert.ok(!out.includes('__SCENTER_TOKEN__'), name);
    assert.ok(!out.includes('__SCENTER_BASE__'), name);
  }
});

test('parseWindowsAgentVersion lê a versão do agent.ps1 real', () => {
  assert.match(parseWindowsAgentVersion(asset('agent.ps1')) ?? '', /^\d+\.\d+\.\d+$/);
  assert.equal(parseWindowsAgentVersion('$AgentVersion = "1.2.3"\n'), '1.2.3');
  assert.equal(parseWindowsAgentVersion('  $AgentVersion = "1.2.3"'), null);
  assert.equal(parseWindowsAgentVersion('$AgentVersion = "1.2.3; calc"'), null);
  assert.equal(parseWindowsAgentVersion('# nada'), null);
});

test('scripts do agente Windows não usam Invoke-Expression', () => {
  for (const name of ['agent.ps1', 'install.ps1', 'uninstall.ps1']) {
    const code = asset(name)
      .split(/\r?\n/)
      // Comentários e a dica impressa de como desinstalar não são código.
      .filter((l) => !l.trim().startsWith('#') && !l.trim().startsWith('Write-Host '))
      .join('\n');
    assert.ok(!/\b(Invoke-Expression|iex)\b/i.test(code), name);
  }
});
