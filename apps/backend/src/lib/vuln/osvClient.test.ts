import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  chunk,
  extractCveIds,
  OSV_MAX_BATCH,
  osvGetVuln,
  osvQueryBatch,
  summarizeOsvVuln,
  type OsvQuery,
  type OsvVulnRaw,
} from '@/lib/vuln/osvClient';
import { jsonResponse, loadFixture, mockFetch, type FetchMock } from '@/lib/vuln/testUtil';

const vulns = loadFixture<Record<string, OsvVulnRaw>>('osv-vulns.json');

interface BatchBody {
  queries: Array<{ package: { name: string; ecosystem: string }; version: string; page_token?: string }>;
}

let mock: FetchMock | null = null;
afterEach(() => {
  mock?.restore();
  mock = null;
});

describe('osvQueryBatch', () => {
  it('monta o corpo no formato da API e lê a resposta real (resultado vazio = {})', async () => {
    mock = mockFetch(() => jsonResponse(loadFixture('osv-querybatch.json')));
    const queries: OsvQuery[] = [
      { ecosystem: 'Debian:12', name: 'openssl', version: '3.0.11-1~deb12u2' },
      { ecosystem: 'Debian:12', name: 'bash', version: '5.2.15-2' },
      { ecosystem: 'Debian:12', name: 'zlib', version: '1:1.2.13.dfsg-1' },
    ];
    const out = await osvQueryBatch(queries);
    assert.equal(mock.requests.length, 1);
    const req = mock.requests[0]!;
    assert.equal(req.url, 'https://api.osv.dev/v1/querybatch');
    assert.equal(req.method, 'POST');
    assert.deepEqual(JSON.parse(req.body!), {
      queries: [
        { package: { name: 'openssl', ecosystem: 'Debian:12' }, version: '3.0.11-1~deb12u2' },
        { package: { name: 'bash', ecosystem: 'Debian:12' }, version: '5.2.15-2' },
        { package: { name: 'zlib', ecosystem: 'Debian:12' }, version: '1:1.2.13.dfsg-1' },
      ],
    });
    assert.deepEqual(
      out.map((r) => r.map((v) => v.id)),
      [['DEBIAN-CVE-2023-5678', 'DEBIAN-CVE-2023-6129', 'DEBIAN-CVE-2023-6237'], [], []],
    );
    assert.match(out[0]![0]!.modified, /^\d{4}-\d\d-\d\dT/);
  });

  it('divide em lotes de no máximo 1000 e mantém a ordem', async () => {
    mock = mockFetch((req) => {
      const body = JSON.parse(req.body!) as BatchBody;
      return jsonResponse({
        results: body.queries.map((q) => ({
          vulns: [{ id: `V-${q.package.name}`, modified: '2024-01-01T00:00:00Z' }],
        })),
      });
    });
    const queries: OsvQuery[] = Array.from({ length: 2300 }, (_, i) => ({
      ecosystem: 'Debian:12',
      name: `pkg${i}`,
      version: '1.0',
    }));
    const out = await osvQueryBatch(queries);
    const sizes = mock.requests.map((r) => (JSON.parse(r.body!) as BatchBody).queries.length);
    assert.deepEqual(sizes, [1000, 1000, 300]);
    assert.ok(sizes.every((n) => n <= OSV_MAX_BATCH));
    assert.equal(out.length, 2300);
    assert.equal(out[0]![0]!.id, 'V-pkg0');
    assert.equal(out[1000]![0]!.id, 'V-pkg1000');
    assert.equal(out[2299]![0]!.id, 'V-pkg2299');
  });

  it('segue a paginação reenviando só as consultas com next_page_token', async () => {
    mock = mockFetch((req) => {
      const body = JSON.parse(req.body!) as BatchBody;
      return jsonResponse({
        results: body.queries.map((q) => {
          if (q.package.name !== 'linux') return {};
          if (!q.page_token) {
            return { vulns: [{ id: 'A', modified: 'm1' }, { id: 'B', modified: 'm1' }], next_page_token: 'tok-2' };
          }
          if (q.page_token === 'tok-2') {
            // "B" repete entre páginas: não pode duplicar.
            return { vulns: [{ id: 'B', modified: 'm1' }, { id: 'C', modified: 'm1' }], next_page_token: 'tok-3' };
          }
          return { vulns: [{ id: 'D', modified: 'm1' }] };
        }),
      });
    });
    const out = await osvQueryBatch([
      { ecosystem: 'Debian:12', name: 'bash', version: '5.2.15-2' },
      { ecosystem: 'Debian:12', name: 'linux', version: '6.1.55-1' },
    ]);
    assert.deepEqual(out[0], []);
    assert.deepEqual(out[1]!.map((v) => v.id), ['A', 'B', 'C', 'D']);
    const bodies = mock.requests.map((r) => JSON.parse(r.body!) as BatchBody);
    assert.equal(bodies.length, 3);
    assert.equal(bodies[0]!.queries.length, 2);
    assert.deepEqual(bodies[1]!.queries, [
      { package: { name: 'linux', ecosystem: 'Debian:12' }, version: '6.1.55-1', page_token: 'tok-2' },
    ]);
    assert.equal(bodies[2]!.queries[0]!.page_token, 'tok-3');
  });

  it('para se a paginação nunca termina', async () => {
    mock = mockFetch(() => jsonResponse({ results: [{ vulns: [], next_page_token: 'de-novo' }] }));
    await assert.rejects(
      osvQueryBatch([{ ecosystem: 'Debian:12', name: 'linux', version: '1' }]),
      /paginação não terminou/,
    );
    assert.equal(mock.requests.length, 30);
  });

  it('erro 400 (ecossistema inválido derruba o lote todo) vira exceção com a mensagem da API', async () => {
    mock = mockFetch(() => jsonResponse({ code: 3, message: 'Invalid ecosystem.' }, 400));
    await assert.rejects(
      osvQueryBatch([{ ecosystem: 'Nope:1', name: 'x', version: '1' }]),
      /OSV HTTP 400: Invalid ecosystem\./,
    );
  });

  it('chunk', () => {
    assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunk([], 2), []);
  });
});

