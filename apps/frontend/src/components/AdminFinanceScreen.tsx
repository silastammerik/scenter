/**
 * Tela /admin/finance — dashboard financeiro (admin).
 *
 * KPIs (MRR, receita total/mês), assinaturas por status, breakdown por
 * plano, gráfico de receita 12 meses e tabela de todas as faturas com
 * filtro de status + download de PDF. Conteúdo pt-BR inline (pendente
 * i18n, igual às demais telas de billing).
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminFinanceDashboard, InvoiceDTO, InvoiceStatus } from '@repo/types';
import { api } from '@/lib/api';
import { fmtCurrency, fmtDate } from '@/lib/intl';
import { StatusBadge } from '@/components/InvoicesScreen';

function brl(cents: number): string {
  return fmtCurrency(cents / 100, 'BRL');
}
function formatDate(iso: string): string {
  return fmtDate(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border hairline surface-1 p-4">
      <div className="text-[11px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="text-[22px] font-medium tracking-tight mt-1">{value}</div>
      {hint && <div className="text-[11px] text-zinc-500 mt-0.5 font-mono">{hint}</div>}
    </div>
  );
}

function RevenueChart({ data }: { data: { month: string; cents: number }[] }) {
  const { t } = useTranslation('admin-ops', { keyPrefix: 'finance' });
  const max = Math.max(1, ...data.map((d) => d.cents));
  return (
    <div className="rounded-xl border hairline surface-1 p-5">
      <div className="text-[13px] font-medium mb-4">{t('revenue_chart_title')}</div>
      <div className="flex items-end gap-1.5 h-[140px]">
        {data.map((d) => {
          const h = Math.round((d.cents / max) * 120);
          const [, mm] = d.month.split('-');
          return (
            <div key={d.month} className="flex-1 flex flex-col items-center justify-end gap-1" title={`${d.month}: ${brl(d.cents)}`}>
              <div
                className="w-full rounded-t bg-accent/70 hover:bg-accent transition-colors"
                style={{ height: `${Math.max(2, h)}px` }}
              />
              <div className="text-[9px] text-zinc-600 font-mono">{mm}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// `value` também é a key do label em `admin-ops:finance.filter.<value>`.
const FILTERS: { value: 'all' | 'paid' | 'open' | 'void' }[] = [
  { value: 'all' },
  { value: 'paid' },
  { value: 'open' },
  { value: 'void' },
];

export function AdminFinanceScreen() {
  const { t } = useTranslation('admin-ops', { keyPrefix: 'finance' });
  const [dash, setDash] = useState<AdminFinanceDashboard | null>(null);
  const [invoices, setInvoices] = useState<InvoiceDTO[]>([]);
  const [filter, setFilter] = useState<InvoiceStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .adminFinanceDashboard()
      .then((d) => {
        if (!cancelled) setDash(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .adminInvoices({ ...(filter === 'all' ? {} : { status: filter }), limit: 100 })
      .then((r) => {
        if (!cancelled) setInvoices(r.invoices);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [filter]);

  const onDownload = async (publicId: string) => {
    setDownloading(publicId);
    try {
      await api.adminInvoicePdf(publicId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="p-5 space-y-5 max-w-[1200px]">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          {t('subtitle')}
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {loading || !dash ? (
        <div className="text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi label="MRR" value={brl(dash.mrrCents)} hint={t('kpi_mrr_hint')} />
            <Kpi label={t('kpi_month_revenue')} value={brl(dash.monthRevenueCents)} />
            <Kpi label={t('kpi_total_revenue')} value={brl(dash.totalRevenueCents)} hint={t('kpi_total_hint')} />
            <Kpi
              label={t('kpi_active_subs')}
              value={String(dash.subscriptions.active)}
              hint={t('kpi_subs_hint', {
                trialing: dash.subscriptions.trialing,
                past_due: dash.subscriptions.pastDue,
                canceled: dash.subscriptions.canceled,
              })}
            />
          </div>

          {/* Gráfico + breakdown por plano */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2">
              <RevenueChart data={dash.revenueByMonth} />
            </div>
            <div className="rounded-xl border hairline surface-1 p-5">
              <div className="text-[13px] font-medium mb-3">{t('by_plan')}</div>
              {dash.planBreakdown.length === 0 ? (
                <div className="text-[12px] text-zinc-500">{t('no_active_subs')}</div>
              ) : (
                <ul className="space-y-2">
                  {dash.planBreakdown.map((p) => (
                    <li key={p.code} className="flex items-center justify-between text-[12.5px]">
                      <span className="text-zinc-300">
                        {p.name} <span className="text-zinc-600 font-mono">×{p.count}</span>
                      </span>
                      <span className="font-mono text-zinc-200">{brl(p.mrrCents)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Tabela de faturas */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-[15px] font-medium">{t('invoices')}</h2>
              <div className="flex gap-1">
                {FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setFilter(f.value)}
                    className={`text-[11.5px] px-2.5 py-1 rounded-md border font-mono ${
                      filter === f.value
                        ? 'border-accent/40 bg-accent/[.08] text-accent'
                        : 'hairline text-zinc-400 hover:bg-white/[.04]'
                    }`}
                  >
                    {t(`filter.${f.value}`)}
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-xl border hairline surface-1 overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-white/[.08] text-zinc-400">
                    <th className="text-left font-medium px-4 py-2.5">{t('col_number')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('col_date')}</th>
                    <th className="text-left font-medium px-4 py-2.5">Workspace</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('col_plan')}</th>
                    <th className="text-right font-medium px-4 py-2.5">{t('col_amount')}</th>
                    <th className="text-center font-medium px-4 py-2.5">{t('col_status')}</th>
                    <th className="text-right font-medium px-4 py-2.5">PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-zinc-500">
                        {t('no_invoices')}
                      </td>
                    </tr>
                  ) : (
                    invoices.map((inv) => (
                      <tr key={inv.publicId} className="border-b border-white/[.05] last:border-0">
                        <td className="px-4 py-2.5 font-mono text-zinc-200 whitespace-nowrap">
                          #{inv.number}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-zinc-300 whitespace-nowrap">
                          {formatDate(inv.paidAt ?? inv.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-200">
                          {inv.workspaceName ?? `#${inv.workspaceId}`}
                          {inv.userEmail && (
                            <span className="text-zinc-600 font-mono text-[11px]"> · {inv.userEmail}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-400">{inv.planName ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-zinc-200 whitespace-nowrap">
                          {brl(inv.amountCents)}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <StatusBadge status={inv.status} />
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void onDownload(inv.publicId)}
                            disabled={downloading === inv.publicId}
                            className="text-[11.5px] px-2.5 py-1 rounded-md border hairline hover:bg-white/[.04] disabled:opacity-50 disabled:cursor-not-allowed font-mono"
                          >
                            {downloading === inv.publicId ? t('generating') : t('download')}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
