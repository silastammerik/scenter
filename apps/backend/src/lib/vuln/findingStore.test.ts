import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dedupeHits,
  effectiveSources,
  planReconcile,
  type ExistingFinding,
} from '@/lib/vuln/findingStore';
import type { VulnHit } from '@/lib/vuln/types';

function hit(over: Partial<VulnHit> = {}): VulnHit {
  return {
    cveId: 'CVE-2023-5678',
    packageName: 'openssl',
    installedVersion: '3.0.11-1~deb12u2',
    fixedVersion: '3.0.13-1~deb12u1',
    severity: 'medium',
    cvss3Score: 5.3,
    advisorySource: 'osv',
    advisoryId: 'DEBIAN-CVE-2023-5678',
    ...over,
  };
}

function row(over: Partial<ExistingFinding> = {}): ExistingFinding {
  return {
    id: 1,
    cveId: 'CVE-2023-5678',
    packageName: 'openssl',
    status: 'open',
    sources: ['distro'],
    installedVersion: '3.0.11-1~deb12u2',
    fixedVersion: '3.0.13-1~deb12u1',
    advisorySource: 'debian',
    advisoryId: 'DSA-5764-1',
    ...over,
  };
}

describe('de-duplicação entre fontes (servidor + CVE + pacote = um achado)', () => {
  it('achado novo é criado', () => {
    const plan = planReconcile([], [hit()], 'osv');
    assert.equal(plan.create.length, 1);
    assert.equal(plan.opened, 1);
  });

  it('OSV confirma achado do matcher de advisories: mesma linha, duas fontes', () => {
    const plan = planReconcile([row()], [hit()], 'osv');
    assert.deepEqual(plan.create, []);
    assert.equal(plan.update.length, 1);
    assert.deepEqual(plan.update[0]!.sources, ['distro', 'osv']);
    // O advisory da distro continua mandando na versão/origem do achado.
    assert.equal(plan.update[0]!.details, undefined);
    assert.equal(plan.update[0]!.status, undefined);
  });

  it('matcher de advisories confirma achado que o OSV abriu: assume os detalhes', () => {
    const existing = row({ sources: ['osv'], advisorySource: 'osv', advisoryId: 'DEBIAN-CVE-2023-5678' });
    const distroHit = hit({ advisorySource: 'debian', advisoryId: 'DSA-5764-1' });
    const plan = planReconcile([existing], [distroHit], 'distro');
    assert.deepEqual(plan.update[0]!.sources, ['distro', 'osv']);
    assert.equal(plan.update[0]!.details?.advisoryId, 'DSA-5764-1');
  });

  it('linha antiga (sources vazio) conta como "distro"', () => {
    assert.deepEqual(effectiveSources({ status: 'open', sources: [] }), ['distro']);
    assert.deepEqual(effectiveSources({ status: 'resolved', sources: ['osv'] }), []);
    const plan = planReconcile([row({ sources: [] })], [hit()], 'osv');
    assert.deepEqual(plan.update[0]!.sources, ['distro', 'osv']);
  });

  it('sem mudança: só atualiza o lastSeenAt', () => {
    const plan = planReconcile([row({ sources: ['distro', 'osv'] })], [hit()], 'osv');
    assert.deepEqual(plan.touch, [1]);
    assert.deepEqual(plan.update, []);
  });

  it('uma fonte deixa de confirmar: o achado segue aberto pela outra', () => {
    const plan = planReconcile([row({ sources: ['distro', 'osv'] })], [], 'osv');
    assert.deepEqual(plan.update, [{ id: 1, sources: ['distro'] }]);
    assert.equal(plan.resolved, 0);
  });

  it('a última fonte deixa de confirmar: resolve', () => {
    const plan = planReconcile([row({ sources: ['osv'] })], [], 'osv');
    assert.deepEqual(plan.update, [{ id: 1, sources: [], status: 'resolved' }]);
    assert.equal(plan.resolved, 1);
  });

  it('não mexe em achado que a fonte nunca sustentou', () => {
    const plan = planReconcile([row({ sources: ['distro'] })], [], 'osv');
    assert.deepEqual(plan.update, []);
    assert.deepEqual(plan.touch, []);
  });

  it('achado resolvido volta a abrir com a fonte que o viu', () => {
    const plan = planReconcile([row({ status: 'resolved', sources: [] })], [hit()], 'osv');
    assert.equal(plan.update[0]!.status, 'open');
    assert.deepEqual(plan.update[0]!.sources, ['osv']);
    assert.equal(plan.opened, 1);
  });

  it('achado ignorado pelo usuário nunca é reaberto nem resolvido', () => {
    const ignored = row({ status: 'ignored', sources: ['distro'] });
    const confirm = planReconcile([ignored], [hit()], 'osv');
    assert.equal(confirm.update[0]!.status, undefined);
    assert.deepEqual(confirm.update[0]!.sources, ['distro', 'osv']);
    const gone = planReconcile([row({ status: 'ignored', sources: ['osv'] })], [], 'osv');
    assert.deepEqual(gone.update, [{ id: 1, sources: [] }]);
    assert.equal(gone.resolved, 0);
  });

  it('pacotes diferentes do mesmo CVE são achados separados', () => {
    const plan = planReconcile([row()], [hit(), hit({ packageName: 'libssl3' })], 'osv');
    assert.deepEqual(plan.create.map((h) => h.packageName), ['libssl3']);
    assert.equal(plan.update.length, 1);
  });

  it('dedupeHits: mesmo CVE+pacote repetido fica com a maior versão corrigida', () => {
    const out = dedupeHits([
      hit({ fixedVersion: '3.0.13-1~deb12u1', advisoryId: 'A' }),
      hit({ fixedVersion: '3.0.15-1~deb12u1', advisoryId: 'B' }),
      hit({ fixedVersion: null, advisoryId: 'C' }),
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0]!.advisoryId, 'B');
  });
});
