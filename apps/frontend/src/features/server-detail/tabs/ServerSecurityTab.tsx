/**
 * Aba "Segurança" do ServerDetail — exibe o último relatório do checklist
 * de hardening enviado pelo agent (status pass/fail/warn/unknown por check).
 *
 * Auditoria roda no agent a cada ~10min; aqui apenas refrescamos a leitura
 * do backend. Botão "Forçar re-audit" enfileira `security_refresh` no agent,
 * que apaga o cache local; aguarda o próximo heartbeat (≤60s) trazer o
 * relatório novo via polling do `collectedAt`.
 *
 * Fixes aplicáveis (safeAutomate=true) têm botão de aplicação direto pela UI,
 * abrindo o `SecurityFixTerminalModal` com log em tempo real.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDateTime } from '@/lib/intl';
import type {
  AgentToolName,
  SecurityAuditReport,
  SecurityCheckResult,
  SecurityCheckStatus,
} from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { FeatureLocked } from '@/components/FeatureGate';
import { Modal } from '@/components/Modal';
import { SECURITY_STATUS_STYLES } from '@/lib/securityStyles';
import { detectOsFamily, getFix } from '@/lib/securityFixes';
import { SecurityFixTerminalModal } from '@/features/server-detail/SecurityFixTerminalModal';

export function ServerSecurityTab({
  serverId,
  osRelease,
  isWindows = false,
}: {
  serverId: string;
  /** Vem do snapshot — usado pra renderizar comandos de fix
   *  específicos pra distro (apt vs dnf vs zypper). */
  osRelease?: string | null;
  /** Servidor Windows: checks `win_*`, sem fixes automáticos. */
  isWindows?: boolean;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'security_tab' });
  const { has, loading: entLoading } = useEntitlements();
  const [report, setReport] = useState<SecurityAuditReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getSecurity(serverId);
      setReport(r.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  /**
   * Força re-audit: enfileira a tool `security_refresh` no agent (que
   * apaga o cache local), espera o agent rodar o checklist no próximo
   * heartbeat (≤60s) e refetcha o relatório. Sem isso, clicar
   * "recarregar" só re-buscava o mesmo snapshot.
   */
  const forceRefresh = useCallback(async () => {
    setError(null);
    setRefreshing(true);
    try {
      await api.enqueueTask(serverId, { tool: 'security_refresh' });
      // Agent heartbeat = 60s. Damos 90s de timeout total, polling a
      // cada 5s comparando o `collectedAt` — quando mudar, é o novo audit.
      const baseline = report?.collectedAt ?? null;
      const deadline = Date.now() + 90_000;
      let next: SecurityAuditReport | null = null;
      while (Date.now() < deadline) {
        await new Promise((res) => setTimeout(res, 5_000));
        try {
          const r = await api.getSecurity(serverId);
          if (r.report && r.report.collectedAt !== baseline) {
            next = r.report;
            break;
          }
        } catch {
          /* mantém polling — erro transitório */
        }
      }
      if (next) setReport(next);
      else setError(t('force_audit_timeout'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }, [serverId, report?.collectedAt, t]);

  useEffect(() => {
    if (entLoading) return; // espera entitlements pra não chamar API à toa
    if (!has('security.read')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void load();
  }, [load, has, entLoading]);

  // Sem a feature no plano → estado de upgrade (não chama a API, sem erro cru).
  if (!entLoading && !has('security.read')) {
    return <FeatureLocked feature="security.read" />;
  }

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>;
  }

  if (!report) {
    return (
      <div className="p-5 max-w-3xl">
        <Card className="p-5 text-[13px] text-zinc-300 space-y-3">
          <div className="font-medium text-zinc-100 text-[14px]">{t('empty_title')}</div>
          <div className="text-zinc-500 text-[12.5px]">
            {t(isWindows ? 'empty_body_windows' : 'empty_body')}
          </div>
          <Btn
            variant="ghost"
            size="sm"
            disabled={refreshing}
            onClick={() => void forceRefresh()}
          >
            <I.Refresh size={11} className={refreshing ? 'animate-spin' : ''} />
            {refreshing ? t('force_audit_waiting') : t('force_audit')}
          </Btn>
          {error && (
            <div className="text-rose-300 font-mono text-[11.5px]">{error}</div>
          )}
        </Card>
      </div>
    );
  }

  const counts = report.checks.reduce<Record<SecurityCheckStatus, number>>(
    (acc, c) => {
      acc[c.status] = (acc[c.status] ?? 0) + 1;
      return acc;
    },
    { pass: 0, fail: 0, warn: 0, unknown: 0 },
  );

  const order: SecurityCheckStatus[] = ['fail', 'warn', 'unknown', 'pass'];
  const sorted = [...report.checks].sort(
    (a, b) => order.indexOf(a.status) - order.indexOf(b.status),
  );

  return (
    <div className="p-5 max-w-4xl space-y-4">
      <div className="flex items-baseline justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-[18px] font-medium tracking-tight">{t('title')}</h2>
          <p className="text-[12px] text-zinc-500 mt-0.5 font-mono">
            {t('collected_at', {
              datetime: fmtDateTime(report.collectedAt),
              version: report.version,
            })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {error && (
            <span className="text-rose-300 font-mono text-[10.5px] max-w-[260px] truncate" title={error}>
              {error}
            </span>
          )}
          <Btn
            variant="ghost"
            size="sm"
            disabled={refreshing}
            onClick={() => void forceRefresh()}
            title={t('force_audit_tooltip')}
          >
            <I.Refresh size={11} className={refreshing ? 'animate-spin' : ''} />
            {refreshing ? t('force_audit_waiting') : t('force_audit')}
          </Btn>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <SecurityCountCard status="fail" count={counts.fail} />
        <SecurityCountCard status="warn" count={counts.warn} />
        <SecurityCountCard status="unknown" count={counts.unknown} />
        <SecurityCountCard status="pass" count={counts.pass} />
      </div>

      <Card className="p-0 overflow-hidden">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-zinc-500 border-b hairline">
              <th className="px-3 py-2 w-20">{t('table.status')}</th>
              <th className="px-3 py-2">{t('table.item')}</th>
              <th className="px-3 py-2 w-32">{t('table.found')}</th>
              <th className="px-3 py-2 w-28">{t('table.expected')}</th>
              <th className="px-3 py-2 w-20">{t('table.severity')}</th>
              <th className="px-3 py-2 w-40">{t('table.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <SecurityCheckRow
                key={c.id}
                check={c}
                serverId={serverId}
                osRelease={osRelease ?? null}
                selinux={report.selinux}
                onApplied={() => void load()}
              />
            ))}
          </tbody>
        </table>
      </Card>

      <div className="text-[11px] text-zinc-500 font-mono">
        {t(isWindows ? 'footer_note_windows' : 'footer_note')}
      </div>
    </div>
  );
}

// Exportado pra ser reusado pelo `SecurityScreen` global (página /security).
export function SecurityCountCard({ status, count }: { status: SecurityCheckStatus; count: number }) {
  const { t } = useTranslation('server', { keyPrefix: 'security_tab' });
  const cfg = SECURITY_STATUS_STYLES[status];
  const labelKey =
    status === 'pass'
      ? 'status_pass'
      : status === 'fail'
        ? 'status_fail'
        : status === 'warn'
          ? 'status_warn'
          : 'status_unknown';
  return (
    <div className={`rounded-md border ${cfg.border} ${cfg.bg} px-3 py-2`}>
      <div className="text-[10.5px] uppercase tracking-wider text-zinc-400">{t(labelKey)}</div>
      <div className={`text-[22px] font-semibold tabnum mt-0.5 ${cfg.text}`}>{count}</div>
    </div>
  );
}

function SecurityCheckRow({
  check,
  serverId,
  osRelease,
  selinux,
  onApplied,
}: {
  check: SecurityCheckResult;
  serverId: string;
  osRelease: string | null;
  selinux?: string;
  onApplied: () => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'security_tab' });
  // O agent Windows manda o rótulo em inglês; traduzimos pelo id do check e
  // caímos no rótulo do agent quando o id ainda não tem tradução.
  const label = check.id.startsWith('win_')
    ? t(`windows_checks.${check.id}`, { defaultValue: check.label })
    : check.label;
  const cfg = SECURITY_STATUS_STYLES[check.status];
  const statusLabelKey =
    check.status === 'pass'
      ? 'status_pass'
      : check.status === 'fail'
        ? 'status_fail'
        : check.status === 'warn'
          ? 'status_warn'
          : 'status_unknown';
  const sev =
    check.severity === 'high'
      ? 'text-rose-300'
      : check.severity === 'medium'
      ? 'text-amber-300'
      : 'text-zinc-400';
  const [showCommand, setShowCommand] = useState(false);
  const [applyTask, setApplyTask] = useState<{ id: number; tool: AgentToolName } | null>(null);
  const [applying, setApplying] = useState(false);
  const osFamily = useMemo(() => detectOsFamily(osRelease), [osRelease]);
  const fix = getFix(check.id, osFamily, selinux);
  // Só mostramos ações em checks que precisam de fix (fail/warn).
  const needsFix = check.status === 'fail' || check.status === 'warn';

  const startApply = async () => {
    if (!fix?.tool || applying) return;
    setApplying(true);
    try {
      const task = await api.enqueueTask(serverId, { tool: fix.tool });
      setApplyTask({ id: task.id, tool: fix.tool });
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      <tr className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
        <td className="px-3 py-2.5">
          <span
            className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10.5px] font-mono uppercase tracking-wider border ${cfg.border} ${cfg.bg} ${cfg.text}`}
          >
            {t(statusLabelKey)}
          </span>
        </td>
        <td className="px-3 py-2.5">
          <div className="text-zinc-100">{label}</div>
          {check.detail && (
            <div className="text-[11.5px] text-zinc-500 mt-0.5">{check.detail}</div>
          )}
        </td>
        <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-300 break-all">
          {check.found ?? '—'}
        </td>
        <td className="px-3 py-2.5 font-mono text-[12px] text-zinc-400">
          {check.expected ?? '—'}
        </td>
        <td className={`px-3 py-2.5 font-mono text-[11.5px] uppercase tracking-wider ${sev}`}>
          {check.severity}
        </td>
        <td className="px-3 py-2.5">
          {needsFix && fix && (
            <div className="flex flex-col items-stretch gap-1.5">
              <Btn variant="ghost" size="sm" onClick={() => setShowCommand(true)}>
                <I.Terminal size={11} /> {t('view_command')}
              </Btn>
              {fix.safeAutomate && (
                <Btn
                  variant="outline"
                  size="sm"
                  onClick={() => void startApply()}
                  disabled={applying}
                >
                  <I.Zap size={11} /> {applying ? t('enqueueing') : t('apply_fix')}
                </Btn>
              )}
            </div>
          )}
        </td>
      </tr>
      {showCommand && fix && (
        <Modal title={t('modal_how_to_fix', { check: label })} onClose={() => setShowCommand(false)}>
          <div className="space-y-3">
            {fix.note && (
              <div
                className={`rounded-md border px-3 py-2 text-[12.5px] ${
                  fix.safeAutomate
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                }`}
              >
                {fix.note}
              </div>
            )}
            <div className="rounded-md border hairline bg-[#070709] overflow-hidden">
              <div className="flex items-center justify-between h-9 px-3 border-b hairline bg-white/[.02]">
                <span className="font-mono text-[11px] text-zinc-500">
                  {t('modal_command_for')} <span className="text-zinc-300">{fix.osLabel}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(fix.resolvedCommand)}
                  className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1"
                >
                  <I.Copy size={11} /> {t('modal_copy')}
                </button>
              </div>
              <pre className="px-4 py-3 font-mono text-[12px] text-zinc-200 overflow-x-auto whitespace-pre-wrap">
                {fix.resolvedCommand}
              </pre>
            </div>
            {fix.safeAutomate && (
              <div
                className="text-[11.5px] text-zinc-500"
                dangerouslySetInnerHTML={{ __html: t('modal_safe_hint_html') }}
              />
            )}
          </div>
        </Modal>
      )}
      {applyTask && (
        <SecurityFixTerminalModal
          serverId={serverId}
          taskId={applyTask.id}
          title={t('modal_apply_title', { check: label })}
          onClose={() => {
            setApplyTask(null);
            onApplied();
          }}
        />
      )}
    </>
  );
}
