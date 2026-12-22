// SecurityScreen — visão consolidada de hardening cruzando o último audit
// de cada servidor.
//
// Faz N fetches paralelos a /api/servers/:id/security e agrega:
//   • contagem total de fail/warn/unknown/pass
//   • ranking de checks mais recorrentes (mesmo problema em vários hosts)
//   • tabela por servidor com score, idade do audit e click pra detalhar
//
// Recarrega quando o usuário pede (botão) ou quando a lista de servidores
// muda. Não escuta SSE direto — auditoria roda a cada ~10min no agent;
// abrir a página e clicar "recarregar" é suficiente.
//
// Extraído de pages/Dashboard.tsx no slice #15. Sem mudanças de comportamento.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { securityCheckLabel } from '@/lib/securityCheckLabel';
import type { SecurityAuditReport, SecurityCheckStatus, ServerDTO } from '@repo/types';
import { I } from '@/components/icons';
import { Btn, Card } from '@/components/ui';
import { HelpLink } from '@/components/HelpLink';
import { SecurityCountCard } from '@/features/server-detail/tabs/ServerSecurityTab';
import { formatAge, useNowTick } from '@/hooks/useServers';
import { api } from '@/lib/api';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { SecurityTeaser } from '@/features/security/SecurityTeaser';

type ServerSecurityState = {
  loading: boolean;
  report: SecurityAuditReport | null;
  error: string | null;
};

