// Aba "Auto-update" do ServerDetail — histórico de simulações (dry-run) e
// aplicações de updates de CVE nesse servidor (tasks package_apply_one, tanto
// do engine automático quanto do botão "Aplicar" manual), + resumo da política
// do workspace.

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDateTime } from '@/lib/intl';
import type { AgentTaskDTO } from '@repo/types';
import { api, type CveAutoApplyPolicy } from '@/lib/api';
import { Badge, Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { TerminalModal } from '@/components/TerminalModal';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { FeatureLocked } from '@/components/FeatureGate';
import { ServerTimingCard } from './ServerTimingCard';

interface TaskRow {
  task: AgentTaskDTO;
  pkg: string;
  simulate: boolean;
}

function rowOf(task: AgentTaskDTO): TaskRow {
  const params = (task.params ?? {}) as { name?: string; simulate?: boolean };
  const out = (task.output ?? {}) as { simulated?: boolean };
  return {
    task,
    pkg: typeof params.name === 'string' ? params.name : '—',
    // `simulated` do output é a verdade; cai pro param pedido se ainda não rodou.
    simulate: out.simulated ?? params.simulate === true,
  };
}

export function ServerAutoUpdateTab({ serverId }: { serverId: string }) {
  const { t } = useTranslation('server', { keyPrefix: 'autoupdate_tab' });
  const { has, loading: entLoading } = useEntitlements();
  const [policy, setPolicy] = useState<CveAutoApplyPolicy | null>(null);
  const [tasks, setTasks] = useState<AgentTaskDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [logTask, setLogTask] = useState<AgentTaskDTO | null>(null);

  const load = useCallback(async () => {
    const [pol, ts] = await Promise.all([
      api.getCveAutoApply().catch(() => null),
      api.listTasks(serverId, 'package_apply_one').catch(() => [] as AgentTaskDTO[]),
    ]);
    setPolicy(pol);
    setTasks(ts);
    setLoading(false);
  }, [serverId]);

  useEffect(() => {
    if (entLoading) return;
    if (!has('security.read')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void load();
  }, [load, has, entLoading]);

  // Auto-update (auto-aplicação de correções de CVE) é recurso de plano
  // superior — Free não tem security.read.
  if (!entLoading && !has('security.read')) {
    return <FeatureLocked feature="autoupdate" />;
  }

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>;
  }

  const rows = tasks.map(rowOf);

  const resultBadge = (r: TaskRow) => {
    const s = r.task.status;
    if (s === 'pending' || s === 'claimed') {
      return <Badge tone="neutral" mono>{t('result_running')}</Badge>;
    }
    if (s === 'expired') {
      return <Badge tone="neutral" mono>{t('result_expired')}</Badge>;
    }
    const ok = r.task.ok === true;
    const exit = (r.task.output as { exitCode?: number } | null)?.exitCode;
    if (r.simulate) {
      return ok ? (
        <Badge tone="ok" mono>{t('result_sim_ok')}</Badge>
      ) : (
        <Badge tone="crit" mono>{t('result_sim_fail', { exit: exit ?? '?' })}</Badge>
      );
    }
    return ok ? (
      <Badge tone="ok" mono>{t('result_applied')}</Badge>
    ) : (
      <Badge tone="crit" mono>{t('result_failed', { exit: exit ?? '?' })}</Badge>
    );
  };

  return (
    <div className="p-5 max-w-4xl space-y-4">
      {/* Resumo da política */}
      <Card className="p-4">
        <div className="flex items-start gap-3">
          <I.Shield size={18} className="text-[color:var(--accent)] mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-medium text-zinc-100">{t('policy_title')}</div>
            {policy?.enabled ? (
              <div className="text-[12.5px] text-zinc-400 mt-1 leading-relaxed">
                {t('policy_on', {
                  severities: policy.severities.join(', ') || '—',
                  hour: String(policy.hourUtc).padStart(2, '0'),
                })}
              </div>
            ) : (
              <div className="text-[12.5px] text-zinc-500 mt-1">{t('policy_off')}</div>
            )}
            <a href="/cve-policy" className="inline-block mt-2 text-[12px] text-[color:var(--accent)] hover:underline">
              {t('policy_link')}
            </a>
          </div>
        </div>
      </Card>

      {/* Timing por servidor (override do padrão do workspace) */}
      <ServerTimingCard serverId={serverId} />

      {/* Histórico */}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[14px] font-medium">{t('history_title')}</h3>
        <Btn variant="ghost" size="sm" onClick={() => void load()}>
          <I.Refresh size={12} /> {t('refresh')}
        </Btn>
      </div>

      {rows.length === 0 ? (
        <Card className="p-6 text-center text-[13px] text-zinc-400">{t('empty')}</Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-auto max-h-[560px] nice-scroll">
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
                <tr>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{t('col_when')}</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{t('col_package')}</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{t('col_mode')}</th>
                  <th className="text-left font-medium px-3 py-2 border-b hairline">{t('col_result')}</th>
                  <th className="text-right font-medium px-3 py-2 border-b hairline"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.task.id} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                    <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 whitespace-nowrap">
                      {fmtDateTime(r.task.completedAt ?? r.task.createdAt)}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-100">{r.pkg}</td>
                    <td className="px-3 py-2">
                      <Badge tone={r.simulate ? 'neutral' : 'accent'} mono>
                        {r.simulate ? t('mode_sim') : t('mode_apply')}
                      </Badge>
                    </td>
                    <td className="px-3 py-2">{resultBadge(r)}</td>
                    <td className="px-3 py-2 text-right">
                      {Boolean(r.task.outputLog || r.task.output) && (
                        <Btn variant="ghost" size="sm" onClick={() => setLogTask(r.task)}>
                          {t('view_log')}
                        </Btn>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {logTask && (
        <TerminalModal
          title={t('log_title', { pkg: rowOf(logTask).pkg })}
          running={false}
          tone={logTask.ok ? 'ok' : 'fail'}
          log={
            logTask.outputLog ||
            (() => {
              const o = logTask.output as { head?: string; tail?: string } | null;
              return [o?.head, o?.tail].filter(Boolean).join('\n…\n');
            })()
          }
          onClose={() => setLogTask(null)}
        />
      )}
    </div>
  );
}
