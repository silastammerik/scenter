/**
 * Aba "Contas" do ServerDetail — lista de cPanel/Plesk accounts coletadas
 * via WHM/Plesk API. Suporta filtro por user/domain + ordenação clicável por
 * qualquer coluna (ex.: disco/banda pra achar quem mais consome). Mostra plan,
 * theme, disk usage, bandwidth e status (active/suspended).
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerAccountSnapshot, ServerDTO } from '@repo/types';
import { Badge, Card } from '@/components/ui';

type SortKey =
  | 'user'
  | 'domain'
  | 'ip'
  | 'plan'
  | 'theme'
  | 'started'
  | 'disk'
  | 'bandwidth'
  | 'status';

interface ColumnDef {
  key: SortKey;
  label: string;
  numeric?: boolean;
  align?: 'right';
}

/** Valor usado pra ordenar — string (lower) ou número, por coluna. */
function sortValue(a: ServerAccountSnapshot, key: SortKey): string | number {
  switch (key) {
    case 'user':
      return a.user.toLowerCase();
    case 'domain':
      return a.domain.toLowerCase();
    case 'ip':
      return (a.ip ?? '').toLowerCase();
    case 'plan':
      return (a.plan ?? '').toLowerCase();
    case 'theme':
      return (a.theme ?? '').toLowerCase();
    case 'started':
      return a.startDate ?? '';
    case 'disk':
      return a.diskUsedMB;
    case 'bandwidth':
      return a.bandwidthMB;
    case 'status':
      return a.suspended ? 1 : 0;
  }
}

export function ServerAccountsTab({ snap }: { snap: NonNullable<ServerDTO['latestSnapshot']> }) {
  const { t } = useTranslation('server', { keyPrefix: 'accounts_tab' });
  const [filter, setFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const columns: ColumnDef[] = [
    { key: 'user', label: t('table.user') },
    { key: 'domain', label: t('table.domain') },
    { key: 'ip', label: t('table.ip') },
    { key: 'plan', label: t('table.plan') },
    { key: 'theme', label: t('table.theme') },
    { key: 'started', label: t('table.started') },
    { key: 'disk', label: t('table.disk'), numeric: true, align: 'right' },
    { key: 'bandwidth', label: t('table.bandwidth'), numeric: true, align: 'right' },
    { key: 'status', label: t('table.status') },
  ];

  const onSort = (col: ColumnDef) => {
    if (sortBy === col.key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col.key);
      // Numéricas (disco/banda) começam em desc = "quem mais consome primeiro";
      // textuais começam em asc (A→Z).
      setSortDir(col.numeric ? 'desc' : 'asc');
    }
  };

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? snap.accounts.filter(
          (a) => a.user.toLowerCase().includes(q) || a.domain.toLowerCase().includes(q),
        )
      : snap.accounts.slice();
    if (sortBy) {
      const dir = sortDir === 'asc' ? 1 : -1;
      filtered.sort((a, b) => {
        const va = sortValue(a, sortBy);
        const vb = sortValue(b, sortBy);
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
        return String(va).localeCompare(String(vb)) * dir;
      });
    }
    return filtered;
  }, [snap.accounts, filter, sortBy, sortDir]);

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
              {columns.map((col) => {
                const active = sortBy === col.key;
                return (
                  <th
                    key={col.key}
                    className={
                      'font-medium px-3 py-2 border-b hairline whitespace-nowrap select-none cursor-pointer hover:text-zinc-300 ' +
                      (col.align === 'right' ? 'text-right' : 'text-left')
                    }
                    onClick={() => onSort(col)}
                    aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <span className={col.align === 'right' ? 'inline-flex items-center gap-1 flex-row-reverse' : 'inline-flex items-center gap-1'}>
                      {col.label}
                      <span className={active ? 'text-[color:var(--accent)]' : 'text-zinc-600'}>
                        {active ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                      </span>
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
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
            {rows.length === 0 && (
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
