/**
 * Threshold engine — regras determinísticas que olham o estado mais
 * recente de um servidor e decidem se há alertas pra disparar.
 *
 * Cada regra é uma função pura: recebe um `RuleContext` e retorna uma
 * `RuleViolation | null`. Reconciliation com banco fica fora daqui (em
 * `reconcileAlerts`).
 *
 * Adicionar regra nova: 1) registrar id em `@repo/types.AlertRuleId`,
 * 2) escrever função `evaluate*`, 3) registrar em `RULES`.
 */
import type {
  AlertRuleId,
  AlertSeverity,
  ServerFilesystem,
  ServerSnapshotDTO,
  PackageUpdatesReport,
  SecurityAuditReport,
} from '@repo/types';
import { ALERT_RULE_REGISTRY, resolveRuleParams } from '@/lib/alertRuleRegistry';
import { ref, type StorableText } from '@/lib/storedText';

export interface RuleViolation {
  ruleId: AlertRuleId;
  severity: AlertSeverity;
  title: StorableText;
  message: StorableText;
  found: StorableText;
}

/**
 * Config por regra (workspace-level). Map ruleId → { enabled, params }.
 * Quando uma regra não está no map, vale default do registry
 * (defaultEnabled = true, params = defaults). Carregar via
 * `loadAlertRuleConfigs(workspaceId)` ANTES de chamar evaluateAllRules.
 */
export type AlertRuleConfigsMap = Map<
  AlertRuleId,
  { enabled: boolean; params: Record<string, unknown> | null }
>;

export interface RuleContext {
  /** Snapshot mais recente unificado (mesma forma que o front consome). */
  snapshot: ServerSnapshotDTO | null;
  /** Quando o agent reportou pela última vez (null se nunca instalado). */
  agentLastSeen: Date | null;
  /** Indica se o servidor já tem agent instalado — pra não alertar "offline"
   *  num servidor que nunca esteve online. */
  agentInstalled: boolean;
  securityReport: SecurityAuditReport | null;
  packageUpdates: PackageUpdatesReport | null;
  /** Momento da avaliação. Usado pra "há X min". */
  now: Date;
  /** Overrides do user. Quando null/vazio, todos os params usam defaults. */
  ruleConfigs?: AlertRuleConfigsMap;
  /**
   * Família do sistema. Ausente/null = Linux (comportamento de sempre). No
   * Windows mudam: o disco principal (C: em vez de /) e o texto das regras
   * de agent offline, reboot pendente e atualizações. `load_high` e
   * `cpanel_outdated` não disparam porque o agente Windows não manda
   * load average nem versão de cPanel.
   */
  osFamily?: 'linux' | 'windows' | null;
}

/** Resolve params da regra considerando overrides do workspace + defaults. */
function paramsFor(ctx: RuleContext, ruleId: AlertRuleId): Record<string, number> {
  return resolveRuleParams(ruleId, ctx.ruleConfigs?.get(ruleId)?.params ?? null);
}

/** Indica se a regra está habilitada (override ou default do registry). */
function isEnabled(ctx: RuleContext, ruleId: AlertRuleId): boolean {
  const cfg = ctx.ruleConfigs?.get(ruleId);
  if (cfg) return cfg.enabled;
  return ALERT_RULE_REGISTRY[ruleId]?.defaultEnabled ?? true;
}

// ── Util: filesystem principal (igual ao front) ──────────────────────────

export function mainFilesystem(
  fs: ServerFilesystem[],
  osFamily?: 'linux' | 'windows' | null,
): ServerFilesystem | null {
  if (fs.length === 0) return null;
  // Windows: o volume do sistema é C: (o agente manda a letra, sem barra).
  const rootMount = osFamily === 'windows' ? 'C:' : '/';
  const root = fs.find((f) => f.mount === rootMount);
  if (root && root.totalKB > 0) return root;
  return [...fs].sort((a, b) => b.totalKB - a.totalKB)[0] ?? null;
}

// ── Regras ────────────────────────────────────────────────────────────────

