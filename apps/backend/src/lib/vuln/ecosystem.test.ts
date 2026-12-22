import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { osvEcosystemFor, parsePrettyName } from '@/lib/vuln/ecosystem';

describe('osvEcosystemFor — do os-release pro ecossistema do OSV', () => {
  const cases: Array<[string, string, string[] | null, string?]> = [
    ['debian', '12', ['Debian:12'], 'source'],
    ['debian', '11', ['Debian:11'], 'source'],
    ['ubuntu', '22.04', ['Ubuntu:22.04:LTS'], 'source'],
    ['ubuntu', '24.04', ['Ubuntu:24.04:LTS'], 'source'],
    // Versão intermediária não é LTS.
    ['ubuntu', '23.10', ['Ubuntu:23.10'], 'source'],
    ['ubuntu', '25.04', ['Ubuntu:25.04'], 'source'],
    ['almalinux', '9.4', ['AlmaLinux:9'], 'both'],
    ['rocky', '8.10', ['Rocky Linux:8'], 'both'],
    ['alpine', '3.19.1', ['Alpine:v3.19'], 'source'],
    ['opensuse-leap', '15.5', ['openSUSE:Leap 15.5'], 'both'],
    [
      'rhel',
      '9.3',
      ['Red Hat:enterprise_linux:9::baseos', 'Red Hat:enterprise_linux:9::appstream'],
      'both',
    ],
    // Sem ecossistema utilizável no OSV.
    ['centos', '7', null],
    ['ol', '8.9', null],
    ['amzn', '2023', null],
    ['cloudlinux', '8.9', null],
    ['fedora', '40', null],
    ['sles', '15.5', null],
  ];
  for (const [id, versionId, ecosystems, names] of cases) {
    it(`${id} ${versionId} → ${ecosystems ? ecosystems.join(' + ') : 'sem cobertura'}`, () => {
      const eco = osvEcosystemFor({ id, versionId });
      if (ecosystems === null) return assert.equal(eco, null);
      assert.deepEqual(eco, { ecosystems, names });
    });
  }

  it('aceita ID em maiúscula e VERSION_ID entre aspas', () => {
    assert.deepEqual(osvEcosystemFor({ id: 'Debian', versionId: '"12"' })?.ecosystems, ['Debian:12']);
  });

  it('usa o PRETTY_NAME quando o agent antigo não manda ID/VERSION_ID', () => {
    const pretty: Array<[string, string]> = [
      ['Ubuntu 22.04.4 LTS', 'Ubuntu:22.04:LTS'],
      ['Debian GNU/Linux 12 (bookworm)', 'Debian:12'],
      ['AlmaLinux 9.4 (Seafoam Ocelot)', 'AlmaLinux:9'],
      ['Rocky Linux 8.10 (Green Obsidian)', 'Rocky Linux:8'],
      ['Alpine Linux v3.19', 'Alpine:v3.19'],
    ];
    for (const [prettyName, expected] of pretty) {
      assert.deepEqual(osvEcosystemFor({ prettyName })?.ecosystems, [expected], prettyName);
    }
  });

  it('sem informação de sistema não chuta ecossistema', () => {
    assert.equal(osvEcosystemFor({}), null);
    assert.equal(osvEcosystemFor({ id: 'debian' }), null);
    assert.equal(osvEcosystemFor({ prettyName: 'Windows Server 2022' }), null);
    assert.deepEqual(parsePrettyName('CentOS Linux 7 (Core)'), { id: null, versionId: null });
  });
});
