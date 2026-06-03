/**
 * Página /alerts — visão dedicada do ESTADO ATUAL dos alertas.
 *
 * Diferente do feed de atividades (passado/log): aqui mostra só o que
 * está em aberto AGORA + opção de ver resolvidos recentes pra contexto.
 *
 * Ordenação:
 *   1. Severidade (críticos primeiro)
 *   2. Idade (mais antigos no topo — "esquecidos" sobem pra atenção)
 *
 * Click em uma linha leva pro server detail (a regra que disparou tem
 * link contextual via found/message; resolver requer ação no servidor).
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AlertDTO, AlertRuleId, ServerDTO } from '@repo/types';
import { MONITORING_RULE_IDS } from '@repo/types';
import { Card, StatusDot } from '@/components/ui';
import { formatAge, useAlerts, useNowTick } from '@/hooks/useServers';
import { HelpLink } from '@/components/HelpLink';

// Set pra lookup O(1) durante filtros.
const MONITORING_SET = new Set<AlertRuleId>(MONITORING_RULE_IDS);

function severityRank(sev: AlertDTO['severity']): number {
  if (sev === 'critical') return 0;
  if (sev === 'warning') return 1;
  return 2;
}

/**
 * Prioridade global do alerta. `agent_offline` ganha rank -1 pra ficar
 * SEMPRE acima de outros críticos: servidor sem heartbeat é blind spot
 * total — todos os outros sintomas (disco, RAM, etc.) ficam stale enquanto
 * o agent não reporta, então tratar offline como prioridade máxima.
 */
function alertPriority(a: AlertDTO): number {
  if (a.ruleId === 'agent_offline') return -1;
  return severityRank(a.severity);
}

function severityToDot(sev: AlertDTO['severity']): 'crit' | 'warn' | 'na' {
  if (sev === 'critical') return 'crit';
  if (sev === 'warning') return 'warn';
  return 'na';
}

