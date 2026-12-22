import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { OsvVulnRaw } from '@/lib/vuln/osvClient';
import { createOsvSource, MemoryOsvCacheStore, planQueries } from '@/lib/vuln/osvSource';
import { jsonResponse, loadFixture, mockFetch, type FetchMock, type RecordedRequest } from '@/lib/vuln/testUtil';
import type { ServerInventory } from '@/lib/vuln/types';

const vulns = loadFixture<Record<string, OsvVulnRaw>>('osv-vulns.json');

interface BatchBody {
  queries: Array<{ package: { name: string; ecosystem: string }; version: string; page_token?: string }>;
}

/** OSV de mentira: `index` diz quais ids cada (ecossistema|nome) devolve. */
function osvApi(index: Record<string, string[]>, modified = '2024-06-01T00:00:00Z') {
  return (req: RecordedRequest): Response => {
    if (req.url.endsWith('/v1/querybatch')) {
      const body = JSON.parse(req.body!) as BatchBody;
      return jsonResponse({
        results: body.queries.map((q) => {
          const ids = index[`${q.package.ecosystem}|${q.package.name}`];
          return ids ? { vulns: ids.map((id) => ({ id, modified })) } : {};
        }),
      });
    }
    const id = decodeURIComponent(req.url.split('/v1/vulns/')[1] ?? '');
    return vulns[id] ? jsonResponse({ ...vulns[id], modified }) : jsonResponse({ code: 5 }, 404);
  };
}

const debian12: ServerInventory = {
  manager: 'dpkg',
  os: { id: 'debian', versionId: '12', prettyName: 'Debian GNU/Linux 12 (bookworm)' },
  packages: [
    { name: 'libssl3', version: '3.0.11-1~deb12u2', arch: 'amd64', source: 'openssl' },
    { name: 'openssl', version: '3.0.11-1~deb12u2', arch: 'amd64' },
    { name: 'bash', version: '5.2.15-2+b7', arch: 'amd64', sourceVersion: '5.2.15-2' },
  ],
};

let mock: FetchMock | null = null;
afterEach(() => {
  mock?.restore();
  mock = null;
});

describe('planQueries', () => {
  it('deb: uma consulta por pacote-fonte, com a versão do fonte', () => {
    const planned = planQueries(debian12);
    assert.deepEqual(
      planned.map((p) => [p.query.ecosystem, p.query.name, p.query.version, p.targets.map((t) => t.name)]),
      [
        ['Debian:12', 'openssl', '3.0.11-1~deb12u2', ['libssl3', 'openssl']],
        ['Debian:12', 'bash', '5.2.15-2', ['bash']],
      ],
    );
  });

  it('rpm: consulta por fonte E por binário (Alma lista binário, Rocky lista fonte)', () => {
    const planned = planQueries({
      manager: 'rpm',
      os: { id: 'almalinux', versionId: '9.3' },
      packages: [{ name: 'openssl-libs', version: '1:3.0.7-24.el9', source: 'openssl' }],
    });
    assert.deepEqual(
      planned.map((p) => `${p.query.ecosystem}|${p.query.name}|${p.query.version}|${p.bySource}`),
      ['AlmaLinux:9|openssl|1:3.0.7-24.el9|true', 'AlmaLinux:9|openssl-libs|1:3.0.7-24.el9|false'],
    );
  });

  it('distro sem ecossistema não gera consulta', () => {
    assert.deepEqual(planQueries({ ...debian12, os: { id: 'centos', versionId: '7' } }), []);
  });
});