describe('ids e aliases do OSV → CVE', () => {
  it('id de distro que embute o CVE', () => {
    assert.deepEqual(extractCveIds({ id: 'DEBIAN-CVE-2023-5678' }), ['CVE-2023-5678']);
    assert.deepEqual(extractCveIds({ id: 'UBUNTU-CVE-2023-5678' }), ['CVE-2023-5678']);
    assert.deepEqual(extractCveIds({ id: 'ALPINE-CVE-2023-2650' }), ['CVE-2023-2650']);
    assert.deepEqual(extractCveIds({ id: 'CVE-2024-3094' }), ['CVE-2024-3094']);
  });

  it('aliases (GHSA ↔ CVE) e upstream', () => {
    assert.deepEqual(
      extractCveIds({ id: 'GHSA-xxxx-yyyy-zzzz', aliases: ['CVE-2024-0001', 'PYSEC-2024-1'] }),
      ['CVE-2024-0001'],
    );
    assert.deepEqual(extractCveIds({ id: 'ALSA-2024:0310', upstream: ['CVE-2023-5363'] }), [
      'CVE-2023-5363',
    ]);
  });

  it('`related` só vale quando não há mais nada', () => {
    assert.deepEqual(
      extractCveIds({ id: 'X-1', aliases: ['CVE-2024-0001'], related: ['CVE-2020-9999'] }),
      ['CVE-2024-0001'],
    );
    assert.deepEqual(extractCveIds({ id: 'X-1', related: ['CVE-2020-9999'] }), ['CVE-2020-9999']);
    assert.deepEqual(extractCveIds({ id: 'DLA-1234-1' }), []);
  });

  it('registros reais: cada advisory mapeia pros CVEs certos, sem duplicar', () => {
    const expected: Record<string, string[]> = {
      'DEBIAN-CVE-2023-5678': ['CVE-2023-5678'],
      'UBUNTU-CVE-2023-5678': ['CVE-2023-5678'],
      'ALPINE-CVE-2023-2650': ['CVE-2023-2650'],
      'ALSA-2024:0310': ['CVE-2023-5363'],
      'RLSA-2024:6783': ['CVE-2024-6119'],
      // DLA lista CVE-… e DEBIAN-CVE-… do mesmo CVE em `upstream`.
      'DLA-3942-1': [
        'CVE-2023-5678',
        'CVE-2024-0727',
        'CVE-2024-2511',
        'CVE-2024-4741',
        'CVE-2024-5535',
        'CVE-2024-9143',
      ],
      'USN-6450-1': ['CVE-2023-2975', 'CVE-2023-3446', 'CVE-2023-3817', 'CVE-2023-5363'],
    };
    for (const [id, cves] of Object.entries(expected)) {
      assert.deepEqual(summarizeOsvVuln(vulns[id]!).cveIds, cves, id);
    }
  });
});