function evaluateDisk(ctx: RuleContext): RuleViolation | null {
  const fs = ctx.snapshot?.filesystems ?? [];
  const main = mainFilesystem(fs, ctx.osFamily);
  if (!main || main.totalKB === 0) return null;
  const pct = Math.round((main.usedKB / main.totalKB) * 100);
  // Crítico é checado ANTES do alto — overlapping intencional. Se o
  // user setou crítico=60 e alto=70 (config inválida), o crítico ganha.
  if (isEnabled(ctx, 'disk_critical')) {
    const crit = paramsFor(ctx, 'disk_critical').thresholdPct;
    if (pct >= crit) {
      return {
        ruleId: 'disk_critical',
        severity: 'critical',
        title: ref('alert.disk_critical.title'),
        message: ref('alert.disk_critical.message', { mount: main.mount, pct, limit: crit }),
        found: `${pct}% (${main.mount})`,
      };
    }
  }
  if (isEnabled(ctx, 'disk_high')) {
    const high = paramsFor(ctx, 'disk_high').thresholdPct;
    if (pct >= high) {
      return {
        ruleId: 'disk_high',
        severity: 'warning',
        title: ref('alert.disk_high.title'),
        message: ref('alert.disk_high.message', { mount: main.mount, pct, limit: high }),
        found: `${pct}% (${main.mount})`,
      };
    }
  }
  return null;
}

/**
 * Outras partições além da principal — `/home`, `/var`, `/data`, etc.
 * Sem essa regra, um servidor com `/` a 40% mas `/home` a 99% passaria
 * batido (a UI até mostra no card, mas o sistema de alerta não dispara
 * notificação por email/Slack).
 *
 * Dispara UMA violação cobrindo a partição mais crítica (não inunda
 * com N alertas — o user resolve, próxima coleta avalia novamente).
 * `ruleId` separado de `disk_critical` pra não colidir no dedup por
 * (server, ruleId).
 */
function evaluateOtherDisks(ctx: RuleContext): RuleViolation | null {
  const fs = ctx.snapshot?.filesystems ?? [];
  const main = mainFilesystem(fs, ctx.osFamily);
  if (!main) return null;
  const others = fs
    .filter((f) => f.mount !== main.mount && f.totalKB > 0)
    .map((f) => ({ mount: f.mount, pct: Math.round((f.usedKB / f.totalKB) * 100) }))
    .sort((a, b) => b.pct - a.pct);
  const worst = others[0];
  if (!worst) return null;
  if (isEnabled(ctx, 'disk_other_critical')) {
    const crit = paramsFor(ctx, 'disk_other_critical').thresholdPct;
    if (worst.pct >= crit) {
      const extras = others.filter((o) => o.pct >= crit).slice(1);
      return {
        ruleId: 'disk_other_critical',
        severity: 'critical',
        title: ref('alert.disk_other_critical.title'),
        message: ref(extras.length > 0 ? 'alert.disk_other_critical.message_also' : 'alert.disk_other_critical.message', {
          mount: worst.mount,
          pct: worst.pct,
          limit: crit,
          also: extras.map((o) => `${o.mount} ${o.pct}%`).join(', '),
          root: ctx.osFamily === 'windows' ? 'C:' : '/',
        }),
        found: `${worst.pct}% (${worst.mount})`,
      };
    }
  }
  if (isEnabled(ctx, 'disk_other_high')) {
    const high = paramsFor(ctx, 'disk_other_high').thresholdPct;
    if (worst.pct >= high) {
      return {
        ruleId: 'disk_other_high',
        severity: 'warning',
        title: ref('alert.disk_other_high.title'),
        message: ref('alert.disk_other_high.message', { mount: worst.mount, pct: worst.pct, limit: high }),
        found: `${worst.pct}% (${worst.mount})`,
      };
    }
  }
  return null;
}

export function evaluateAgentOffline(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'agent_offline')) return null;
  if (!ctx.agentInstalled || !ctx.agentLastSeen) return null;
  const elapsedMs = ctx.now.getTime() - ctx.agentLastSeen.getTime();
  const thresholdMs = paramsFor(ctx, 'agent_offline').thresholdMin * 60 * 1000;
  if (elapsedMs < thresholdMs) return null;
  const minutes = Math.round(elapsedMs / 60_000);
  const ago =
    minutes < 60
      ? ref('ago.minutes', { n: minutes })
      : minutes < 60 * 24
        ? ref('ago.hours', { n: Math.round(minutes / 60) })
        : ref('ago.days', { count: Math.round(minutes / 60 / 24) });
  return {
    ruleId: 'agent_offline',
    severity: 'critical',
    title: ref('alert.agent_offline.title'),
    message: ref(ctx.osFamily === 'windows' ? 'alert.agent_offline.message_windows' : 'alert.agent_offline.message', { ago }),
    found: ago,
  };
}