describe('createOsvSource.match', () => {
  it('expande o achado do pacote-fonte pros binários instalados', async () => {
    mock = mockFetch(osvApi({ 'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'] }));
    const source = createOsvSource({ store: new MemoryOsvCacheStore() });
    assert.equal(source.key, 'osv');
    assert.equal(source.supports(debian12), true);
    const { hits, stats } = await source.match(debian12);
    assert.deepEqual(
      hits.map((h) => [h.cveId, h.packageName, h.installedVersion, h.fixedVersion, h.advisoryId]).sort(),
      [
        ['CVE-2023-5678', 'libssl3', '3.0.11-1~deb12u2', '3.0.13-1~deb12u1', 'DEBIAN-CVE-2023-5678'],
        ['CVE-2023-5678', 'openssl', '3.0.11-1~deb12u2', '3.0.13-1~deb12u1', 'DEBIAN-CVE-2023-5678'],
      ],
    );
    assert.equal(hits[0]!.severity, 'medium');
    assert.equal(hits[0]!.advisorySource, 'osv');
    assert.equal(stats.queries, 2);
    assert.equal(stats.apiQueries, 2);
    assert.equal(stats.vulnsFetched, 1);
  });

  it('pacote já na versão corrigida não vira achado', async () => {
    mock = mockFetch(osvApi({ 'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'] }));
    const source = createOsvSource({ store: new MemoryOsvCacheStore() });
    const { hits } = await source.match({
      ...debian12,
      packages: [{ name: 'openssl', version: '3.0.13-1~deb12u1' }],
    });
    assert.deepEqual(hits, []);
  });

  it('Ubuntu: só os binários que o registro lista, com a versão de cada um', async () => {
    mock = mockFetch(osvApi({ 'Ubuntu:22.04:LTS|openssl': ['UBUNTU-CVE-2023-5678'] }));
    const source = createOsvSource({ store: new MemoryOsvCacheStore() });
    const { hits } = await source.match({
      manager: 'dpkg',
      os: { id: 'ubuntu', versionId: '22.04' },
      packages: [
        { name: 'libssl3', version: '3.0.2-0ubuntu1.10', source: 'openssl' },
        { name: 'openssl', version: '3.0.2-0ubuntu1.10' },
        // Vem do mesmo fonte mas o registro não o lista: fica de fora.
        { name: 'openssl-binario-nao-listado', version: '3.0.2-0ubuntu1.10', source: 'openssl' },
      ],
    });
    assert.deepEqual(hits.map((h) => h.packageName).sort(), ['libssl3', 'openssl']);
    assert.ok(hits.every((h) => h.fixedVersion === '3.0.2-0ubuntu1.14'));
  });

  it('AlmaLinux: casa pelo nome do binário', async () => {
    mock = mockFetch(osvApi({ 'AlmaLinux:9|openssl-libs': ['ALSA-2024:0310'] }));
    const source = createOsvSource({ store: new MemoryOsvCacheStore() });
    const { hits } = await source.match({
      manager: 'rpm',
      os: { id: 'almalinux', versionId: '9.3' },
      packages: [{ name: 'openssl-libs', version: '1:3.0.7-24.el9', source: 'openssl' }],
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.cveId, 'CVE-2023-5363');
    assert.equal(hits[0]!.packageName, 'openssl-libs');
    assert.match(hits[0]!.fixedVersion!, /^1:3\.0\.7-25/);
  });

  it('um advisory com vários CVEs vira um achado por CVE', async () => {
    mock = mockFetch(osvApi({ 'Ubuntu:22.04:LTS|openssl': ['USN-6450-1'] }));
    const source = createOsvSource({ store: new MemoryOsvCacheStore() });
    const { hits } = await source.match({
      manager: 'dpkg',
      os: { id: 'ubuntu', versionId: '22.04' },
      packages: [{ name: 'openssl', version: '3.0.2-0ubuntu1.10' }],
    });
    assert.deepEqual(hits.map((h) => h.cveId).sort(), [
      'CVE-2023-2975',
      'CVE-2023-3446',
      'CVE-2023-3817',
      'CVE-2023-5363',
    ]);
  });

  it('sem correção conhecida: fora por padrão, dentro com includeUnfixed', async () => {
    const unfixed: OsvVulnRaw = {
      id: 'DEBIAN-CVE-2099-0001',
      modified: '2024-06-01T00:00:00Z',
      upstream: ['CVE-2099-0001'],
      affected: [
        {
          package: { ecosystem: 'Debian:12', name: 'bash' },
          ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }],
        },
      ],
    };
    const handler = (req: RecordedRequest): Response =>
      req.url.endsWith('/v1/querybatch')
        ? jsonResponse({
            results: (JSON.parse(req.body!) as BatchBody).queries.map((q) =>
              q.package.name === 'bash' ? { vulns: [{ id: unfixed.id, modified: unfixed.modified }] } : {},
            ),
          })
        : jsonResponse(unfixed);
    mock = mockFetch(handler);
    const off = await createOsvSource({ store: new MemoryOsvCacheStore() }).match(debian12);
    assert.deepEqual(off.hits, []);
    assert.equal(off.stats.unfixed, 1);
    const on = await createOsvSource({ store: new MemoryOsvCacheStore(), includeUnfixed: true }).match(debian12);
    assert.deepEqual(on.hits.map((h) => [h.cveId, h.packageName, h.fixedVersion]), [
      ['CVE-2099-0001', 'bash', null],
    ]);
  });

  it('registro sem CVE é contado e ignorado', async () => {
    const noCve: OsvVulnRaw = {
      id: 'DLA-9999-1',
      affected: [
        {
          package: { ecosystem: 'Debian:12', name: 'bash' },
          ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '9.0-1' }] }],
        },
      ],
    };
    mock = mockFetch((req) =>
      req.url.endsWith('/v1/querybatch')
        ? jsonResponse({
            results: (JSON.parse(req.body!) as BatchBody).queries.map((q) =>
              q.package.name === 'bash' ? { vulns: [{ id: noCve.id, modified: 'm' }] } : {},
            ),
          })
        : jsonResponse(noCve),
    );
    const r = await createOsvSource({ store: new MemoryOsvCacheStore() }).match(debian12);
    assert.deepEqual(r.hits, []);
    assert.equal(r.stats.withoutCve, 1);
  });

  it('distro sem cobertura: não chama a rede', async () => {
    mock = mockFetch(() => jsonResponse({}));
    const source = createOsvSource({ store: new MemoryOsvCacheStore() });
    const inv = { ...debian12, os: { id: 'centos', versionId: '7' } };
    assert.equal(source.supports(inv), false);
    const r = await source.match(inv);
    assert.ok(r.skipped);
    assert.equal(mock.requests.length, 0);
  });
});