describe('summarizeOsvVuln', () => {
  it('Debian: versão corrigida por ecossistema e severidade a partir do vetor CVSS', () => {
    const s = summarizeOsvVuln(vulns['DEBIAN-CVE-2023-5678']!);
    const deb12 = s.affected.find((a) => a.e === 'Debian:12' && a.n === 'openssl');
    assert.deepEqual(deb12?.fixed, ['3.0.13-1~deb12u1']);
    assert.equal(s.cvss3Score, 5.3);
    assert.equal(s.severity, 'medium');
    assert.equal(s.withdrawn, false);
  });

  it('Ubuntu: guarda os binários corrigidos de cada release', () => {
    const s = summarizeOsvVuln(vulns['UBUNTU-CVE-2023-5678']!);
    const jammy = s.affected.find((a) => a.e === 'Ubuntu:22.04:LTS');
    assert.deepEqual(jammy?.fixed, ['3.0.2-0ubuntu1.14']);
    assert.ok(jammy?.binaries?.some((b) => b.name === 'libssl3' && b.version === '3.0.2-0ubuntu1.14'));
  });

  it('AlmaLinux: registros por pacote binário, com epoch na versão corrigida', () => {
    const s = summarizeOsvVuln(vulns['ALSA-2024:0310']!);
    const libs = s.affected.find((a) => a.e === 'AlmaLinux:9' && a.n === 'openssl-libs');
    assert.ok(libs);
    assert.match(libs.fixed[0]!, /^1:3\./);
  });

  it('SUSE: binários no formato {nome: versão}', () => {
    const s = summarizeOsvVuln({
      id: 'openSUSE-SU-2024:0001-1',
      upstream: ['CVE-2024-0001'],
      affected: [
        {
          package: { ecosystem: 'openSUSE:Leap 15.5', name: 'curl' },
          ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '8.0.1-150400.5.41.1' }] }],
          ecosystem_specific: { binaries: [{ curl: '8.0.1-150400.5.41.1', libcurl4: '8.0.1-150400.5.41.1' }] },
        },
      ],
    });
    assert.deepEqual(s.affected[0]!.binaries, [
      { name: 'curl', version: '8.0.1-150400.5.41.1' },
      { name: 'libcurl4', version: '8.0.1-150400.5.41.1' },
    ]);
  });
});

describe('osvGetVuln', () => {
  it('busca /v1/vulns/{id} com o id codificado e devolve null no 404', async () => {
    mock = mockFetch((req) =>
      req.url.endsWith('/v1/vulns/ALSA-2024%3A0310')
        ? jsonResponse(vulns['ALSA-2024:0310'])
        : jsonResponse({ code: 5, message: 'Bug not found.' }, 404),
    );
    assert.equal((await osvGetVuln('ALSA-2024:0310'))?.id, 'ALSA-2024:0310');
    assert.equal(await osvGetVuln('NOPE-1'), null);
    assert.equal(mock.requests[0]!.method, 'GET');
  });
});