export function AlertsScreen({ servers }: { servers: ServerDTO[] }) {
  const { t } = useTranslation('dashboard');
  // useAlerts() já filtra só abertos (includeResolved=false hardcoded).
  // Histórico de resolvidos fica acessível via Atividade Recente (kind=
  // alert_resolved). Manter "abertos" como única view aqui mantém o
  // foco da página em "o que precisa ação AGORA".
  const { alerts: allAlerts } = useAlerts();
  // Filtra pra monitoramento básico (recursos + disponibilidade).
  // security_fail/warn vivem na página Hardening; updates_* / reboot
  // vivem no server detail. Manter /alerts só com monitoring evita
  // inundar a tela com hardening que tem lugar próprio.
  const alerts = useMemo(
    () => allAlerts.filter((a) => MONITORING_SET.has(a.ruleId)),
    [allAlerts],
  );
  const now = useNowTick();

  const serverById = useMemo(() => {
    const m = new Map<string, ServerDTO>();
    for (const s of servers) m.set(s.id, s);
    return m;
  }, [servers]);

  const visible = useMemo(() => {
    return [...alerts].sort((a, b) => {
      const pr = alertPriority(a) - alertPriority(b);
      if (pr !== 0) return pr;
      return new Date(a.triggeredAt).getTime() - new Date(b.triggeredAt).getTime();
    });
  }, [alerts]);

  const counts = useMemo(() => {
    const open = alerts.filter((a) => !a.resolvedAt);
    return {
      total: open.length,
      critical: open.filter((a) => a.severity === 'critical').length,
      warning: open.filter((a) => a.severity === 'warning').length,
      info: open.filter((a) => a.severity === 'info').length,
    };
  }, [alerts]);

  const handleRowClick = (a: AlertDTO) => {
    const srv = serverById.get(a.serverId);
    if (srv) {
      window.history.pushState({}, '', `/servers/${srv.id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  return (
    <div className="p-5 max-w-6xl mx-auto w-full space-y-4">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight inline-flex items-center gap-2">
            {t('alerts_page.title')} <HelpLink anchor="alertas" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            <span className="block text-[11.5px] text-zinc-600 mb-0.5">
              {t('alerts_page.subtitle_scope')}
            </span>
            {counts.total === 0 ? (
              <span className="text-emerald-300">{t('alerts_page.subtitle_clear')}</span>
            ) : (
              <>
                {counts.critical > 0 && (
                  <span className="text-rose-300 font-mono">
                    {t('alerts_page.count_crit', { count: counts.critical })}
                  </span>
                )}
                {counts.critical > 0 && counts.warning > 0 && (
                  <span className="text-zinc-600"> · </span>
                )}
                {counts.warning > 0 && (
                  <span className="text-amber-300 font-mono">
                    {t('alerts_page.count_warn', { count: counts.warning })}
                  </span>
                )}
                {counts.info > 0 && (counts.critical > 0 || counts.warning > 0) && (
                  <span className="text-zinc-600"> · </span>
                )}
                {counts.info > 0 && (
                  <span className="text-zinc-400 font-mono">
                    {t('alerts_page.count_info', { count: counts.info })}
                  </span>
                )}
              </>
            )}
          </p>
        </div>
      </div>

      {visible.length === 0 ? (
        <Card className="p-8 text-center">
          <div className="text-[16px] text-emerald-300 mb-1">{t('alerts_page.empty_clear_title')}</div>
          <p className="text-[12.5px] text-zinc-500">{t('alerts_page.empty_clear_body')}</p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-[13px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">{t('alerts_page.col_alert')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">{t('alerts_page.col_server')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">{t('alerts_page.col_found')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">{t('alerts_page.col_age')}</th>
                <th className="text-left font-medium px-3 py-2.5 border-b hairline">{t('alerts_page.col_status')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a) => {
                const triggeredMs = new Date(a.triggeredAt).getTime();
                const ageMs = Date.now() - triggeredMs;
                const isStale = ageMs > 24 * 60 * 60_000;
                const isOffline = a.ruleId === 'agent_offline';
                return (
                  <tr
                    key={a.id}
                    onClick={() => handleRowClick(a)}
                    className={`border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer ${
                      isOffline
                        ? 'bg-rose-500/[.09] border-l-2 border-l-rose-500'
                        : isStale && a.severity === 'critical'
                          ? 'bg-rose-500/[.04]'
                          : ''
                    }`}
                    title={a.message}
                  >
                    <td className="px-3 py-3">
                      <div className="flex items-start gap-2.5">
                        <div className="shrink-0 mt-0.5">
                          <StatusDot
                            kind={severityToDot(a.severity)}
                            pulse={isOffline || (a.severity === 'critical' && isStale)}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span
                              className={`text-[13px] font-medium ${
                                a.severity === 'critical'
                                  ? 'text-rose-200'
                                  : a.severity === 'warning'
                                    ? 'text-amber-200'
                                    : 'text-zinc-200'
                              }`}
                            >
                              {a.title}
                            </span>
                            {isStale && (
                              <span className="text-[10px] font-mono text-rose-400 uppercase tracking-wider">
                                {t('alerts_page.stale_badge')}
                              </span>
                            )}
                          </div>
                          <div className="text-[11.5px] text-zinc-500 leading-snug mt-0.5 line-clamp-2">
                            {a.message}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[12px] text-zinc-300 align-top">
                      {a.serverLabel}
                    </td>
                    <td className="px-3 py-3 font-mono text-[12px] text-zinc-400 align-top">
                      {a.found ?? '—'}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11.5px] text-zinc-500 align-top">
                      {formatAge(triggeredMs, now)}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <span
                        className={`text-[10.5px] font-mono uppercase tracking-wider ${
                          a.severity === 'critical'
                            ? 'text-rose-300'
                            : a.severity === 'warning'
                              ? 'text-amber-300'
                              : 'text-zinc-400'
                        }`}
                      >
                        {t('alerts_page.status_open')}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      <Card className="p-3 text-[11.5px] text-zinc-500 leading-relaxed">
        <div className="flex items-start gap-2">
          <div>
            {t('alerts_page.footer_hint')}
            <button
              type="button"
              onClick={() => {
                window.history.pushState({}, '', '/settings#alerts');
                window.dispatchEvent(new PopStateEvent('popstate'));
              }}
              className="text-[color:var(--accent)] hover:underline ml-1"
            >
              {t('alerts_page.footer_settings_link')}
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