function evaluateSecurity(ctx: RuleContext): RuleViolation | null {
  const report = ctx.securityReport;
  if (!report) return null;
  if (isEnabled(ctx, 'security_fail')) {
    const highFails = report.checks.filter((c) => c.severity === 'high' && c.status === 'fail');
    if (highFails.length > 0) {
      return {
        ruleId: 'security_fail',
        severity: 'critical',
        title: ref('alert.security_fail.title'),
        message: ref('alert.security_fail.message', {
          count: highFails.length,
          items: highFails.map((c) => c.label).join(', '),
        }),
        found: ref('alert.security_fail.found', { count: highFails.length }),
      };
    }
  }
  if (isEnabled(ctx, 'security_warn')) {
    const warns = report.checks.filter(
      (c) => c.status === 'warn' || (c.status === 'fail' && c.severity !== 'high'),
    );
    if (warns.length > 0) {
      return {
        ruleId: 'security_warn',
        severity: 'warning',
        title: ref('alert.security_warn.title'),
        message: ref('alert.security_warn.message', {
          count: warns.length,
          items: warns.map((c) => c.label).join(', '),
        }),
        found: ref('alert.security_warn.found', { count: warns.length }),
      };
    }
  }
  return null;
}

function evaluatePackageUpdates(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'updates_security')) return null;
  const report = ctx.packageUpdates;
  if (!report) return null;
  const securityPkgs = report.updates.filter((u) => u.security);
  if (securityPkgs.length > 0) {
    return {
      ruleId: 'updates_security',
      severity: 'warning',
      title: ref('alert.updates_security.title'),
      message: report.manager === 'windows-update'
          ? ref('alert.updates_security.message_windows', { count: securityPkgs.length })
          : ref('alert.updates_security.message', { count: securityPkgs.length, manager: report.manager }),
      found: `${securityPkgs.length} sec`,
    };
  }
  return null;
}

function evaluateUpdatesStale(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'updates_stale')) return null;
  const report = ctx.packageUpdates;
  if (!report || report.updates.length === 0) return null;
  if (!report.lastRefreshedAt) return null;
  const refreshed = new Date(report.lastRefreshedAt).getTime();
  const thresholdMs = paramsFor(ctx, 'updates_stale').thresholdDays * 24 * 60 * 60 * 1000;
  const elapsed = ctx.now.getTime() - refreshed;
  if (elapsed < thresholdMs) return null;
  const days = Math.round(elapsed / (24 * 60 * 60 * 1000));
  return {
    ruleId: 'updates_stale',
    severity: 'info',
    title: ref('alert.updates_stale.title'),
    message: ref('alert.updates_stale.message', { count: report.updates.length, days }),
    found: ref('alert.updates_stale.found', { days }),
  };
}

function evaluateRam(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'ram_high')) return null;
  const s = ctx.snapshot;
  if (!s?.ramTotalKB || !s.ramUsedKB) return null;
  const pct = Math.round((s.ramUsedKB / s.ramTotalKB) * 100);
  const threshold = paramsFor(ctx, 'ram_high').thresholdPct;
  if (pct >= threshold) {
    return {
      ruleId: 'ram_high',
      severity: 'warning',
      title: ref('alert.ram_high.title'),
      message: ref('alert.ram_high.message', { pct, limit: threshold }),
      found: `${pct}%`,
    };
  }
  return null;
}

function evaluateRebootRequired(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'reboot_required')) return null;
  const s = ctx.snapshot;
  if (!s || s.rebootRequired !== true) return null;
  const pkgs = s.rebootRequiredPkgs ?? [];
  if (ctx.osFamily === 'windows') {
    // No Windows a lista traz os motivos (Windows Update, Component Based
    // Servicing, troca de arquivos pendente), não nomes de pacote.
    return {
      ruleId: 'reboot_required',
      severity: 'warning',
      title: ref('alert.reboot_required.title'),
      message: pkgs.length > 0
          ? ref('alert.reboot_required.message_windows_why', { items: pkgs.slice(0, 5).join(', ') })
          : ref('alert.reboot_required.message_windows'),
      found: pkgs.length > 0 ? pkgs.slice(0, 3).join(', ').slice(0, 80) : ref('alert.reboot_required.pending'),
    };
  }
  return {
    ruleId: 'reboot_required',
    severity: 'warning',
    title: ref('alert.reboot_required.title'),
    message: pkgs.length > 0
        ? ref('alert.reboot_required.message_pkgs', {
            items: `${pkgs.slice(0, 5).join(', ')}${pkgs.length > 5 ? `, +${pkgs.length - 5}` : ''}`,
          })
        : ref('alert.reboot_required.message'),
    found: pkgs.length > 0 ? `${pkgs.length} pkg` : ref('alert.reboot_required.pending'),
  };
}

