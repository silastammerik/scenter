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
// Guarda de scan obsoleto: não auto-aplicar com base num scan de pacotes mais
// velho que isto. Um agente com a probe travada (ex.: pkg_ts congelado) deixaria
// findings "fantasmas" abertos — aplicar em cima disso é re-tentar "nothing to
// do" todo dia. Acima do limite, pula o servidor e sinaliza no feed.
const STALE_SCAN_THRESHOLD_MS = 24 * 60 * 60_000; // 24h
// Anti-spam: só emite Activity de stale/reboot a cada N dias por servidor (o
// engine roda diário; sem isso, polui o feed com a mesma mensagem todo dia).
const NOTICE_DEDUP_MS = 5 * 24 * 60 * 60_000; // 5 dias

/**
 * Pacotes cuja correção só vale após reboot (kernel) ou reinício amplo de
 * serviços (glibc/systemd). Auto-aplicar diariamente é inútil: o scanner
 * continua flagando o kernel em execução até o reboot, então o finding nunca
 * fecha e o engine re-tenta pra sempre. Excluímos do auto-apply e sinalizamos.
 */
function requiresReboot(pkg: string): boolean {
  return /^(kernel($|-)|glibc($|-)|systemd($|-)|linux-image)/.test(pkg);
}

/** Houve uma Activity desse kind pra esse servidor dentro da janela de dedup? */
async function noticedRecently(
  serverId: number,
  kind: string,
  now: Date,
): Promise<boolean> {
  const since = new Date(now.getTime() - NOTICE_DEDUP_MS);
  const prev = await prisma.activity.findFirst({
    where: { serverId, kind, occurredAt: { gte: since } },
    select: { id: true },
  });
  return prev != null;
}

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

/** Cooldown do modo imediato: após um apply REAL, não re-enfileira no mesmo
 *  servidor por 1h — tempo do scan refletir e os findings fecharem. Sem isso, o
 *  heartbeat (frequente) re-aplicaria os mesmos pacotes a cada batida. */
const IMMEDIATE_COOLDOWN_MS = 60 * 60_000;

interface ServerLite {
  id: number;
  label: string;
  agentVersion: string | null;
  cveAutoApplyDryRunAt: Date | null;
}

function parseSeverities(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((s) => VALID_SEVERITIES.includes(s)) : [];
  } catch {
    return [];
  }
}

/** Houve um apply REAL (não simulação) de package_apply_one nesse server desde `since`? */
async function recentRealApply(serverId: number, since: Date): Promise<boolean> {
  const t = await prisma.agentTask.findFirst({
    where: {
      serverId,
      tool: 'package_apply_one',
      createdAt: { gte: since },
      NOT: { paramsJson: { contains: '"simulate":true' } },
    },
    select: { id: true },
  });
  return t != null;
}

/**
 * Processa o auto-apply de UM servidor: gate de versão, guarda de scan obsoleto,
 * seleção de findings no escopo, partição reboot-aware, dry-run-na-1ª-vez e
 * apply real. Reusado pelo engine (janela diária) e pelo heartbeat (imediato).
 * `cooldownMs` (modo imediato) pula o apply REAL se já houve um recente.
 */
