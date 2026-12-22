/**
 * Tela /invoices — histórico de faturas do workspace + download de PDF.
 *
 * Conteúdo em pt-BR inline (igual às demais telas de billing; pendente
 * de migração i18n). Consome GET /api/billing/invoices e baixa o PDF via
 * GET /api/billing/invoices/:publicId/pdf.
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { InvoiceDTO } from '@repo/types';
import { api } from '@/lib/api';
import { fmtCurrency, fmtDate } from '@/lib/intl';

function formatBRL(cents: number, currency = 'BRL'): string {
  return fmtCurrency(cents / 100, currency);
}

function formatDate(iso: string): string {
  return fmtDate(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function StatusBadge({ status }: { status: InvoiceDTO['status'] }) {
  const { t } = useTranslation('billing');
  const map: Record<InvoiceDTO['status'], { label: string; cls: string }> = {
    paid: { label: t('invoices.status.paid'), cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30' },
    open: { label: t('invoices.status.open'), cls: 'bg-amber-500/15 text-amber-300 ring-amber-500/30' },
    uncollectible: { label: t('invoices.status.uncollectible'), cls: 'bg-rose-500/15 text-rose-300 ring-rose-500/30' },
    void: { label: t('invoices.status.void'), cls: 'bg-zinc-500/15 text-zinc-400 ring-zinc-500/30' },
    draft: { label: t('invoices.status.draft'), cls: 'bg-zinc-500/15 text-zinc-400 ring-zinc-500/30' },
  };
  const s = map[status] ?? map.draft;
  return (
    <span
      className={`text-[10px] px-2 py-0.5 rounded ring-1 font-mono uppercase tracking-wider ${s.cls}`}
    >
      {s.label}
    </span>
  );
}

export function InvoicesScreen() {
  const { t } = useTranslation('billing');
  const [invoices, setInvoices] = useState<InvoiceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .billingInvoices()
      .then((r) => {
        if (!cancelled) setInvoices(r.invoices);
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

  const onDownload = async (publicId: string) => {
    setDownloading(publicId);
    try {
      await api.billingInvoicePdf(publicId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="p-5 space-y-5 max-w-[1000px]">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('invoices.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">
          {t('invoices.subtitle')}
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>
      ) : invoices.length === 0 ? (
        <div className="rounded-xl border hairline surface-1 p-8 text-center">
          <div className="text-[14px] text-zinc-400">{t('invoices.empty_title')}</div>
          <div className="text-[12px] text-zinc-500 mt-1">
            {t('invoices.empty_body')}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border hairline surface-1 overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-white/[.08] text-zinc-400">
                <th className="text-left font-medium px-4 py-2.5">{t('invoices.col_number')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('invoices.col_date')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('invoices.col_description')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('invoices.col_period')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('invoices.col_amount')}</th>
                <th className="text-center font-medium px-4 py-2.5">{t('invoices.col_status')}</th>
                <th className="text-right font-medium px-4 py-2.5">PDF</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.publicId} className="border-b border-white/[.05] last:border-0">
                  <td className="px-4 py-2.5 font-mono text-zinc-200 whitespace-nowrap">
                    #{inv.number}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-zinc-300 whitespace-nowrap">
                    {formatDate(inv.paidAt ?? inv.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-200">
                    {inv.description ?? inv.planName ?? t('invoices.default_description')}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-zinc-500 whitespace-nowrap">
                    {formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-200 whitespace-nowrap">
                    {formatBRL(inv.amountCents, inv.currency)}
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
                      {downloading === inv.publicId ? t('invoices.generating') : t('invoices.download')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
