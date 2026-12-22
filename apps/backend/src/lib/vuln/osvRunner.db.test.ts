/**
 * Integração com Postgres de verdade (rede sempre mockada).
 *
 * Só roda quando `VULN_TEST_DATABASE_URL` aponta pra um banco DESCARTÁVEL
 * com o schema aplicado (`prisma db push`). Sem a variável, é pulado.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { OsvVulnRaw } from '@/lib/vuln/osvClient';
import { jsonResponse, loadFixture, mockFetch, type RecordedRequest } from '@/lib/vuln/testUtil';

const dbUrl = process.env.VULN_TEST_DATABASE_URL;
const vulns = loadFixture<Record<string, OsvVulnRaw>>('osv-vulns.json');

const HOSTNAME = 'db-interno-financeiro-42';
const LABEL = 'Rotulo Secreto Do Servidor';

function osvApi(req: RecordedRequest): Response {
  if (req.url.endsWith('/v1/querybatch')) {
    const body = JSON.parse(req.body!) as { queries: Array<{ package: { name: string } }> };
    return jsonResponse({
      results: body.queries.map((q) =>
        q.package.name === 'openssl'
          ? { vulns: [{ id: 'DEBIAN-CVE-2023-5678', modified: '2024-06-01T00:00:00Z' }] }
          : {},
      ),
    });
  }
  const id = decodeURIComponent(req.url.split('/v1/vulns/')[1] ?? '');
  return vulns[id] ? jsonResponse(vulns[id]) : jsonResponse({ code: 5 }, 404);
}

describe('OSV de ponta a ponta no banco', { skip: !dbUrl }, () => {
  let workspaceId = 0;
  let serverId = 0;
  let publicId = '';
  let agentToken = '';

  before(async () => {
    process.env.DATABASE_URL = dbUrl;
    const { prisma } = await import('@/lib/prisma');
    const suffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const ws = await prisma.workspace.create({
      data: { name: 'vuln-test', slug: `vuln-test-${suffix}` },
    });
    workspaceId = ws.id;
    agentToken = `agent-token-${suffix}`;
    const server = await prisma.server.create({
      data: { workspaceId, label: LABEL, hostname: HOSTNAME, agentToken },
    });
    serverId = server.id;
    publicId = server.publicId;
    await prisma.osvQueryCache.deleteMany({ where: { ecosystem: 'Debian:12' } });
    await prisma.osvVuln.deleteMany({ where: { osvId: 'DEBIAN-CVE-2023-5678' } });
  });

  after(async () => {
    if (!workspaceId) return;
    const { prisma } = await import('@/lib/prisma');
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it('inventário → OSV → achado; junta com o matcher de advisories; resolve ao atualizar', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { storeInventory } = await import('@/lib/vuln/inventory');
    const { runOsvForServer } = await import('@/lib/vuln/osvRunner');
    const { applyHits } = await import('@/lib/vuln/findingStore');

    const payload = {
      hash: 'b'.repeat(64),
      manager: 'dpkg' as const,
      osId: 'debian',
      osVersionId: '12',
      osPrettyName: 'Debian GNU/Linux 12 (bookworm)',
      packages: [
        ['libssl3', '3.0.11-1~deb12u2', 'amd64', 'openssl', ''],
        ['openssl', '3.0.11-1~deb12u2', 'amd64', '', ''],
        ['bash', '5.2.15-2+b7', 'amd64', '', '5.2.15-2'],
      ],
    };
    const stored = await storeInventory(serverId, payload);
    assert.deepEqual(stored, { changed: true, packageCount: 3 });
    assert.equal((await storeInventory(serverId, payload)).changed, false);

    // 1ª checagem: abre um achado por binário, marcado com a fonte.
    const mock = mockFetch(osvApi);
    try {
      const first = await runOsvForServer(serverId);
      assert.equal(first.opened, 2);
      const rows = await prisma.securityFinding.findMany({ where: { serverId }, orderBy: { packageName: 'asc' } });
      assert.deepEqual(
        rows.map((r) => [r.cveId, r.packageName, r.fixedVersion, r.status, r.sources, r.severity]),
        [
          ['CVE-2023-5678', 'libssl3', '3.0.13-1~deb12u1', 'open', ['osv'], 'medium'],
          ['CVE-2023-5678', 'openssl', '3.0.13-1~deb12u1', 'open', ['osv'], 'medium'],
        ],
      );

      // Nada que identifique o servidor saiu pra rede.
      assert.ok(mock.requests.length >= 2);
      const sent = mock.requests
        .map((r) => `${r.url}\n${r.body ?? ''}\n${JSON.stringify(r.headers)}`)
        .join('\n');
      for (const secret of [HOSTNAME, LABEL, publicId, agentToken, 'vuln-test', payload.hash]) {
        assert.ok(!sent.includes(secret), `identificador vazou: ${secret}`);
      }
      assert.doesNotMatch(sent, /"(server|serverId|hostname|host|ip|label|workspace)"/i);

      // 2ª checagem: tudo do cache, nenhuma chamada nova, nenhum achado duplicado.
      const callsBefore = mock.requests.length;
      const second = await runOsvForServer(serverId);
      assert.equal(mock.requests.length, callsBefore);
      assert.equal(second.opened, 0);
      assert.equal(second.stats.cacheHits, 2);
      assert.equal(await prisma.securityFinding.count({ where: { serverId } }), 2);

      // O matcher de advisories confirma o mesmo CVE+pacote: mesma linha, duas fontes.
      await applyHits(serverId, 'distro', [
        {
          cveId: 'CVE-2023-5678',
          packageName: 'openssl',
          installedVersion: '3.0.11-1~deb12u2',
          fixedVersion: '3.0.13-1~deb12u1',
          severity: null,
          cvss3Score: null,
          advisorySource: 'debian',
          advisoryId: 'DSA-5764-1',
        },
      ]);
      assert.equal(await prisma.securityFinding.count({ where: { serverId } }), 2);
      const merged = await prisma.securityFinding.findFirstOrThrow({
        where: { serverId, packageName: 'openssl' },
      });
      assert.deepEqual(merged.sources, ['distro', 'osv']);
      assert.equal(merged.advisoryId, 'DSA-5764-1');

      // Pacote atualizado: o OSV sai; "openssl" segue aberto pela distro, "libssl3" resolve.
      await storeInventory(serverId, {
        ...payload,
        hash: 'c'.repeat(64),
        packages: [
          ['libssl3', '3.0.13-1~deb12u1', 'amd64', 'openssl', ''],
          ['openssl', '3.0.13-1~deb12u1', 'amd64', '', ''],
        ],
      });
      const third = await runOsvForServer(serverId);
      assert.equal(third.resolved, 1);
      const after = await prisma.securityFinding.findMany({ where: { serverId }, orderBy: { packageName: 'asc' } });
      assert.deepEqual(
        after.map((r) => [r.packageName, r.status, r.sources]),
        [
          ['libssl3', 'resolved', []],
          ['openssl', 'open', ['distro']],
        ],
      );
    } finally {
      mock.restore();
    }
  });
});
