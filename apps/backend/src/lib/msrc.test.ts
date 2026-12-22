import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  compareWindowsBuilds,
  evaluateWindowsBuild,
  parseCvrfDocument,
  selectMsrcDocuments,
  windowsProductKind,
  windowsReleaseKey,
  type CvrfDocument,
  type MsrcUpdateEntry,
} from './msrc';

// Recortes de respostas reais da API CVRF v3.0 do MSRC (documento de
// novembro/2026 reduzido a 8 CVEs e aos produtos Windows Server + um
// Windows 11; índice reduzido às últimas entradas).
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const doc = JSON.parse(
  readFileSync(join(FIXTURES, 'msrc-cvrf-2026-nov.trimmed.json'), 'utf8'),
) as CvrfDocument;
const index = JSON.parse(readFileSync(join(FIXTURES, 'msrc-updates.trimmed.json'), 'utf8')) as {
  value: MsrcUpdateEntry[];
};

const advisories = parseCvrfDocument(doc);
const byCve = new Map(advisories.map((a) => [a.cveId, a]));

test('compareWindowsBuilds compara build e UBR numericamente', () => {
  assert.equal(compareWindowsBuilds('10.0.20348.5870', '10.0.20348.5870'), 0);
  assert.ok(compareWindowsBuilds('10.0.20348.999', '10.0.20348.5870')! < 0);
  assert.ok(compareWindowsBuilds('10.0.26100.33822', '10.0.26100.9974')! > 0);
  assert.ok(compareWindowsBuilds('10.0.20348.1', '10.0.17763.9999')! > 0);
  assert.equal(compareWindowsBuilds('6.3.9600.23470', '10.0.20348.1'), null);
  assert.equal(compareWindowsBuilds('lixo', '10.0.20348.1'), null);
});

test('windowsProductKind separa servidor, desktop e o resto', () => {
  assert.equal(windowsProductKind('Windows Server 2022 (Server Core installation)'), 'server');
  assert.equal(windowsProductKind('Windows 11 Version 24H2 for x64-based Systems'), 'client');
  assert.equal(windowsProductKind('Windows Admin Center'), null);
  assert.equal(windowsProductKind('Microsoft Office LTSC 2021 for 64-bit editions'), null);
});

test('windowsReleaseKey monta a chave da linha', () => {
  assert.equal(windowsReleaseKey(true, '10.0.20348.2849'), 'server:10.0.20348');
  assert.equal(windowsReleaseKey(false, '10.0.26100.9000'), 'client:10.0.26100');
  assert.equal(windowsReleaseKey(true, '6.3.9600.1'), null);
  assert.equal(windowsReleaseKey(true, null), null);
});

test('parser ignora CVEs sem correção para o Windows', () => {
  // PowerPoint (só Office) e Entra (sem remediação) ficam de fora.
  assert.equal(advisories.length, 6);
  assert.ok(!byCve.has('CVE-2026-109487'));
  assert.ok(!byCve.has('CVE-2026-109469'));
});

test('parser extrai build fixado, KB e severidade por linha', () => {
  const a = byCve.get('CVE-2026-109459')!;
  assert.equal(a.severity, 'critical');
  assert.equal(a.documentId, '2026-Nov');
  assert.equal(a.publishedAt.toISOString().slice(0, 7), '2026-11');
  const s2022 = a.fixed.find((f) => f.release === 'server:10.0.20348')!;
  assert.deepEqual(s2022, {
    release: 'server:10.0.20348',
    name: 'windows',
    version: '10.0.20348.5870',
    kb: 'KB5131090',
  });
  assert.equal(byCve.get('CVE-2026-100223')!.severity, 'high');
});

test('parser não mistura Windows 11 com Windows Server no mesmo build base', () => {
  const a = byCve.get('CVE-2026-109459')!;
  const server = a.fixed.find((f) => f.release === 'server:10.0.26100')!;
  const client = a.fixed.find((f) => f.release === 'client:10.0.26100')!;
  assert.equal(server.version, '10.0.26100.33822');
  assert.equal(server.kb, 'KB5131080');
  assert.equal(server.hotpatch, '10.0.26100.33730');
  assert.equal(server.hotpatchKb, 'KB5131077');
  assert.equal(client.version, '10.0.26100.9974');
  assert.equal(client.hotpatch, '10.0.26100.9911');
});

