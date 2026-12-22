import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerFilesystem } from '@repo/types';
import { mainFilesystem } from './alertRules';

const fs = (mount: string, totalKB: number): ServerFilesystem =>
  ({ mount, device: mount, fstype: 'x', totalKB, usedKB: 0, availKB: totalKB }) as unknown as ServerFilesystem;

test('mainFilesystem: Linux usa a raiz', () => {
  const list = [fs('/data', 900), fs('/', 100)];
  assert.equal(mainFilesystem(list)?.mount, '/');
  assert.equal(mainFilesystem(list, 'linux')?.mount, '/');
});

test('mainFilesystem: Windows usa C: mesmo com volume de dados maior', () => {
  const list = [fs('D:', 900), fs('C:', 100)];
  assert.equal(mainFilesystem(list, 'windows')?.mount, 'C:');
});

test('mainFilesystem: sem volume do sistema cai no maior', () => {
  assert.equal(mainFilesystem([fs('D:', 900), fs('E:', 100)], 'windows')?.mount, 'D:');
  assert.equal(mainFilesystem([], 'windows'), null);
});
