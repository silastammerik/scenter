// Card de timing de auto-apply de CVE POR servidor (dentro da aba Auto-update).
// A política (liga/severidades) é do workspace; aqui o usuário escolhe QUANDO
// este servidor aplica: herdar o padrão do workspace, janela própria, ou
// imediato. "Imediato" é opt-in explícito e mostra aviso (aplica em produção
// segundos após detectar o CVE).

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtTime } from '@/lib/intl';
import { api, type ServerCveTiming } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { useToast } from '@/components/Toast';

type Sel = 'inherit' | 'window' | 'immediate';

export function ServerTimingCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation('server', { keyPrefix: 'autoupdate_tab.timing' });
  const toast = useToast();
  const [data, setData] = useState<ServerCveTiming | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<Sel>('inherit');
  const [hour, setHour] = useState(3);

  useEffect(() => {
    let cancelled = false;
    void api
      .getServerCveTiming(serverId)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setSel(d.override.mode == null ? 'inherit' : d.override.mode);
        setHour(d.override.hourUtc ?? d.workspace.hourUtc);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [serverId]);

  const save = async () => {
    setSaving(true);
    try {
      await api.setServerCveTiming(serverId, {
        timing: sel,
        ...(sel === 'window' ? { hourUtc: hour } : {}),
      });
      const fresh = await api.getServerCveTiming(serverId);
      setData(fresh);
      toast.success(t('saved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading || !data) return null;

  // Sem política ligada no workspace, timing por servidor não tem efeito.
  if (!data.workspace.enabled) {
    return (
      <Card className="p-4 text-[12.5px] text-zinc-500">{t('disabled_workspace')}</Card>
    );
  }

  const wsDefaultLabel =
    data.workspace.mode === 'immediate'
      ? t('opt.immediate.label')
      : t('window_at', { hour: String(data.workspace.hourUtc).padStart(2, '0') });

  const OPTIONS: { key: Sel; label: string; hint: string }[] = [
    { key: 'inherit', label: t('opt.inherit.label'), hint: t('opt.inherit.hint', { def: wsDefaultLabel }) },
    { key: 'window', label: t('opt.window.label'), hint: t('opt.window.hint') },
    { key: 'immediate', label: t('opt.immediate.label'), hint: t('opt.immediate.hint') },
  ];

  return (
    <Card className="p-4 space-y-3">
      <div>
        <div className="text-[13px] text-zinc-200 font-medium">{t('title')}</div>
        <div className="text-[12px] text-zinc-500 mt-0.5">{t('subtitle')}</div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {OPTIONS.map((o) => {
          const on = sel === o.key;
          return (
            <button
              key={o.key}
              type="button"
              onClick={() => setSel(o.key)}
              className={
                'flex items-start gap-2.5 px-3 py-2.5 rounded-md border text-left transition-colors ' +
                (on
                  ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent)]/10 text-zinc-100'
                  : 'border-white/[.06] bg-white/[.01] text-zinc-400 hover:bg-white/[.03]')
              }
            >
              <span
                className={
                  'h-4 w-4 rounded-full border grid place-items-center shrink-0 mt-0.5 ' +
                  (on ? 'border-[color:var(--accent)]' : 'border-zinc-600')
                }
              >
                {on && <span className="h-2 w-2 rounded-full bg-[color:var(--accent)]" />}
              </span>
              <span>
                <span className="block text-[13px] font-medium">{o.label}</span>
                <span className="block text-[11.5px] text-zinc-500 mt-0.5">{o.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      {sel === 'window' && (
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={hour}
            onChange={(e) => setHour(Number(e.target.value))}
            className="h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent font-mono"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00 UTC
              </option>
            ))}
          </select>
          <span className="text-[12px] text-zinc-500">
            {t('local', {
              time: fmtTime(new Date(Date.UTC(2000, 0, 1, hour, 0)), {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </span>
        </div>
      )}

      {sel === 'immediate' && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12px] text-amber-200/90 leading-relaxed">
          {t('immediate_warning')}
        </div>
      )}

      <div className="flex justify-end">
        <Btn variant="primary" size="md" disabled={saving} onClick={() => void save()}>
          {saving ? t('saving') : t('save')}
        </Btn>
      </div>
    </Card>
  );
}
