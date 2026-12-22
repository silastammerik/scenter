/**
 * Inventário de um servidor Windows: atualizações instaladas (hotfixes) e
 * programas instalados. O agent manda a cada ~6h; aqui só lemos o último.
 */

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WindowsInventoryDTO } from '@repo/types';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/intl';
import { Card } from '@/components/ui';

type View = 'hotfixes' | 'software';

export function WindowsInventoryCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation('server', { keyPrefix: 'windows_inventory' });
  const [inventory, setInventory] = useState<WindowsInventoryDTO | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>('hotfixes');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .getWindowsInventory(serverId)
      .then((r) => {
        if (alive) setInventory(r.inventory);
      })
      .catch(() => {
        // Sem inventário não é erro pro usuário: o card mostra o estado vazio.
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [serverId]);

  const q = filter.trim().toLowerCase();
  const hotfixes = useMemo(
    () =>
      (inventory?.hotfixes ?? []).filter(
        (h) => !q || h.id.toLowerCase().includes(q) || (h.description ?? '').toLowerCase().includes(q),
      ),
    [inventory, q],
  );
  const software = useMemo(
    () =>
      (inventory?.software ?? []).filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          (s.publisher ?? '').toLowerCase().includes(q) ||
          (s.version ?? '').toLowerCase().includes(q),
      ),
    [inventory, q],
  );

  if (!loaded) return null;

  const th = 'text-left font-medium px-3 py-2 border-b hairline whitespace-nowrap';
  return (
    <Card className="overflow-hidden">
      <div className="px-4 py-2 min-h-11 flex items-center justify-between gap-3 flex-wrap border-b hairline">
        <div>
          <h2 className="text-[14px] font-medium">{t('title')}</h2>
          {inventory && (
            <div className="text-[11px] text-zinc-500 font-mono">
              {t('collected_at', { datetime: fmtDateTime(inventory.collectedAt) })}
            </div>
          )}
        </div>
        {inventory && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center rounded-md border hairline bg-white/[.02] p-0.5 font-mono text-[11px]">
              {(['hotfixes', 'software'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={`px-2.5 h-6 rounded ${
                    view === v ? 'bg-white/[.08] text-[color:var(--accent)]' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {v === 'hotfixes'
                    ? t('tab_hotfixes', { count: inventory.hotfixes.length })
                    : t('tab_software', { count: inventory.software.length })}
                </button>
              ))}
            </div>
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('filter_placeholder')}
              className="h-7 rounded-md border hairline bg-white/[.02] px-2.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 ring-accent w-48"
            />
          </div>
        )}
      </div>
      {!inventory ? (
        <div className="px-4 py-5 text-[12.5px] text-zinc-500">{t('empty')}</div>
      ) : (
        <div className="overflow-auto max-h-[420px] nice-scroll">
          {view === 'hotfixes' ? (
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
                <tr>
                  <th className={th}>{t('col_kb')}</th>
                  <th className={th}>{t('col_description')}</th>
                  <th className={th}>{t('col_installed_on')}</th>
                </tr>
              </thead>
              <tbody>
                {hotfixes.map((h) => (
                  <tr key={h.id} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                    <td className="px-3 py-1.5 font-mono text-zinc-100">{h.id}</td>
                    <td className="px-3 py-1.5 text-zinc-400">{h.description ?? '—'}</td>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
                      {h.installedOn ? fmtDate(h.installedOn) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015] sticky top-0">
                <tr>
                  <th className={th}>{t('col_name')}</th>
                  <th className={th}>{t('col_version')}</th>
                  <th className={th}>{t('col_publisher')}</th>
                </tr>
              </thead>
              <tbody>
                {software.map((s, i) => (
                  <tr
                    key={`${s.name}-${s.version ?? ''}-${s.arch ?? ''}-${i}`}
                    className="border-b hairline last:border-b-0 hover:bg-white/[.02]"
                  >
                    <td className="px-3 py-1.5 text-zinc-100">
                      {s.name}
                      {s.arch ? <span className="text-zinc-500 font-mono text-[11px]"> · {s.arch}</span> : null}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-300">{s.version ?? '—'}</td>
                    <td className="px-3 py-1.5 text-zinc-400">{s.publisher ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Card>
  );
}
