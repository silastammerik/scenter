/**
 * Aba "Contas" do ServerDetail — lista de cPanel/Plesk accounts coletadas
 * via WHM/Plesk API. Suporta filtro por user/domain. Mostra plan, theme,
 * disk usage, bandwidth e status (active/suspended).
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { Badge, Card } from '@/components/ui';

export function ServerAccountsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const { t } = useTranslation('server', { keyPrefix: 'accounts_tab' });
  const [filter, setFilter] = useState('');
  const filtered = snap.accounts.filter((a) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return a.user.toLowerCase().includes(q) || a.domain.toLowerCase().includes(q);
  });
  return (
    <Card className="overflow-hidden">
      <div className="px-4 h-11 flex items-center justify-between border-b hairline gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-medium">{t('title')}</h2>
          <Badge tone="neutral" mono>
            {snap.accounts.length}
          </Badge>
        </div>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t('filter_placeholder')}
          className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-72"
        />
      </div>
      <div className="overflow-auto max-h-[640px] nice-scroll">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
            <tr>
              {[
                t('table.user'),
                t('table.domain'),
                t('table.ip'),
                t('table.plan'),
                t('table.theme'),
                t('table.started'),
                t('table.disk'),
                t('table.bandwidth'),
                t('table.status'),
              ].map((h, idx) => (
                <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((a) => (
              <tr key={a.user} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                <td className="px-3 py-1.5 font-mono text-zinc-100">{a.user}</td>
                <td className="px-3 py-1.5 font-mono text-zinc-300">{a.domain}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{a.ip ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{a.plan ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">{a.theme ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-500">{a.startDate ?? '—'}</td>
                <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum text-right">
                  {a.diskUsedMB > 1024 ? `${(a.diskUsedMB / 1024).toFixed(1)} GB` : `${a.diskUsedMB} MB`}
                </td>
                <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum text-right">
                  {a.bandwidthMB > 1024 ? `${(a.bandwidthMB / 1024).toFixed(1)} GB` : `${a.bandwidthMB} MB`}
                </td>
                <td className="px-3 py-1.5">
                  {a.suspended ? (
                    <Badge tone="crit" mono>
                      {t('status_suspended')}
                    </Badge>
                  ) : (
                    <Badge tone="ok" mono>
                      {t('status_active')}
                    </Badge>
                  )}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-zinc-500 text-[12.5px]">
                  {t('empty_filter', { filter })}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