export async function processServerAutoApply(opts: {
  workspaceId: number;
  severities: string[];
  server: ServerLite;
  now: Date;
  cooldownMs?: number;
}): Promise<{ applied: number; dryRun: number; tasks: number }> {
  const { workspaceId, severities, server: srv, now, cooldownMs } = opts;
  const none = { applied: 0, dryRun: 0, tasks: 0 };
  if (severities.length === 0) return none;

  // Gate de versão: só agents que entendem `simulate` (senão aplicariam no
  // dry-run). Servidores com agent antigo são pulados até auto-atualizar.
  if (!versionGte(srv.agentVersion, MIN_AGENT_VERSION)) return none;

  // ── Guarda de scan obsoleto (#1) ───────────────────────────────────────
  const lastScan = await prisma.snapshot.findFirst({
    where: { serverId: srv.id, source: 'agent', packageUpdatesJson: { not: null } },
    orderBy: { collectedAt: 'desc' },
    select: { collectedAt: true },
  });
  const scanAgeMs = lastScan ? now.getTime() - lastScan.collectedAt.getTime() : Infinity;
  if (scanAgeMs > STALE_SCAN_THRESHOLD_MS) {
    if (!(await noticedRecently(srv.id, 'cve_autoapply_skipped_stale', now))) {
      const ageTxt = lastScan ? `${Math.round(scanAgeMs / 3_600_000)}h` : 'nunca escaneado';
      await createActivity({
        workspaceId,
        serverId: srv.id,
        kind: 'cve_autoapply_skipped_stale',
        severity: 'warn',
        title: 'Auto-update pausado: scan de pacotes desatualizado',
        detail: `O último scan de pacotes deste servidor é de ${ageTxt} atrás. O sCenter não aplica CVEs com base em dados obsoletos (evita re-tentar updates já aplicados). Verifique o agente — assim que o scan atualizar, o auto-update volta sozinho.`,
        data: { scanAgeMs: Number.isFinite(scanAgeMs) ? scanAgeMs : null },
      });
    }
    return none;
  }

  const wantKev = severities.includes('critical'); // KEV = sempre crítica.
  const findings = await prisma.securityFinding.findMany({
    where: {
      serverId: srv.id,
      status: 'open',
      fixedVersion: { not: null },
      // Achado só do OSV não tem update pendente confirmado pelo
      // gerenciador de pacotes — não entra no auto-update.
      NOT: { sources: { equals: ['osv'] } },
      OR: [{ severity: { in: severities } }, ...(wantKev ? [{ inCisaKev: true }] : [])],
    },
    select: { packageName: true },
  });
  const allPackages = Array.from(
    new Set(findings.map((f) => f.packageName).filter((p): p is string => !!p)),
  );

  // ── Reboot-aware (#3) ──────────────────────────────────────────────────
  const rebootPackages = allPackages.filter(requiresReboot);
  const packages = allPackages.filter((p) => !requiresReboot(p));

  if (rebootPackages.length > 0 && !(await noticedRecently(srv.id, 'cve_autoapply_reboot_needed', now))) {
    await createActivity({
      workspaceId,
      serverId: srv.id,
      kind: 'cve_autoapply_reboot_needed',
      severity: 'warn',
      title: `${rebootPackages.length} CVE(s) de kernel/sistema exigem reboot`,
      detail: `Estes pacotes só ficam protegidos após reiniciar o servidor, então o sCenter não os aplica automaticamente: ${rebootPackages.join(', ')}. Agende um reboot (ou aplique manualmente na aba Atualizações) pra fechá-los.`,
      data: { packages: rebootPackages, requiresReboot: true },
    });
  }

  if (packages.length === 0) return none;

  // ── DRY-RUN TÉCNICO na 1ª vez ──────────────────────────────────────────
  if (srv.cveAutoApplyDryRunAt == null) {
    await prisma.server.update({
      where: { id: srv.id },
      data: { cveAutoApplyDryRunAt: now },
    });
    for (const pkg of packages) {
      await prisma.agentTask.create({
        data: {
          workspaceId,
          serverId: srv.id,
          tool: 'package_apply_one',
          paramsJson: JSON.stringify({ name: pkg, simulate: true }),
        },
      });
    }
    await createActivity({
      workspaceId,
      serverId: srv.id,
      kind: 'cve_autoapply_dryrun',
      severity: 'warn',
      title: `Auto-update de CVE: dry-run de ${packages.length} pacote(s)`,
      detail: `Simulação técnica (1ª passada) — nada foi alterado. Pacotes: ${packages.join(', ')}. O resultado de cada um aparece no feed; em seguida o sCenter aplica de verdade (revalidando antes). Desligue a política se não quiser.`,
      data: { packages, dryRun: true },
    });
    return { applied: 0, dryRun: 1, tasks: packages.length };
  }

  // ── Cooldown do modo imediato: não re-aplica antes do scan refletir ────
  if (cooldownMs && (await recentRealApply(srv.id, new Date(now.getTime() - cooldownMs)))) {
    return none;
  }

  // ── Aplica de verdade — package_apply_one por pacote. O agent revalida
  // com a simulação ANTES de aplicar e aborta sozinho se falhar. ─────────
  for (const pkg of packages) {
    await prisma.agentTask.create({
      data: {
        workspaceId,
        serverId: srv.id,
        tool: 'package_apply_one',
        paramsJson: JSON.stringify({ name: pkg }),
      },
    });
  }
  await createActivity({
    workspaceId,
    serverId: srv.id,
    kind: 'cve_autoapply_applied',
    severity: 'ok',
    title: `Auto-update de CVE: ${packages.length} pacote(s) aplicado(s)`,
    detail: `Pacotes: ${packages.join(', ')}.`,
    data: { packages },
  });
  return { applied: 1, dryRun: 0, tasks: packages.length };
}

