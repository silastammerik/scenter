/**
 * Aba "Atualizações" do ServerDetail — lista pacotes do sistema com
 * update disponível (apt, dnf, yum, zypper conforme distro). Mostra
 * KPIs (pendentes / security) + tabela filtrada/ordenada (security
 * primeiro, depois alfabético).
 *
 * Ações:
 *   - "Atualizar lista" → enfileira `package_updates_refresh` no agent,
 *     espera o próximo heartbeat (~90s) e refetcha.
 *   - "Aplicar N updates" → tarefa `package_apply_updates` com confirmação
 *     dupla (digitar APLICAR) e streaming do output via TerminalModal.
 */

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDateTime } from '@/lib/intl';
import type { PackageUpdate, PackageUpdatesReport } from '@repo/types';
import { api } from '@/lib/api';
import { Badge, Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { Modal } from '@/components/Modal';
import { TerminalModal } from '@/components/TerminalModal';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { fmtKB } from '@/lib/format';

export function ServerUpdatesTab({ serverId }: { serverId: string }) {
  const { t: tk } = useTranslation('server', { keyPrefix: 'updates_tab' });
  // Detalhes de segurança (quais updates são de segurança, KPI, badge,
  // destaque) só pra quem tem security.read (Pro+). Free vê só a lista +
  // a contagem de pendentes, sem rótulos de segurança.
  const { has } = useEntitlements();
  const showSecurity = has('security.read');
  // Aplicar updates pelo sCenter exige plano pago (mesma feature que o backend
  // cobra em package_apply_*). Free vê os updates mas não aplica.
  const canApply = has('agent.shell');
  const [report, setReport] = useState<PackageUpdatesReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Estado do "aplicar updates" — destrutivo, com confirm dupla.
  const [applyOpen, setApplyOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyConfirmText, setApplyConfirmText] = useState('');
  // Aplicar UM pacote pontual (fecha um CVE específico) — confirm leve.
  const [applyOneTarget, setApplyOneTarget] = useState<PackageUpdate | null>(null);
  // Log streaming durante a execução (atualizado por polling da task).
  const [applyLog, setApplyLog] = useState('');
  const [applyResult, setApplyResult] = useState<{
    ok: boolean;
    exitCode: number;
    head: string;
    tail: string;
    manager: string;
    log: string;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getPackageUpdates(serverId);
      setReport(r.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setError(null);
    const prevCollectedAt = report?.collectedAt ?? null;
    try {
      // Dispara a task que força refresh + invalida o cache do probe pra o
      // próximo tick rodar mesmo dentro da janela de 1h.
      const task = await api.enqueueTask(serverId, { tool: 'package_updates_refresh' });
      // Espera a task terminar (refresh dos metadados pode levar até ~60s).
      const taskDeadline = Date.now() + 75_000;
      let t = task;
      while (
        t.status !== 'done' &&
        t.status !== 'failed' &&
        t.status !== 'expired' &&
        Date.now() < taskDeadline
      ) {
        await new Promise((r) => setTimeout(r, 1500));
        t = await api.getTask(serverId, task.id);
      }
      if (t.status !== 'done' || !t.ok) {
        const out = t.output as { error?: unknown } | null;
        throw new Error(t.error ?? (out?.error ? String(out.error) : tk('errors.refresh_failed')));
      }
      // Agora aguarda o próximo heartbeat trazer o packageUpdatesJson novo.
      // O agent invalidou o cache (pkg_ts), então no próximo tick (≤60s) ele
      // emite a lista atualizada. Faço polling de ~90s.
      const pollDeadline = Date.now() + 90_000;
      while (Date.now() < pollDeadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const r = await api.getPackageUpdates(serverId);
        if (r.report && r.report.collectedAt !== prevCollectedAt) {
          setReport(r.report);
          return;
        }
      }
      // Timeout: relê uma última vez, sem garantia que veio o novo.
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  /**
   * Executa uma task de apply (`package_apply_updates` = todas, ou
   * `package_apply_one` = um pacote pontual pra fechar um CVE específico). A
   * task pode demorar minutos — polling com timeout generoso (30min), output
   * streamado no TerminalModal, e refresh automático da lista no fim.
   */
  const runApplyTask = async (
    tool: 'package_apply_updates' | 'package_apply_one',
    params?: Record<string, unknown>,
  ) => {
    if (applying) return;
    setApplying(true);
    setApplyResult(null);
    setApplyLog('');
    setError(null);
    try {
      const task = await api.enqueueTask(serverId, { tool, params });
      const deadline = Date.now() + 30 * 60_000; // 30min
      let t = task;
      // Polling rápido (1.5s) pra capturar chunks de log enquanto a task roda.
      // Agent posta deltas a cada 1.5s no /tasks/:id/append.
      while (
        t.status !== 'done' &&
        t.status !== 'failed' &&
        t.status !== 'expired' &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 1500));
        t = await api.getTask(serverId, task.id);
        if (t.outputLog != null) setApplyLog(t.outputLog);
      }
      if (t.status !== 'done') {
        throw new Error(t.error ?? tk('errors.task_ended_with', { status: t.status }));
      }
      const out = (t.output ?? {}) as {
        ok?: boolean;
        exitCode?: number;
        manager?: string;
        head?: string;
        tail?: string;
        error?: string;
      };
      if (out.error) throw new Error(out.error);
      setApplyResult({
        ok: !!out.ok,
        exitCode: out.exitCode ?? -1,
        manager: out.manager ?? '?',
        head: out.head ?? '',
        tail: out.tail ?? '',
        log: t.outputLog ?? '',
      });
      // Refresh em background pra atualizar a lista.
      void (async () => {
        await new Promise((r) => setTimeout(r, 4000));
        await load();
      })();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const applyUpdates = () => runApplyTask('package_apply_updates');
  const applyOne = (name: string) => runApplyTask('package_apply_one', { name });

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{tk('loading')}</div>;
  }

  if (!report) {
    return (
      <div className="p-5 max-w-3xl">
        <Card className="p-5 text-[13px] text-zinc-300 space-y-3">
          <div className="font-medium text-zinc-100 text-[14px]">{tk('empty_title')}</div>
          <div className="text-zinc-500 text-[12.5px]">{tk('empty_body')}</div>
          <div className="flex items-center gap-3">
            <Btn variant="primary" size="sm" onClick={() => void refresh()} disabled={refreshing}>
              <I.Refresh size={11} /> {refreshing ? tk('refreshing_short') : tk('refresh_now')}
            </Btn>
            <Btn variant="ghost" size="sm" onClick={() => void load()}>
              {tk('reload')}
            </Btn>
          </div>
          {error && <div className="text-rose-300 font-mono text-[11.5px]">{error}</div>}
        </Card>
      </div>
    );
  }

  // Windows Update: `name` é o KB (ou o UpdateID) e o título vem em `title`.
  const isWindows = report.manager === 'windows-update';
  const securityCount = report.updates.filter((u) => u.security).length;
  const filtered = report.updates.filter((u) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return (
      u.name.toLowerCase().includes(q) ||
      (u.title ?? '').toLowerCase().includes(q) ||
      (u.repo ?? '').toLowerCase().includes(q) ||
      u.available.toLowerCase().includes(q)
    );
  });
  // Ordenação: security primeiro (só quando os detalhes de segurança são
  // visíveis), depois alfabético por nome. No Free, alfabético puro pra não
  // revelar quais updates são de segurança pela ordem.
  const sorted = [...filtered].sort((a, b) => {
    if (showSecurity && a.security !== b.security) return a.security ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return (
    <div className="p-5 max-w-5xl space-y-4">
      <div className="flex items-baseline justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-[18px] font-medium tracking-tight">{tk('title')}</h2>
          <p className="text-[12px] text-zinc-500 mt-0.5 font-mono">
            {report.manager}
            {report.distro ? ` · ${report.distro}` : ''}
            {' · '}
            {tk('header_meta_collected', { datetime: fmtDateTime(report.collectedAt) })}
            {report.lastRefreshedAt && (
              <>
                {' · '}
                {tk('header_meta_refresh', { datetime: fmtDateTime(report.lastRefreshedAt) })}
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn variant="outline" size="sm" onClick={() => void refresh()} disabled={refreshing || applying}>
            <I.Refresh size={11} /> {refreshing ? tk('refreshing') : tk('refresh_list')}
          </Btn>
          {canApply && report.updates.length > 0 && (
            <Btn
              variant="primary"
              size="sm"
              onClick={() => {
                setApplyConfirmText('');
                setApplyOpen(true);
              }}
              disabled={refreshing || applying}
            >
              {applying ? tk('applying') : tk('apply_n', { count: report.updates.length })}
            </Btn>
          )}
          {!canApply && report.updates.length > 0 && (
            <span className="text-[11.5px] text-zinc-500">{tk('apply_paid_only')}</span>
          )}
        </div>
      </div>

      {report.error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {report.error}
        </div>
      )}

      <div className={`grid ${showSecurity ? 'grid-cols-2' : 'grid-cols-1'} gap-2 max-w-md`}>
        <div className="rounded-md border hairline bg-white/[.02] px-3 py-2">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-400">{tk('kpi_pending')}</div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-zinc-100">
            {report.updates.length}
          </div>
        </div>
        {showSecurity && (
          <div
            className={`rounded-md border px-3 py-2 ${
              securityCount > 0
                ? 'border-rose-500/30 bg-rose-500/10'
                : 'border-emerald-500/30 bg-emerald-500/10'
            }`}
          >
            <div className="text-[10.5px] uppercase tracking-wider text-zinc-400">{tk('kpi_security')}</div>
            <div
              className={`text-[22px] font-semibold tabnum mt-0.5 ${
                securityCount > 0 ? 'text-rose-200' : 'text-emerald-200'
              }`}
            >
              {securityCount}
            </div>
          </div>
        )}
      </div>

      {report.updates.length === 0 ? (
        <Card className="p-5 text-center text-zinc-300 text-[13px]">
          {tk('all_up_to_date')}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center justify-between gap-3 border-b hairline">
            <div className="flex items-center gap-3">
              <h3 className="text-[14px] font-medium">{tk('packages_title')}</h3>
              <Badge tone="neutral" mono>
                {filtered.length}
              </Badge>
            </div>
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={tk('filter_placeholder')}
              className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-64"
            />
          </div>
          <div className="overflow-auto max-h-[640px] nice-scroll">
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
                <tr>
                  <th className="text-left font-medium px-3 py-2 border-b hairline w-16"></th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{tk(isWindows ? 'table_update' : 'table_package')}</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{tk(isWindows ? 'table_severity' : 'table_current')}</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{tk(isWindows ? 'table_title' : 'table_available')}</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{tk(isWindows ? 'table_category' : 'table_repo')}</th>
                  <th className="text-right font-medium px-3 py-2 border-b hairline w-24"></th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((u) => (
                  <PackageUpdateRow
                    key={u.name}
                    pkg={u}
                    windows={isWindows}
                    showSecurity={showSecurity}
                    disabled={applying || refreshing}
                    onApply={canApply ? () => setApplyOneTarget(u) : undefined}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="text-[11px] text-zinc-500 font-mono">
        {tk(isWindows ? 'footer_windows' : 'footer')}
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {/* Modal de confirmação — exige digitar APLICAR pra ativar o botão. */}
      {applyOpen && !applying && !applyResult && (
        <Modal onClose={() => setApplyOpen(false)} title={tk('modal_title')}>
          <div className="space-y-3 text-[13px]">
            <p
              className="text-zinc-200"
              dangerouslySetInnerHTML={{
                __html: tk('modal_body', {
                  count: report.updates.length,
                  manager: report.manager,
                }),
              }}
            />
            <div
              className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200"
              dangerouslySetInnerHTML={{
                __html: tk(isWindows ? 'modal_warning_windows_html' : 'modal_warning_html'),
              }}
            />
            <div>
              <label
                className="text-[11.5px] text-zinc-400 font-mono block mb-1"
                dangerouslySetInnerHTML={{ __html: tk('modal_confirm_prompt_html') }}
              />
              <input
                type="text"
                value={applyConfirmText}
                onChange={(e) => setApplyConfirmText(e.target.value)}
                placeholder={tk('modal_confirm_word')}
                className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Btn variant="ghost" size="md" onClick={() => setApplyOpen(false)}>
                {tk('modal_cancel')}
              </Btn>
              <Btn
                variant="primary"
                size="md"
                disabled={applyConfirmText.trim().toUpperCase() !== tk('modal_confirm_word').toUpperCase()}
                onClick={() => {
                  setApplyOpen(false);
                  void applyUpdates();
                }}
              >
                {tk('modal_apply_now')}
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {/* Confirmação leve pra aplicar UM pacote (fecha um CVE pontual). */}
      {applyOneTarget && !applying && !applyResult && (
        <Modal
          onClose={() => setApplyOneTarget(null)}
          title={tk('apply_one_title', { name: applyOneTarget.name })}
        >
          <div className="space-y-3 text-[13px]">
            <p
              className="text-zinc-200"
              dangerouslySetInnerHTML={{
                __html: tk(isWindows ? 'apply_one_body_windows' : 'apply_one_body', {
                  // Vêm do agent e entram num innerHTML: escapamos aqui.
                  name: escapeHtml(applyOneTarget.name),
                  available: escapeHtml(applyOneTarget.title ?? applyOneTarget.available),
                  manager: report.manager,
                }),
              }}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Btn variant="ghost" size="md" onClick={() => setApplyOneTarget(null)}>
                {tk('modal_cancel')}
              </Btn>
              <Btn
                variant="primary"
                size="md"
                onClick={() => {
                  const name = applyOneTarget.name;
                  setApplyOneTarget(null);
                  void applyOne(name);
                }}
              >
                {tk('modal_apply_now')}
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {/* Terminal ao vivo durante execução + resultado final.
          Mesmo componente; muda só o header e o footer pra refletir estado. */}
      {(applying || applyResult) && (
        <TerminalModal
          title={
            applying
              ? tk('terminal_running_title', { manager: report.manager })
              : applyResult!.ok
                ? tk('terminal_done_ok_title', { manager: applyResult!.manager, exit: applyResult!.exitCode })
                : tk('terminal_done_fail_title', { manager: applyResult!.manager, exit: applyResult!.exitCode })
          }
          running={applying}
          tone={applying ? 'running' : applyResult!.ok ? 'ok' : 'fail'}
          log={applying ? applyLog : applyResult!.log}
          onClose={() => {
            if (applying) return; // não fecha enquanto roda
            setApplyResult(null);
          }}
        />
      )}
    </div>
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function PackageUpdateRow({
  pkg,
  windows = false,
  showSecurity,
  disabled,
  onApply,
}: {
  pkg: PackageUpdate;
  /** Windows Update: colunas viram KB / severidade / título / categoria. */
  windows?: boolean;
  /** Free não vê rótulos de segurança — badge/destaque ficam ocultos. */
  showSecurity: boolean;
  disabled: boolean;
  /** undefined = plano sem permissão de aplicar (Free) → sem botão. */
  onApply?: () => void;
}) {
  const { t: tk } = useTranslation('server', { keyPrefix: 'updates_tab' });
  const isSecurity = showSecurity && pkg.security;
  return (
    <tr className="border-b hairline last:border-b-0 hover:bg-white/[.02] group">
      <td className="px-3 py-2">
        {isSecurity ? (
          <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10.5px] font-mono uppercase tracking-wider border border-rose-500/30 bg-rose-500/10 text-rose-200">
            {tk('row_security_badge')}
          </span>
        ) : (
          <span className="text-zinc-600">·</span>
        )}
      </td>
      <td className="px-3 py-2 font-mono text-zinc-100">{pkg.name}</td>
      <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-500 break-all">
        {windows ? (pkg.severity ?? '—') : (pkg.current ?? '—')}
      </td>
      <td
        className={`px-3 py-2 text-[11.5px] text-zinc-300 ${windows ? 'break-words' : 'font-mono break-all'}`}
      >
        {windows ? (pkg.title ?? pkg.available) : pkg.available}
      </td>
      <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400">
        {pkg.repo ?? '—'}
        {windows && pkg.sizeBytes != null && pkg.sizeBytes > 0 && (
          <span className="text-zinc-500"> · {fmtKB(Math.round(pkg.sizeBytes / 1024))}</span>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        {onApply && (
          <Btn
            variant={isSecurity ? 'primary' : 'outline'}
            size="sm"
            disabled={disabled}
            onClick={onApply}
            title={tk('apply_one_title', { name: pkg.name })}
          >
            {tk('apply_one')}
          </Btn>
        )}
      </td>
    </tr>
  );
}
