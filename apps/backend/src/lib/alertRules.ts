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

export interface RuleViolation {
  ruleId: AlertRuleId;
  severity: AlertSeverity;
  title: string;
  message: string;
  found: string | null;
}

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
}

// ── Util: filesystem principal (igual ao front) ──────────────────────────

function mainFilesystem(fs: ServerFilesystem[]): ServerFilesystem | null {
  if (fs.length === 0) return null;
  const root = fs.find((f) => f.mount === '/');
  if (root && root.totalKB > 0) return root;
  return [...fs].sort((a, b) => b.totalKB - a.totalKB)[0] ?? null;
}

// ── Regras ────────────────────────────────────────────────────────────────

function evaluateDisk(ctx: RuleContext): RuleViolation | null {
  const fs = ctx.snapshot?.filesystems ?? [];
  const main = mainFilesystem(fs);
  if (!main || main.totalKB === 0) return null;
  const pct = Math.round((main.usedKB / main.totalKB) * 100);
  if (pct >= 90) {
    return {
      ruleId: 'disk_critical',
      severity: 'critical',
      title: 'Disco quase cheio',
      message: `O filesystem principal (${main.mount}) está a ${pct}% usado. Limpe arquivos ou expanda o disco antes que serviços parem de escrever.`,
      found: `${pct}% (${main.mount})`,
    };
  }
  if (pct >= 75) {
    return {
      ruleId: 'disk_high',
      severity: 'warning',
      title: 'Disco em uso elevado',
      message: `O filesystem principal (${main.mount}) está a ${pct}% usado.`,
      found: `${pct}% (${main.mount})`,
    };
  }
  return null;
}

function evaluateAgentOffline(ctx: RuleContext): RuleViolation | null {
  if (!ctx.agentInstalled || !ctx.agentLastSeen) return null;
  const elapsedMs = ctx.now.getTime() - ctx.agentLastSeen.getTime();
  const FIVE_MIN = 5 * 60 * 1000;
  if (elapsedMs < FIVE_MIN) return null;
  const minutes = Math.round(elapsedMs / 60_000);
  const label =
    minutes < 60
      ? `há ${minutes} min`
      : minutes < 60 * 24
        ? `há ${Math.round(minutes / 60)} h`
        : `há ${Math.round(minutes / 60 / 24)} dias`;
  return {
    ruleId: 'agent_offline',
    severity: 'critical',
    title: 'Agent offline',
    message: `O agent parou de mandar heartbeat ${label}. Verifique o serviço scenter-tick.timer e a conectividade.`,
    found: label,
  };
}

function evaluateSecurity(ctx: RuleContext): RuleViolation | null {
  const report = ctx.securityReport;
  if (!report) return null;
  const highFails = report.checks.filter((c) => c.severity === 'high' && c.status === 'fail');
  if (highFails.length > 0) {
    return {
      ruleId: 'security_fail',
      severity: 'critical',
      title: 'Falhas críticas de segurança',
      message: `${highFails.length} verificação${highFails.length === 1 ? '' : 'ões'} de segurança alta falhou${
        highFails.length === 1 ? '' : 'ram'
      }: ${highFails.map((c) => c.label).join(', ')}.`,
      found: `${highFails.length} fails`,
    };
  }
  const warns = report.checks.filter(
    (c) => c.status === 'warn' || (c.status === 'fail' && c.severity !== 'high'),
  );
  if (warns.length > 0) {
    return {
      ruleId: 'security_warn',
      severity: 'warning',
      title: 'Avisos de segurança',
      message: `${warns.length} item${warns.length === 1 ? '' : 's'} de segurança precisam de atenção: ${warns
        .map((c) => c.label)
        .join(', ')}.`,
      found: `${warns.length} avisos`,
    };
  }
  return null;
}

function evaluatePackageUpdates(ctx: RuleContext): RuleViolation | null {
  const report = ctx.packageUpdates;
  if (!report) return null;
  const securityPkgs = report.updates.filter((u) => u.security);
  if (securityPkgs.length > 0) {
    return {
      ruleId: 'updates_security',
      severity: 'warning',
      title: 'Atualizações de segurança pendentes',
      message: `${securityPkgs.length} pacote${securityPkgs.length === 1 ? '' : 's'} com correção de segurança aguardando aplicação (${report.manager}).`,
      found: `${securityPkgs.length} sec`,
    };
  }
  return null;
}

function evaluateUpdatesStale(ctx: RuleContext): RuleViolation | null {
  const report = ctx.packageUpdates;
  if (!report || report.updates.length === 0) return null;
  // Se nunca refrescou metadados, não temos âncora confiável — pula.
  if (!report.lastRefreshedAt) return null;
  const refreshed = new Date(report.lastRefreshedAt).getTime();
  // Heurística: se há pacotes pendentes E o refresh é antigo, o servidor
  // está "esquecido". 30 dias é o threshold.
  const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
  const elapsed = ctx.now.getTime() - refreshed;
  if (elapsed < THIRTY_DAYS) return null;
  const days = Math.round(elapsed / (24 * 60 * 60 * 1000));
  return {
    ruleId: 'updates_stale',
    severity: 'info',
    title: 'Servidor sem atualizações há muito tempo',
    message: `${report.updates.length} pacote${
      report.updates.length === 1 ? '' : 's'
    } pendente${report.updates.length === 1 ? '' : 's'} e o último refresh foi há ${days} dias.`,
    found: `${days}d sem update`,
  };
}

function evaluateRam(ctx: RuleContext): RuleViolation | null {
  const s = ctx.snapshot;
  if (!s?.ramTotalKB || !s.ramUsedKB) return null;
  const pct = Math.round((s.ramUsedKB / s.ramTotalKB) * 100);
  if (pct >= 90) {
    return {
      ruleId: 'ram_high',
      severity: 'warning',
      title: 'RAM em uso elevado',
      message: `Memória a ${pct}% — considere investigar processos que consomem muito ou aumentar swap.`,
      found: `${pct}%`,
    };
  }
  return null;
}

function evaluateLoad(ctx: RuleContext): RuleViolation | null {
  const s = ctx.snapshot;
  if (!s?.loadAvg1 || !s.cpuCores || s.cpuCores < 1) return null;
  const ratio = s.loadAvg1 / s.cpuCores;
  if (ratio >= 2) {
    return {
      ruleId: 'load_high',
      severity: 'warning',
      title: 'Carga alta',
      message: `Load 1m de ${s.loadAvg1.toFixed(2)} pra ${s.cpuCores} core${
        s.cpuCores === 1 ? '' : 's'
      } (${ratio.toFixed(1)}× cores). Servidor pode estar saturado.`,
      found: `${s.loadAvg1.toFixed(2)} (${ratio.toFixed(1)}× cores)`,
    };
  }
  return null;
}

const RULES: Array<(ctx: RuleContext) => RuleViolation | null> = [
  evaluateDisk,
  evaluateAgentOffline,
  evaluateSecurity,
  evaluatePackageUpdates,
  evaluateUpdatesStale,
  evaluateRam,
  evaluateLoad,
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