/**
 * Auto-apply IMEDIATO disparado pelo heartbeat após um scan novo. No-op se a
 * política não está habilitada ou não está em modo 'immediate'. Cooldown evita
 * re-aplicar a cada heartbeat antes do scan refletir o resultado.
 */
export async function runImmediateAutoApplyForServer(
  serverId: number,
  now: Date = new Date(),
): Promise<void> {
  const srv = await prisma.server.findUnique({
    where: { id: serverId },
    select: {
      id: true,
      label: true,
      agentVersion: true,
      cveAutoApplyDryRunAt: true,
      cveAutoApplyMode: true,
      osFamily: true,
      workspaceId: true,
      workspace: {
        select: {
          cveAutoApplyEnabled: true,
          cveAutoApplyMode: true,
          cveAutoApplySeverities: true,
          deletedAt: true,
        },
      },
    },
  });
  if (!srv?.workspace || srv.workspace.deletedAt) return;
  // Windows fica fora do auto-apply de CVE: o achado aponta para o sistema
  // inteiro (build), não para um pacote que dê para atualizar sozinho.
  if (srv.osFamily === 'windows') return;
  if (!srv.workspace.cveAutoApplyEnabled) return;
  // Timing efetivo: override do servidor tem precedência sobre o padrão do workspace.
  const effectiveMode = srv.cveAutoApplyMode ?? srv.workspace.cveAutoApplyMode;
  if (effectiveMode !== 'immediate') return;
  const severities = parseSeverities(srv.workspace.cveAutoApplySeverities);
  if (severities.length === 0) return;
  await processServerAutoApply({
    workspaceId: srv.workspaceId,
    severities,
    server: {
      id: srv.id,
      label: srv.label,
      agentVersion: srv.agentVersion,
      cveAutoApplyDryRunAt: srv.cveAutoApplyDryRunAt,
    },
    now,
    cooldownMs: IMMEDIATE_COOLDOWN_MS,
  });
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
      cveAutoApplyMode: true,
    },
  });

  const nowHour = now.getUTCHours();

  for (const ws of workspaces) {
    const severities = parseSeverities(ws.cveAutoApplySeverities);
    if (severities.length === 0) continue;

    const cutoff = new Date(now.getTime() - ONLINE_THRESHOLD_MS);
    const servers = await prisma.server.findMany({
      where: {
        workspaceId: ws.id,
        agentLastSeen: { gte: cutoff },
        // Windows fica fora (ver runImmediateAutoApplyForServer).
        OR: [{ osFamily: null }, { osFamily: { not: 'windows' } }],
      },
      select: {
        id: true,
        label: true,
        agentVersion: true,
        cveAutoApplyDryRunAt: true,
        cveAutoApplyMode: true,
        cveAutoApplyHourUtc: true,
        cveAutoApplyLastRunAt: true,
      },
    });

    for (const srv of servers) {
      // Timing efetivo: override do servidor ?? padrão do workspace.
      const effectiveMode = srv.cveAutoApplyMode ?? ws.cveAutoApplyMode;
      // Imediato é tratado pelo heartbeat (instantâneo). Engine = só janela.
      if (effectiveMode === 'immediate') continue;
      const effectiveHour = srv.cveAutoApplyHourUtc ?? ws.cveAutoApplyHourUtc;
      if (nowHour !== effectiveHour) continue;
      // Dedup diário POR servidor (cada um pode ter hora própria).
      if (srv.cveAutoApplyLastRunAt && sameUTCDay(srv.cveAutoApplyLastRunAt, now)) continue;

      // Marca a rodada do dia ANTES de processar — evita re-disparo por ticks
      // sobrepostos dentro da mesma hora.
      await prisma.server.update({
        where: { id: srv.id },
        data: { cveAutoApplyLastRunAt: now },
      });

      const r = await processServerAutoApply({
        workspaceId: ws.id,
        severities,
        server: srv,
        now,
      });
      applied += r.applied;
      dryRun += r.dryRun;
      tasks += r.tasks;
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
