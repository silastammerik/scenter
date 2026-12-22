import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  fetchGhsaPage,
  ghsaFirstPageUrl,
  parseNextLink,
  toEnrichment,
  type GhsaAdvisory,
} from '@/lib/vuln/ghsaFeed';
import { jsonResponse, loadFixture, mockFetch, type FetchMock } from '@/lib/vuln/testUtil';

const advisories = loadFixture<GhsaAdvisory[]>('ghsa-advisories.json');

let mock: FetchMock | null = null;
afterEach(() => {
  mock?.restore();
  mock = null;
});

describe('GHSA', () => {
  it('primeira página: delta por data de modificação, 100 por página', () => {
    const url = new URL(ghsaFirstPageUrl(new Date('2024-06-01T10:20:30.456Z')));
    assert.equal(url.origin + url.pathname, 'https://api.github.com/advisories');
    assert.equal(url.searchParams.get('type'), 'reviewed');
    assert.equal(url.searchParams.get('per_page'), '100');
    assert.equal(url.searchParams.get('sort'), 'updated');
    assert.equal(url.searchParams.get('direction'), 'asc');
    assert.equal(url.searchParams.get('modified'), '>=2024-06-01T10:20:30Z');
  });

  it('paginação por cursor no header Link', () => {
    const next = 'https://api.github.com/advisories?per_page=100&after=Y3Vyc29yOjEwMA';
    assert.equal(
      parseNextLink(`<${next}>; rel="next", <https://api.github.com/advisories?per_page=100>; rel="first"`),
      next,
    );
    assert.equal(parseNextLink('<https://api.github.com/advisories?before=x>; rel="prev"'), null);
    assert.equal(parseNextLink(null), null);
  });

  it('lê uma página real e devolve o cursor da próxima', async () => {
    const next = 'https://api.github.com/advisories?per_page=100&after=abc';
    mock = mockFetch(() => jsonResponse(advisories, 200, { Link: `<${next}>; rel="next"` }));
    const page = await fetchGhsaPage(ghsaFirstPageUrl(new Date('2024-06-01T00:00:00Z')), null);
    assert.equal(page.items.length, advisories.length);
    assert.equal(page.next, next);
    const headers = mock.requests[0]!.headers;
    assert.equal(headers.accept, 'application/vnd.github+json');
    assert.equal(headers['x-github-api-version'], '2022-11-28');
    assert.equal(headers.authorization, undefined);
  });

  it('o token, quando existe, vai só no header Authorization', async () => {
    mock = mockFetch(() => jsonResponse([]));
    const placeholder = 'token-de-teste';
    await fetchGhsaPage(ghsaFirstPageUrl(new Date('2024-06-01T00:00:00Z')), placeholder);
    const req = mock.requests[0]!;
    assert.equal(req.headers.authorization, `Bearer ${placeholder}`);
    assert.ok(!req.url.includes(placeholder));
  });

  it('não segue paginação pra fora da API', async () => {
    mock = mockFetch(() => jsonResponse([]));
    await assert.rejects(fetchGhsaPage('https://api.github.com/user', 'x'), /paginação inesperada/);
    assert.equal(mock.requests.length, 0);
  });

  it('limite de requisições esgotado vira erro claro', async () => {
    mock = mockFetch(() =>
      jsonResponse({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0' }),
    );
    await assert.rejects(
      fetchGhsaPage(ghsaFirstPageUrl(new Date('2024-06-01T00:00:00Z')), null),
      /limite de requisições atingido \(sem token: 60 por hora\)/,
    );
  });

  it('advisory real sem CVSS v3 (score 0.0, vetor null): fica só o rótulo de severidade', () => {
    const e = toEnrichment(advisories[0]!);
    assert.ok(e);
    assert.equal(e.ghsaId, advisories[0]!.ghsa_id);
    assert.equal(e.cveId, advisories[0]!.cve_id);
    assert.equal(e.cvss3Score, null);
    assert.equal(e.cvss3Vector, null);
    assert.equal(e.severity, 'high');
  });

  it('com CVSS v3 usa o score; sem CVE ou retirado é descartado', () => {
    const base: GhsaAdvisory = {
      ghsa_id: 'GHSA-aaaa-bbbb-cccc',
      cve_id: 'CVE-2024-0001',
      severity: 'moderate',
      summary: 'x',
      updated_at: '2024-06-01T00:00:00Z',
      published_at: '2024-05-01T00:00:00Z',
      cvss_severities: {
        cvss_v3: { vector_string: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', score: 9.8 },
      },
    };
    const e = toEnrichment(base);
    assert.equal(e?.cvss3Score, 9.8);
    assert.equal(e?.severity, 'critical');
    assert.equal(toEnrichment({ ...base, cvss_severities: null })?.severity, 'medium');
    assert.equal(toEnrichment({ ...base, cve_id: null }), null);
    assert.equal(toEnrichment({ ...base, withdrawn_at: '2024-06-02T00:00:00Z' }), null);
  });
});