test('parser descarta a Servicing Stack Update', () => {
  const a = byCve.get('CVE-2026-119831')!;
  const s2016 = a.fixed.find((f) => f.release === 'server:10.0.14393')!;
  assert.equal(s2016.version, '10.0.14393.9688');
  assert.equal(s2016.kb, 'KB5131291');
});

test('parser aceita remediações sem Description', () => {
  const a = byCve.get('CVE-2026-102200')!;
  assert.deepEqual(a.affectedReleases, [
    'client:10.0.26100',
    'server:10.0.17763',
    'server:10.0.20348',
    'server:10.0.26100',
  ]);
});

test('avaliador: servidor atrasado abre todos os CVEs da linha dele', () => {
  const found = evaluateWindowsBuild('server:10.0.20348', '10.0.20348.2849', advisories);
  assert.equal(found.length, 6);
  const critical = found.find((f) => f.cveId === 'CVE-2026-109459')!;
  assert.equal(critical.fixedVersion, '10.0.20348.5870');
  assert.equal(critical.kb, 'KB5131090');
  assert.equal(critical.advisorySeverity, 'critical');
});

test('avaliador: build intermediário só mantém o que veio depois', () => {
  // 5761 = cumulativa de outubro: corrige os CVEs de agosto e outubro.
  const found = evaluateWindowsBuild('server:10.0.20348', '10.0.20348.5761', advisories);
  assert.deepEqual(
    found.map((f) => f.cveId).sort(),
    ['CVE-2026-100223', 'CVE-2026-102200', 'CVE-2026-109459', 'CVE-2026-119831'],
  );
});

test('avaliador: servidor em dia não tem achado', () => {
  assert.equal(evaluateWindowsBuild('server:10.0.20348', '10.0.20348.5870', advisories).length, 0);
  assert.equal(evaluateWindowsBuild('server:10.0.20348', '10.0.20348.6000', advisories).length, 0);
});

test('avaliador: hotpatch conta como corrigido mesmo com build menor', () => {
  const hotpatched = evaluateWindowsBuild('server:10.0.26100', '10.0.26100.33730', advisories);
  assert.deepEqual(hotpatched, []);
  const before = evaluateWindowsBuild('server:10.0.26100', '10.0.26100.33729', advisories);
  assert.ok(before.some((f) => f.cveId === 'CVE-2026-109459'));
});

test('avaliador: linha que o catálogo não cobre não gera achado', () => {
  assert.deepEqual(evaluateWindowsBuild('server:10.0.25398', '10.0.25398.1', advisories), []);
  // Windows 11 não usa a numeração do Server 2025.
  const client = evaluateWindowsBuild('client:10.0.26100', '10.0.26100.9974', advisories);
  assert.deepEqual(client, []);
});

test('selectMsrcDocuments: primeira carga pega a janela, em ordem cronológica', () => {
  const ids = selectMsrcDocuments(index.value, {
    since: null,
    backfillFrom: new Date('2026-10-01T00:00:00Z'),
  });
  assert.deepEqual(ids, ['2026-Oct', '2026-Nov', 'Dec-2026']);
});

test('selectMsrcDocuments: carga incremental pega só o que foi revisado', () => {
  const ids = selectMsrcDocuments(index.value, {
    since: new Date('2026-12-10T00:00:00Z'),
    backfillFrom: new Date('2020-01-01T00:00:00Z'),
  });
  assert.ok(ids.includes('2026-Oct'));
  assert.ok(!ids.includes('Dec-2026'));
});

test('selectMsrcDocuments descarta IDs fora do formato esperado', () => {
  const ids = selectMsrcDocuments(
    [{ ID: '../../x', InitialReleaseDate: '2026-11-10T08:00:00Z', CurrentReleaseDate: null }],
    { since: null, backfillFrom: new Date(0) },
  );
  assert.deepEqual(ids, []);
});
