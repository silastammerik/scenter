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

function sameUTCDay(a: Date, b: Date): boolean {
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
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
      select: { id: true, label: true, cveAutoApplyDryRunAt: true },
    });

    const wantKev = severities.includes('critical'); // KEV = sempre crítica.

    for (const srv of servers) {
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

      // ── DRY-RUN na 1ª vez ────────────────────────────────────────────
      if (srv.cveAutoApplyDryRunAt == null) {
        await prisma.server.update({
          where: { id: srv.id },
          data: { cveAutoApplyDryRunAt: now },
        });
        await createActivity({
          workspaceId: ws.id,
          serverId: srv.id,
          kind: 'cve_autoapply_dryrun',
          severity: 'warn',
          title: `Auto-update de CVE: ${packages.length} pacote(s) seriam aplicados`,
          detail: `Simulação (1ª passada). Pacotes: ${packages.join(', ')}. Na próxima janela o sCenter aplica de verdade — desligue a política se não quiser.`,
          data: { packages, dryRun: true },
        });
        dryRun++;
        continue;
      }

      // ── Aplica de verdade — enfileira package_apply_one por pacote ────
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
