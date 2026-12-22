import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { effectiveIntervalMin, isDue, SOURCE_BASE_INTERVAL_MIN } from '@/lib/vuln/schedule';

const now = new Date('2024-06-01T12:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe('frequência por fonte', () => {
  it('cada fonte tem o seu intervalo base', () => {
    assert.deepEqual(SOURCE_BASE_INTERVAL_MIN, {
      nvd: 60,
      'cve-now': 60,
      'cisa-kev': 360,
      ghsa: 360,
      distro: 180,
      osv: 360,
      msrc: 360,
    });
  });

  it('o intervalo do admin só alonga, nunca encurta', () => {
    assert.equal(effectiveIntervalMin('nvd', 15), 60);
    assert.equal(effectiveIntervalMin('nvd', 720), 720);
    assert.equal(effectiveIntervalMin('cisa-kev', 60), 360);
  });

  it('nunca rodou → roda', () => {
    assert.equal(isDue('ghsa', null, 60, now), true);
  });

  it('rodou bem → espera o intervalo da fonte', () => {
    assert.equal(isDue('nvd', { startedAt: minutesAgo(59), ok: true }, 60, now), false);
    assert.equal(isDue('nvd', { startedAt: minutesAgo(60), ok: true }, 60, now), true);
    assert.equal(isDue('cisa-kev', { startedAt: minutesAgo(200), ok: true }, 60, now), false);
    assert.equal(isDue('cisa-kev', { startedAt: minutesAgo(361), ok: true }, 60, now), true);
  });

  it('falhou → tenta de novo no intervalo do admin, sem esperar o da fonte', () => {
    assert.equal(isDue('cisa-kev', { startedAt: minutesAgo(61), ok: false }, 60, now), true);
    assert.equal(isDue('cisa-kev', { startedAt: minutesAgo(10), ok: false }, 60, now), false);
  });
});