export function SecurityScreen({
  servers,
  onOpenServer,
}: {
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
}) {
  const { t } = useTranslation('hubs', { keyPrefix: 'hardening' });
  const { has, loading: entLoading } = useEntitlements();
  const now = useNowTick();
  const [byServer, setByServer] = useState<Record<string, ServerSecurityState>>({});
  const [loadingAll, setLoadingAll] = useState(false);

  // Chave estável: só os IDs ordenados. `servers` ganha nova referência a
  // cada `snapshot:created` (heartbeat de qualquer servidor) — se a gente
  // dependesse do array inteiro, a tela inteira piscava em loop. O audit
  // de segurança não muda com cpu/ram, só com nova lista de servidores ou
  // refresh manual.
  const serverIdsKey = useMemo(() => servers.map((s) => s.id).sort().join(','), [servers]);
  // Ref pra acessar a lista mais nova dentro do load sem invalidar a key.
  const serversRef = useRef(servers);
  useEffect(() => {
    serversRef.current = servers;
  }, [servers]);

  const load = useCallback(async () => {
    const list = serversRef.current;
    setLoadingAll(true);
    const init: Record<string, ServerSecurityState> = {};
    for (const s of list) {
      init[s.id] = { loading: true, report: null, error: null };
    }
    setByServer(init);
    await Promise.all(
      list.map(async (s) => {
        try {
          const r = await api.getSecurity(s.id);
          setByServer((prev) => ({
            ...prev,
            [s.id]: { loading: false, report: r.report, error: null },
          }));
        } catch (err) {
          setByServer((prev) => ({
            ...prev,
            [s.id]: {
              loading: false,
              report: null,
              error: err instanceof Error ? err.message : String(err),
            },
          }));
        }
      }),
    );
    setLoadingAll(false);
  }, []);

  useEffect(() => {
    if (!serverIdsKey) return;
    if (entLoading || !has('security.read')) return; // sem feature → não busca
    void load();
  }, [serverIdsKey, load, has, entLoading]);

  // Agregações
  const aggregated = useMemo(() => {
    let fail = 0;
    let warn = 0;
    let unknown = 0;
    let pass = 0;
    let serversWithReport = 0;
    let serversWithFail = 0;
    let serversWithWarn = 0;
    // Recorrência: por check.id → quantos servidores falharam/avisaram
    const byCheck = new Map<
      string,
      { id: string; label: string; severity: string; fail: number; warn: number }
    >();
    for (const s of servers) {
      const st = byServer[s.id];
      if (!st?.report) continue;
      serversWithReport++;
      let hasFail = false;
      let hasWarn = false;
      for (const c of st.report.checks) {
        if (c.status === 'fail') fail++;
        else if (c.status === 'warn') warn++;
        else if (c.status === 'unknown') unknown++;
        else if (c.status === 'pass') pass++;
        if (c.status === 'fail' || c.status === 'warn') {
          if (c.status === 'fail') hasFail = true;
          else hasWarn = true;
          const prev = byCheck.get(c.id) ?? {
            id: c.id,
            label: c.label,
            severity: c.severity,
            fail: 0,
            warn: 0,
          };
          if (c.status === 'fail') prev.fail++;
          else prev.warn++;
          byCheck.set(c.id, prev);
        }
      }
      if (hasFail) serversWithFail++;
      else if (hasWarn) serversWithWarn++;
    }
    const topChecks = [...byCheck.values()].sort(
      (a, b) => b.fail * 10 + b.warn - (a.fail * 10 + a.warn),
    );
    return {
      fail,
      warn,
      unknown,
      pass,
      serversWithReport,
      serversWithFail,
      serversWithWarn,
      topChecks,
    };
  }, [servers, byServer]);

  // Linha por servidor — ordenada: fail > warn > sem audit > ok
  const rows = useMemo(() => {
    return [...servers]
      .map((s) => {
        const st = byServer[s.id] ?? { loading: true, report: null, error: null };
        const r = st.report;
        const counts = r
          ? r.checks.reduce<Record<SecurityCheckStatus, number>>(
              (acc, c) => {
                acc[c.status] = (acc[c.status] ?? 0) + 1;
                return acc;
              },
              { pass: 0, fail: 0, warn: 0, unknown: 0 },
            )
          : null;
        const total = r ? r.checks.length : 0;
        const score = r && total > 0 ? Math.round((counts!.pass / total) * 100) : null;
        const tier =
          counts == null
            ? 'na'
            : counts.fail > 0
              ? 'fail'
              : counts.warn > 0
                ? 'warn'
                : 'ok';
        return { server: s, state: st, counts, total, score, tier };
      })
      .sort((a, b) => {
        const rank = { fail: 0, warn: 1, na: 2, ok: 3 } as Record<string, number>;
        return rank[a.tier] - rank[b.tier];
      });
  }, [servers, byServer]);

  // Sem a feature no plano → teaser de upgrade com a contagem de
  // vulnerabilidades (sem disparar os fetches gated por servidor).
  if (!entLoading && !has('security.read')) {
    return <SecurityTeaser />;
  }

  return (
    <div className="grid grid-cols-12 gap-4 p-5 nice-scroll">
      <div className="col-span-12 flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight inline-flex items-center gap-2">
            {t('title')} <HelpLink anchor="hardening" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">{t('subtitle')}</p>
        </div>
        <div className="flex gap-2">
          <Btn variant="outline" size="md" onClick={() => void load()}>
            <I.Refresh size={13} /> {loadingAll ? t('reloading') : t('reload')}
          </Btn>
        </div>
      </div>

      {/* KPIs de severidade — usa o mesmo estilo da aba por servidor */}
      <div className="col-span-12 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SecurityCountCard status="fail" count={aggregated.fail} />
        <SecurityCountCard status="warn" count={aggregated.warn} />
        <SecurityCountCard status="unknown" count={aggregated.unknown} />
        <SecurityCountCard status="pass" count={aggregated.pass} />
      </div>

      {/* Servidores: críticos / avisos / ok */}
      <div className="col-span-12 grid grid-cols-3 gap-3">
        <Card className="p-3">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">
            {t('servers_failing')}
          </div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-rose-300">
            {aggregated.serversWithFail}
            <span className="text-zinc-500 text-[14px] font-normal"> / {servers.length}</span>
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">
            {t('servers_warning')}
          </div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-amber-300">
            {aggregated.serversWithWarn}
            <span className="text-zinc-500 text-[14px] font-normal"> / {servers.length}</span>
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">
            {t('servers_ok')}
          </div>
          <div className="text-[22px] font-semibold tabnum mt-0.5 text-emerald-300">
            {aggregated.serversWithReport - aggregated.serversWithFail - aggregated.serversWithWarn}
            <span className="text-zinc-500 text-[14px] font-normal"> / {servers.length}</span>
          </div>
        </Card>
      </div>

      {/* Recorrência: mesmo check falhando em vários servidores */}
      <div className="col-span-12 lg:col-span-7">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <h2 className="text-[14px] font-medium">{t('servers_card_title')}</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              {t('servers_card_meta', { count: aggregated.serversWithReport, total: servers.length })}
            </span>
          </div>
          {rows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500">{t('empty_state')}</div>
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                  <tr>
                    {[
                      t('table.server'),
                      t('table.score'),
                      t('table.fails'),
                      t('table.warnings'),
                      t('table.unknown'),
                      t('table.audit'),
                      '',
                    ].map((h, idx) => (
                      <th
                        key={idx}
                        className="text-left font-medium px-3 py-2 border-b hairline"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ server, state, counts, total, score, tier }) => {
                    const auditAt = state.report
                      ? new Date(state.report.collectedAt).getTime()
                      : null;
                    const tierBorder =
                      tier === 'fail'
                        ? 'border-l-2 border-l-rose-500/70'
                        : tier === 'warn'
                          ? 'border-l-2 border-l-amber-500/70'
                          : tier === 'na'
                            ? 'border-l-2 border-l-zinc-500/40'
                            : '';
                    const scoreColor =
                      score == null
                        ? 'text-zinc-500'
                        : score >= 90
                          ? 'text-emerald-300'
                          : score >= 70
                            ? 'text-amber-300'
                            : 'text-rose-300';
                    return (
                      <tr
                        key={server.id}
                        onClick={() => onOpenServer(server)}
                        className={`border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer ${tierBorder}`}
                      >
                        <td className="px-3 py-2 font-mono">
                          <div className="flex flex-col leading-tight">
                            <span className="truncate">{server.label}</span>
                            <span className="text-[11px] text-zinc-500 truncate">
                              {server.hostname}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono tabnum">
                          {score == null ? (
                            <span className="text-zinc-500">—</span>
                          ) : (
                            <span className={scoreColor}>
                              {score}%
                              <span className="text-zinc-500 text-[11px]"> / {total}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono tabnum">
                          {counts ? (
                            counts.fail > 0 ? (
                              <span className="text-rose-300">{counts.fail}</span>
                            ) : (
                              <span className="text-zinc-500">0</span>
                            )
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono tabnum">
                          {counts ? (
                            counts.warn > 0 ? (
                              <span className="text-amber-300">{counts.warn}</span>
                            ) : (
                              <span className="text-zinc-500">0</span>
                            )
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono tabnum text-zinc-400">
                          {counts ? counts.unknown : <span className="text-zinc-600">—</span>}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-500 tabnum">
                          {state.loading
                            ? t('audit_loading')
                            : auditAt
                              ? t('audit_ago', { age: formatAge(auditAt, now) })
                              : state.error
                                ? <span className="text-rose-400">{t('audit_error')}</span>
                                : t('audit_none')}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <I.ArrowR size={11} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="col-span-12 lg:col-span-5">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between px-4 h-11 border-b hairline">
            <h2 className="text-[14px] font-medium">{t('recurring_title')}</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              {t('recurring_count', { count: aggregated.topChecks.length })}
            </span>
          </div>
          {aggregated.topChecks.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500">
              {aggregated.serversWithReport === 0
                ? t('recurring_empty_waiting')
                : t('recurring_empty_ok')}
            </div>
          ) : (
            <div className="divide-y hairline">
              {aggregated.topChecks.slice(0, 12).map((c) => {
                const sevColor =
                  c.severity === 'high'
                    ? 'text-rose-300'
                    : c.severity === 'medium'
                      ? 'text-amber-300'
                      : 'text-zinc-300';
                return (
                  <div key={c.id} className="px-4 py-2.5 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] truncate">{securityCheckLabel(c)}</div>
                      <div className="text-[10.5px] font-mono text-zinc-500 mt-0.5">
                        <span className={sevColor}>{c.severity}</span> · id:{c.id}
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-2 font-mono text-[11.5px] tabnum">
                      {c.fail > 0 && (
                        <span className="text-rose-300">
                          {t('recurring_fails', { count: c.fail })}
                        </span>
                      )}
                      {c.warn > 0 && (
                        <span className="text-amber-300">
                          {t('recurring_warns', { count: c.warn })}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
