// cveAutoApplyEngine — Fase 2 do auto-apply de CVEs.
//
// Roda em loop interno (setInterval). Uma vez por dia, na janela de manutenção
// (hora UTC) de cada workspace com a política ligada, aplica automaticamente os
// updates de segurança que fecham CVEs no escopo de severidade configurado.
//
// Segurança:
//   - Só servidores ONLINE (heartbeat recente).
//   - DRY-RUN na 1ª vez por servidor: só registra/notifica o que aplicaria e
//     marca `cveAutoApplyDryRunAt`. Aplica de verdade só da passada seguinte.
//   - Idempotência: `cveAutoApplyLastRunAt` impede rodar 2× no mesmo dia.
//   - Tudo vira Activity (auditoria + feed).
//
// Fonte da verdade pra "o que aplicar": SecurityFinding (CVE × servidor ×
// severidade × pacote × fixedVersion) — o pipeline de matching já existente.

import { prisma } from '@/lib/prisma';
import { createActivity } from '@/lib/activities';

const TICK_INTERVAL_MS = 10 * 60_000; // 10 min — checa a janela
const ONLINE_THRESHOLD_MS = 5 * 60_000; // servidor "online" se heartbeat ≤ 5min
const VALID_SEVERITIES = ['critical', 'high', 'medium', 'low'];
// Versão mínima do agent que entende `simulate` no package_apply_one (dry-run
// técnico). Agents mais antigos APLICARIAM em vez de simular — então o engine
// pula esses servidores até eles auto-atualizarem.
const MIN_AGENT_VERSION = '0.8.0';

function sameUTCDay(a: Date, b: Date): boolean {
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

/** Compara versões dotted numéricas: a >= b ? */
function versionGte(a: string | null | undefined, b: string): boolean {
  if (!a) return false;
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db;
  }
  return true;
}

export async function runCveAutoApplyOnce(
  now: Date = new Date(),
): Promise<{ applied: number; dryRun: number; tasks: number }> {
  let applied = 0;
  let dryRun = 0;
  let tasks = 0;

  const workspaces = await prisma.workspace.findMany({
    where: { cveAutoApplyEnabled: true, deletedAt: null },
    select: {
      id: true,
      cveAutoApplySeverities: true,
      cveAutoApplyHourUtc: true,
      cveAutoApplyLastRunAt: true,
    },
  });

  for (const ws of workspaces) {
    let severities: string[] = [];
    try {
      const parsed = JSON.parse(ws.cveAutoApplySeverities);
      if (Array.isArray(parsed)) severities = parsed.filter((s) => VALID_SEVERITIES.includes(s));
    } catch {
      severities = [];
    }
    if (severities.length === 0) continue;

    // Fora da janela do workspace, ou já rodou hoje → pula.
    if (now.getUTCHours() !== ws.cveAutoApplyHourUtc) continue;
    if (ws.cveAutoApplyLastRunAt && sameUTCDay(ws.cveAutoApplyLastRunAt, now)) continue;

    // Marca a rodada do dia ANTES de processar — evita re-disparo por ticks
    // sobrepostos dentro da mesma hora. (Trade-off: crash no meio = retry só
    // amanhã; aceitável vs risco de aplicar 2×.)
    await prisma.workspace.update({
      where: { id: ws.id },
      data: { cveAutoApplyLastRunAt: now },
    });

    const cutoff = new Date(now.getTime() - ONLINE_THRESHOLD_MS);
    const servers = await prisma.server.findMany({
      where: { workspaceId: ws.id, agentLastSeen: { gte: cutoff } },
      select: { id: true, label: true, agentVersion: true, cveAutoApplyDryRunAt: true },
    });

    const wantKev = severities.includes('critical'); // KEV = sempre crítica.

    for (const srv of servers) {
      // Gate de versão: só agents que entendem `simulate` (senão aplicariam
      // no dry-run). Servidores com agent antigo são pulados até auto-atualizar.
      if (!versionGte(srv.agentVersion, MIN_AGENT_VERSION)) continue;
      const findings = await prisma.securityFinding.findMany({
        where: {
          serverId: srv.id,
          status: 'open',
          fixedVersion: { not: null },
          OR: [
            { severity: { in: severities } },
            ...(wantKev ? [{ inCisaKev: true }] : []),
          ],
        },
        select: { packageName: true },
      });
      const packages = Array.from(
        new Set(findings.map((f) => f.packageName).filter((p): p is string => !!p)),
      );
      if (packages.length === 0) continue;

      // ── DRY-RUN TÉCNICO na 1ª vez ────────────────────────────────────
      // Enfileira o package_apply_one em modo `simulate`: o agent roda
      // apt-get -s / dnf tsflags=test / zypper --dry-run e reporta se aplicaria
      // sem erro — SEM tocar no sistema. O resultado por pacote aparece no feed.
      // Na próxima janela aplica de verdade (e o apply real revalida internamente).
      if (srv.cveAutoApplyDryRunAt == null) {
        await prisma.server.update({
          where: { id: srv.id },
          data: { cveAutoApplyDryRunAt: now },
        });
        for (const pkg of packages) {
          await prisma.agentTask.create({
            data: {
              workspaceId: ws.id,
              serverId: srv.id,
              tool: 'package_apply_one',
              paramsJson: JSON.stringify({ name: pkg, simulate: true }),
            },
          });
          tasks++;
        }
        await createActivity({
          workspaceId: ws.id,
          serverId: srv.id,
          kind: 'cve_autoapply_dryrun',
          severity: 'warn',
          title: `Auto-update de CVE: dry-run de ${packages.length} pacote(s)`,
          detail: `Simulação técnica (1ª passada) — nada foi alterado. Pacotes: ${packages.join(', ')}. O resultado de cada um aparece no feed; na próxima janela o sCenter aplica de verdade (revalidando antes). Desligue a política se não quiser.`,
          data: { packages, dryRun: true },
        });
        dryRun++;
        continue;
      }

      // ── Aplica de verdade — package_apply_one por pacote. O agent revalida
      // com a simulação ANTES de aplicar e aborta sozinho se falhar. ───────
      for (const pkg of packages) {
        await prisma.agentTask.create({
          data: {
            workspaceId: ws.id,
            serverId: srv.id,
            tool: 'package_apply_one',
            paramsJson: JSON.stringify({ name: pkg }),
          },
        });
        tasks++;
      }
      await createActivity({
        workspaceId: ws.id,
        serverId: srv.id,
        kind: 'cve_autoapply_applied',
        severity: 'info',
        title: `Auto-update de CVE: ${packages.length} pacote(s) aplicado(s)`,
        detail: `Pacotes: ${packages.join(', ')}.`,
        data: { packages },
      });
      applied++;
    }
  }

  return { applied, dryRun, tasks };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startCveAutoApplyEngineLoop(): void {
  if (timer) return;
  timer = setInterval(() => {
    runCveAutoApplyOnce().catch((err) =>
      console.error('[cveAutoApply] tick falhou:', (err as Error).message),
    );
  }, TICK_INTERVAL_MS);
  console.log('✓ cve auto-apply engine agendado (janela diária por workspace, UTC)');
}