describe('cache por (ecossistema, pacote, versão)', () => {
  it('dentro do TTL não chama a API; depois do TTL consulta de novo sem rebuscar detalhe igual', async () => {
    mock = mockFetch(osvApi({ 'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'] }));
    const store = new MemoryOsvCacheStore();
    let clock = Date.parse('2024-06-01T00:00:00Z');
    const source = createOsvSource({ store, ttlMs: 60_000, now: () => new Date(clock) });

    const first = await source.match(debian12);
    assert.equal(mock.requests.length, 2); // 1 querybatch + 1 detalhe
    assert.equal(first.stats.cacheHits, 0);

    clock += 30_000;
    const second = await source.match(debian12);
    assert.equal(mock.requests.length, 2);
    assert.equal(second.stats.cacheHits, 2);
    assert.equal(second.stats.apiQueries, 0);
    assert.deepEqual(second.hits, first.hits);

    clock += 60_000;
    const third = await source.match(debian12);
    // Venceu: nova consulta em lote, mas o detalhe não mudou (`modified` igual).
    assert.equal(mock.requests.length, 3);
    assert.ok(mock.requests[2]!.url.endsWith('/v1/querybatch'));
    assert.equal(third.stats.vulnsFetched, 0);
    assert.deepEqual(third.hits, first.hits);
  });

  it('só consulta o que falta quando o inventário ganha um pacote', async () => {
    mock = mockFetch(osvApi({ 'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'] }));
    const store = new MemoryOsvCacheStore();
    const source = createOsvSource({ store });
    await source.match(debian12);
    const before = mock.requests.length;
    await source.match({
      ...debian12,
      packages: [...debian12.packages, { name: 'curl', version: '7.88.1-10+deb12u5' }],
    });
    const added = mock.requests.slice(before);
    assert.equal(added.length, 1);
    assert.deepEqual((JSON.parse(added[0]!.body!) as BatchBody).queries, [
      { package: { name: 'curl', ecosystem: 'Debian:12' }, version: '7.88.1-10+deb12u5' },
    ]);
  });

  it('versão nova do pacote é outra chave de cache', async () => {
    mock = mockFetch(osvApi({ 'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'] }));
    const store = new MemoryOsvCacheStore();
    const source = createOsvSource({ store });
    await source.match(debian12);
    const upgraded = await source.match({
      ...debian12,
      packages: [{ name: 'openssl', version: '3.0.13-1~deb12u1' }],
    });
    assert.equal(upgraded.stats.apiQueries, 1);
    assert.deepEqual(upgraded.hits, []);
  });

  it('rebusca o detalhe quando o `modified` muda', async () => {
    const index = { 'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'] };
    const store = new MemoryOsvCacheStore();
    let clock = Date.parse('2024-06-01T00:00:00Z');
    const source = createOsvSource({ store, ttlMs: 1000, now: () => new Date(clock) });
    mock = mockFetch(osvApi(index, '2024-06-01T00:00:00Z'));
    await source.match(debian12);
    mock.restore();
    clock += 5000;
    mock = mockFetch(osvApi(index, '2024-07-01T00:00:00Z'));
    const r = await source.match(debian12);
    assert.equal(r.stats.vulnsFetched, 1);
    assert.equal(store.vulns.get('DEBIAN-CVE-2023-5678')!.modified, '2024-07-01T00:00:00Z');
  });
});

