import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inventorySchema, MAX_INVENTORY_PACKAGES, rowsToPackages } from '@/lib/vuln/inventory';

const hash = 'a'.repeat(64);

describe('inventário enviado pelo agent', () => {
  it('aceita o corpo que o agent.sh monta', () => {
    const parsed = inventorySchema.safeParse({
      hash,
      manager: 'dpkg',
      osId: 'ubuntu',
      osVersionId: '24.04',
      osPrettyName: 'Ubuntu 24.04.1 LTS',
      packages: [
        ['bsdutils', '1:2.39.3-9ubuntu6.1', 'amd64', 'util-linux', '2.39.3-9ubuntu6.1'],
        ['bash', '5.2.21-2ubuntu4', 'amd64', '', ''],
        ['zlib', '1.3.1-r0'],
      ],
    });
    assert.equal(parsed.success, true);
  });

  it('recusa gerenciador desconhecido, hash inválido, lista vazia e lista gigante', () => {
    const base = { hash, manager: 'dpkg', packages: [['bash', '5.2']] };
    assert.equal(inventorySchema.safeParse({ ...base, manager: 'pacman' }).success, false);
    assert.equal(inventorySchema.safeParse({ ...base, hash: 'xyz' }).success, false);
    assert.equal(inventorySchema.safeParse({ ...base, packages: [] }).success, false);
    assert.equal(inventorySchema.safeParse({ ...base, packages: [['só-nome']] }).success, false);
    const huge = Array.from({ length: MAX_INVENTORY_PACKAGES + 1 }, (_, i) => [`p${i}`, '1']);
    assert.equal(inventorySchema.safeParse({ ...base, packages: huge }).success, false);
  });

  it('linhas compactas viram pacotes; fonte/versão iguais ao binário somem', () => {
    assert.deepEqual(
      rowsToPackages([
        ['bsdutils', '1:2.39.3-9ubuntu6.1', 'amd64', 'util-linux', '2.39.3-9ubuntu6.1'],
        ['bash', '5.2.21-2ubuntu4', 'amd64', 'bash', '5.2.21-2ubuntu4'],
        ['zlib', '1.3.1-r0'],
        ['', '1.0'],
        ['sem-versao', null],
      ]),
      [
        { name: 'bsdutils', version: '1:2.39.3-9ubuntu6.1', arch: 'amd64', source: 'util-linux', sourceVersion: '2.39.3-9ubuntu6.1' },
        { name: 'bash', version: '5.2.21-2ubuntu4', arch: 'amd64', source: null, sourceVersion: null },
        { name: 'zlib', version: '1.3.1-r0', arch: null, source: null, sourceVersion: null },
      ],
    );
  });
});