function evaluateCpanelOutdated(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'cpanel_outdated')) return null;
  const s = ctx.snapshot;
  if (!s?.cpanelVersion || !s.latestCpanelVersion) return null;
  // `latestCpanelVersion` só vem populado quando há versão patch NOVA dentro
  // do mesmo major — então a presença já significa "outdated".
  return {
    ruleId: 'cpanel_outdated',
    severity: 'info',
    title: ref('alert.cpanel_outdated.title'),
    message: ref('alert.cpanel_outdated.message', { current: s.cpanelVersion, latest: s.latestCpanelVersion }),
    found: `${s.cpanelVersion} → ${s.latestCpanelVersion}`,
  };
}

function evaluateLoad(ctx: RuleContext): RuleViolation | null {
  if (!isEnabled(ctx, 'load_high')) return null;
  const s = ctx.snapshot;
  if (!s?.loadAvg1 || !s.cpuCores || s.cpuCores < 1) return null;
  const ratio = s.loadAvg1 / s.cpuCores;
  const threshold = paramsFor(ctx, 'load_high').thresholdRatio;
  if (ratio >= threshold) {
    return {
      ruleId: 'load_high',
      severity: 'warning',
      title: ref('alert.load_high.title'),
      message: ref('alert.load_high.message', {
        load: s.loadAvg1.toFixed(2),
        count: s.cpuCores,
        ratio: ratio.toFixed(1),
        limit: threshold,
      }),
      found: `${s.loadAvg1.toFixed(2)} (${ratio.toFixed(1)}× cores)`,
    };
  }
  return null;
}

const RULES: Array<(ctx: RuleContext) => RuleViolation | null> = [
  evaluateDisk,
  evaluateOtherDisks,
  evaluateAgentOffline,
  evaluateSecurity,
  evaluatePackageUpdates,
  evaluateUpdatesStale,
  evaluateRam,
  evaluateLoad,
  evaluateRebootRequired,
  evaluateCpanelOutdated,
];

/**
 * Roda todas as regras e devolve as que dispararam. As regras de disco
 * (`disk_critical` vs `disk_high`) são mutuamente exclusivas — só uma
 * volta da função `evaluateDisk`.
 */
export function evaluateAllRules(ctx: RuleContext): RuleViolation[] {
  const out: RuleViolation[] = [];
  for (const fn of RULES) {
    const v = fn(ctx);
    if (v) out.push(v);
  }
  return out;
}

/**
 * Carrega configs de regras com hierarquia:
 *   1. ServerAlertRuleConfig (se serverId fornecido)  ← mais específico
 *   2. AlertRuleConfig       (workspace-level)
 *   3. Registry default      (resolvido depois via isEnabled/paramsFor)
 *
 * Server overrides VENCEM workspace overrides quando ambos existem pra
 * mesma ruleId. Pra herdar do workspace, o user deleta a row de server.
 */
export async function loadAlertRuleConfigs(
  workspaceId: number,
  serverId?: number,
): Promise<AlertRuleConfigsMap> {
  const { prisma } = await import('@/lib/prisma');
  const map: AlertRuleConfigsMap = new Map();
  // Workspace base primeiro
  const workspaceRows = await prisma.alertRuleConfig.findMany({
    where: { workspaceId },
    select: { ruleId: true, enabled: true, paramsJson: true },
  });
  for (const r of workspaceRows) {
    let params: Record<string, unknown> | null = null;
    if (r.paramsJson) {
      try {
        params = JSON.parse(r.paramsJson) as Record<string, unknown>;
      } catch {
        params = null;
      }
    }
    map.set(r.ruleId as AlertRuleId, { enabled: r.enabled, params });
  }
  // Server overrides sobrescrevem (quando aplicável)
  if (serverId !== undefined) {
    const serverRows = await prisma.serverAlertRuleConfig.findMany({
      where: { serverId },
      select: { ruleId: true, enabled: true, paramsJson: true },
    });
    for (const r of serverRows) {
      let params: Record<string, unknown> | null = null;
      if (r.paramsJson) {
        try {
          params = JSON.parse(r.paramsJson) as Record<string, unknown>;
        } catch {
          params = null;
        }
      }
      map.set(r.ruleId as AlertRuleId, { enabled: r.enabled, params });
    }
  }
  return map;
}
