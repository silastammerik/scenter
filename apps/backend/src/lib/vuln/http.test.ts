import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { parseRetryAfter, politeFetch, VULN_USER_AGENT } from '@/lib/vuln/http';
import { jsonResponse, mockFetch, type FetchMock } from '@/lib/vuln/testUtil';

let mock: FetchMock | null = null;
afterEach(() => {
  mock?.restore();
  mock = null;
});

describe('politeFetch', () => {
  it('repete depois de 429 com backoff exponencial e devolve a resposta boa', async () => {
    let calls = 0;
    mock = mockFetch(() => {
      calls++;
      return calls <= 2 ? jsonResponse({ message: 'slow down' }, 429) : jsonResponse({ ok: true });
    });
    const res = await politeFetch('https://api.osv.dev/v1/querybatch', { method: 'POST', body: '{}' });
    assert.equal(res.status, 200);
    assert.equal(mock.requests.length, 3);
    assert.deepEqual(mock.sleeps, [1000, 2000]);
  });

  it('respeita o Retry-After quando ele pede mais que o backoff (com teto)', async () => {
    let calls = 0;
    mock = mockFetch(() => {
      calls++;
      if (calls === 1) return jsonResponse({}, 429, { 'Retry-After': '7' });
      if (calls === 2) return jsonResponse({}, 503, { 'Retry-After': '3600' });
      return jsonResponse({ ok: true });
    });
    const res = await politeFetch('https://api.github.com/advisories?per_page=100');
    assert.equal(res.status, 200);
    assert.deepEqual(mock.sleeps, [7000, 60_000]);
  });

  it('desiste depois do limite de tentativas e devolve o último erro', async () => {
    mock = mockFetch(() => jsonResponse({}, 502));
    const res = await politeFetch('https://api.osv.dev/v1/vulns/X', {}, { retries: 2 });
    assert.equal(res.status, 502);
    assert.equal(mock.requests.length, 3);
  });

  it('não repete erro do cliente (400/404)', async () => {
    mock = mockFetch(() => jsonResponse({ code: 3, message: 'Too many queries' }, 400));
    const res = await politeFetch('https://api.osv.dev/v1/querybatch', { method: 'POST', body: '{}' });
    assert.equal(res.status, 400);
    assert.equal(mock.requests.length, 1);
    assert.deepEqual(mock.sleeps, []);
  });

  it('repete falha de rede e explica o host quando esgota', async () => {
    mock = mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    await assert.rejects(
      politeFetch('https://api.osv.dev/v1/vulns/X', {}, { retries: 1 }),
      /falha de rede em api\.osv\.dev: fetch failed/,
    );
    assert.equal(mock.requests.length, 2);
  });

  it('manda User-Agent só com nome e repositório do projeto', async () => {
    mock = mockFetch(() => jsonResponse({}));
    await politeFetch('https://api.osv.dev/v1/vulns/X', { headers: { 'User-Agent': 'outro' } });
    assert.equal(mock.requests[0]!.headers['user-agent'], VULN_USER_AGENT);
    assert.match(VULN_USER_AGENT, /^sCenter \(\+https:\/\/github\.com\/[\w-]+\/scenter\)$/);
    assert.doesNotMatch(VULN_USER_AGENT, /@/);
  });
});

describe('parseRetryAfter', () => {
  it('lê segundos e data HTTP', () => {
    assert.equal(parseRetryAfter('30'), 30_000);
    const now = Date.parse('2024-01-01T00:00:00Z');
    assert.equal(parseRetryAfter('Mon, 01 Jan 2024 00:00:10 GMT', now), 10_000);
    assert.equal(parseRetryAfter(null), null);
    assert.equal(parseRetryAfter('em breve'), null);
  });
});
