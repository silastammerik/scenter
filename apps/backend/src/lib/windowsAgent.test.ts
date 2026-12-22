import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WINDOWS_UPDATE_ID_RE,
  deriveOsFamily,
  isToolSupportedOn,
  splitWindowsInfo,
  windowsInfoSchema,
  windowsInstallCommand,
} from './windowsAgent';

test('deriveOsFamily: agente Linux antigo (sem o campo) continua Linux', () => {
  assert.equal(deriveOsFamily({}), 'linux');
  assert.equal(deriveOsFamily({ osFamily: 'linux' }), 'linux');
  assert.equal(deriveOsFamily({ osFamily: 'windows' }), 'windows');
  assert.equal(deriveOsFamily({ windows: { build: '10.0.20348.1' } }), 'windows');
  // Campo explícito vence o bloco.
  assert.equal(deriveOsFamily({ osFamily: 'linux', windows: {} }), 'linux');
});

test('splitWindowsInfo separa a ficha do inventário', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  assert.deepEqual(splitWindowsInfo(null, now), { info: null, inventory: null });

  const light = splitWindowsInfo({ build: '10.0.20348.2849', isServer: true }, now);
  assert.deepEqual(light.info, { build: '10.0.20348.2849', isServer: true });
  assert.equal(light.inventory, null);

  const full = splitWindowsInfo(
    { build: '10.0.20348.2849', hotfixes: [{ id: 'KB5031364' }], software: [] },
    now,
  );
  assert.deepEqual(full.info, { build: '10.0.20348.2849' });
  assert.deepEqual(full.inventory, {
    collectedAt: '2026-12-01T10:00:00.000Z',
    hotfixes: [{ id: 'KB5031364' }],
    software: [],
  });
});

test('windowsInfoSchema limita o tamanho das listas e dos campos', () => {
  assert.ok(windowsInfoSchema.safeParse({ build: '10.0.20348.2849' }).success);
  assert.ok(!windowsInfoSchema.safeParse({ build: 'x'.repeat(41) }).success);
  const tooMany = Array.from({ length: 2001 }, (_, i) => ({ id: `KB${5000000 + i}` }));
  assert.ok(!windowsInfoSchema.safeParse({ hotfixes: tooMany }).success);
});

test('isToolSupportedOn recusa no Windows só o que é de Linux', () => {
  for (const tool of ['ping', 'run_shell', 'package_apply_one', 'security_refresh']) {
    assert.ok(isToolSupportedOn('windows', tool), tool);
  }
  for (const tool of ['plesk_login', 'sec_change_ssh_port', 'sec_install_fail2ban', 'cpanel_upgrade']) {
    assert.ok(!isToolSupportedOn('windows', tool), tool);
    assert.ok(isToolSupportedOn('linux', tool), tool);
    assert.ok(isToolSupportedOn(null, tool), tool);
  }
});

test('WINDOWS_UPDATE_ID_RE aceita KB e UpdateID, nada além', () => {
  assert.ok(WINDOWS_UPDATE_ID_RE.test('KB5031364'));
  assert.ok(WINDOWS_UPDATE_ID_RE.test('0f3e7a52-1b2c-4d5e-8f90-a1b2c3d4e5f6'));
  assert.ok(!WINDOWS_UPDATE_ID_RE.test('KB5031364; calc'));
  assert.ok(!WINDOWS_UPDATE_ID_RE.test('windows'));
  assert.ok(!WINDOWS_UPDATE_ID_RE.test('KB5031364\n'));
});

test('windowsInstallCommand força TLS 1.2 e usa o instalador .ps1', () => {
  const noToken = windowsInstallCommand('https://painel.example');
  assert.match(noToken, /^\[Net\.ServicePointManager\]::SecurityProtocol = /);
  assert.ok(noToken.endsWith('irm "https://painel.example/agent/install.ps1" | iex'));
  assert.ok(windowsInstallCommand('https://painel.example', 'sct_agent_abc').includes('?token=sct_agent_abc"'));
});