describe('privacidade: o que sai pra rede', () => {
  it('só ecossistema, nome do pacote e versão — nada que identifique o servidor', async () => {
    mock = mockFetch(
      osvApi({
        'Debian:12|openssl': ['DEBIAN-CVE-2023-5678'],
        'Debian:12|bash': ['DLA-3942-1'],
      }),
    );
    const allowed = new Set<string>();
    for (const p of debian12.packages) {
      for (const v of [p.name, p.version, p.source, p.sourceVersion]) if (v) allowed.add(v);
    }
    allowed.add('Debian:12');

    await createOsvSource({ store: new MemoryOsvCacheStore() }).match(debian12);
    assert.ok(mock.requests.length >= 3);

    for (const req of mock.requests) {
      const url = new URL(req.url);
      assert.equal(url.origin, 'https://api.osv.dev');
      assert.equal(url.search, '');
      assert.deepEqual(Object.keys(req.headers).sort().filter((h) => h !== 'content-type'), [
        'accept',
        'user-agent',
      ]);
      if (url.pathname === '/v1/querybatch') {
        const body = JSON.parse(req.body!) as Record<string, unknown>;
        assert.deepEqual(Object.keys(body), ['queries']);
        for (const q of body.queries as Array<Record<string, unknown>>) {
          assert.deepEqual(Object.keys(q).sort(), ['package', 'version']);
          const pkg = q.package as Record<string, string>;
          assert.deepEqual(Object.keys(pkg).sort(), ['ecosystem', 'name']);
          for (const value of [pkg.ecosystem!, pkg.name!, q.version as string]) {
            assert.ok(allowed.has(value), `valor inesperado na consulta: ${value}`);
          }
        }
      } else {
        // Detalhe: só o id público da vulnerabilidade na URL, sem corpo.
        assert.match(url.pathname, /^\/v1\/vulns\/[A-Za-z0-9:%._-]+$/);
        assert.equal(req.body, null);
      }
      // Nem a arquitetura nem o PRETTY_NAME saem.
      const raw = `${req.url}\n${req.body ?? ''}\n${JSON.stringify(req.headers)}`;
      assert.doesNotMatch(raw, /amd64|bookworm|GNU\/Linux/);
    }
  });
});
