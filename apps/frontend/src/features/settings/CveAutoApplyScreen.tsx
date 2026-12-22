// Política de auto-aplicação de updates de CVE (segurança) — config do workspace.
// Usada tanto no onboarding (redirect pós-signup) quanto acessível depois.
//
// Modelo "por severidade": liga/desliga + escolhe quais severidades o sCenter
// aplica sozinho. KEV (sendo explorada ativamente) entra junto de "crítica".

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtTime } from '@/lib/intl';
import { api, type CveAutoApplyMode, type CveAutoApplyPolicy, type CveSeverity } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { useToast } from '@/components/Toast';

const SEVERITIES: CveSeverity[] = ['critical', 'high', 'medium', 'low'];

const SEV_TONE: Record<CveSeverity, string> = {
  critical: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  high: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  medium: 'border-yellow-500/30 bg-yellow-500/10 text-yellow-200',
  low: 'border-zinc-500/30 bg-white/[.03] text-zinc-300',
};

export function CveAutoApplyScreen({
  onboarding = false,
  embedded = false,
  onSaved,
}: {
  /** true quando é o fluxo de onboarding (muda copy + botão "pular"). */
  onboarding?: boolean;
  /** true quando renderizado dentro de Configurações (sem padding/título próprios). */
  embedded?: boolean;
  /** Notifica o pai (Dashboard) com a política salva — limpa banner/redirect. */
  onSaved?: (p: CveAutoApplyPolicy) => void;
}) {
  const { t } = useTranslation('dashboard', { keyPrefix: 'cve_policy' });
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [sevs, setSevs] = useState<Set<CveSeverity>>(new Set(['critical']));
  const [hourUtc, setHourUtc] = useState(3);
  const [mode, setMode] = useState<CveAutoApplyMode>('window');

  useEffect(() => {
    let cancelled = false;
    void api
      .getCveAutoApply()
      .then((p) => {
        if (cancelled) return;
        setEnabled(p.enabled);
        // Se nunca configurou, default sugerido = só críticas (mais seguro).
        setSevs(new Set(p.severities.length > 0 ? p.severities : ['critical']));
        setHourUtc(p.hourUtc ?? 3);
        setMode(p.mode ?? 'window');
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleSev = (s: CveSeverity) => {
    setSevs((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  const save = async (forceDisabled = false) => {
    setSaving(true);
    try {
      const severities = SEVERITIES.filter((s) => sevs.has(s));
      const p = await api.setCveAutoApply({
        enabled: forceDisabled ? false : enabled,
        severities,
        hourUtc,
        mode,
      });
      toast.success(t('saved'));
      onSaved?.(p);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">{t('loading')}</div>;
  }

  const noneSelected = sevs.size === 0;

  return (
    <div className={embedded ? 'space-y-4' : 'p-5 max-w-2xl mx-auto w-full space-y-4'}>
      <div>
        {!embedded && (
          <div className="flex items-center gap-2">
            <I.Shield size={18} className="text-[color:var(--accent)]" />
            <h1 className="text-[22px] font-medium tracking-tight">{t('title')}</h1>
          </div>
        )}
        <p className={`text-[13px] text-zinc-400 leading-relaxed ${embedded ? '' : 'mt-1.5'}`}>
          {onboarding ? t('onboarding_subtitle') : t('subtitle')}
        </p>
      </div>

      {/* Master toggle */}
      <Card className="p-4">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[color:var(--accent)]"
          />
          <div>
            <div className="text-[14px] text-zinc-100 font-medium">{t('toggle_label')}</div>
            <div className="text-[12.5px] text-zinc-500 mt-0.5">{t('toggle_hint')}</div>
          </div>
        </label>
      </Card>

      {/* Severidades */}
      <Card className={`p-4 transition-opacity ${enabled ? '' : 'opacity-50 pointer-events-none'}`}>
        <div className="text-[13px] text-zinc-200 font-medium mb-1">{t('severities_label')}</div>
        <div className="text-[12px] text-zinc-500 mb-3">{t('severities_hint')}</div>
        <div className="grid grid-cols-2 gap-2">
          {SEVERITIES.map((s) => {
            const on = sevs.has(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => toggleSev(s)}
                className={
                  'flex items-center gap-2.5 px-3 py-2.5 rounded-md border text-left transition-colors ' +
                  (on ? SEV_TONE[s] : 'border-white/[.06] bg-white/[.01] text-zinc-400 hover:bg-white/[.03]')
                }
              >
                <span
                  className={
                    'h-4 w-4 rounded border grid place-items-center shrink-0 ' +
                    (on ? 'bg-current/20 border-current' : 'border-zinc-600')
                  }
                >
                  {on && <I.Check size={11} />}
                </span>
                <span className="text-[13px] font-medium capitalize">{t(`sev.${s}`)}</span>
              </button>
            );
          })}
        </div>
        {enabled && sevs.has('critical') && (
          <div className="mt-3 text-[11.5px] text-rose-300/90 font-mono">{t('kev_note')}</div>
        )}
      </Card>

      {/* Timing: janela diária × imediato */}
      <Card className={`p-4 transition-opacity ${enabled ? '' : 'opacity-50 pointer-events-none'}`}>
        <div className="text-[13px] text-zinc-200 font-medium mb-1">{t('timing_label')}</div>
        <div className="text-[12px] text-zinc-500 mb-3">{t('timing_hint')}</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-1">
          {(['window', 'immediate'] as const).map((m) => {
            const on = mode === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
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
                  <span className="block text-[13px] font-medium">{t(`mode.${m}.label`)}</span>
                  <span className="block text-[11.5px] text-zinc-500 mt-0.5">
                    {t(`mode.${m}.hint`)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {mode === 'window' && (
          <div className="flex items-center gap-3 flex-wrap mt-3 pt-3 border-t hairline">
            <select
              value={hourUtc}
              onChange={(e) => setHourUtc(Number(e.target.value))}
              className="h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent font-mono"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00 UTC
                </option>
              ))}
            </select>
            <span className="text-[12px] text-zinc-500">
              {t('window_local', {
                time: fmtTime(new Date(Date.UTC(2000, 0, 1, hourUtc, 0)), {
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })}
            </span>
          </div>
        )}
      </Card>

      {/* Aviso de responsabilidade */}
      <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12px] text-amber-200/90 leading-relaxed">
        {t('warning')}
      </div>
      <div className="text-[11.5px] text-zinc-500 leading-relaxed">{t('dryrun_note')}</div>

      <div className="flex items-center justify-between gap-3 pt-1">
        {onboarding ? (
          <Btn variant="ghost" size="md" disabled={saving} onClick={() => void save(true)}>
            {t('skip')}
          </Btn>
        ) : (
          <span />
        )}
        <Btn
          variant="primary"
          size="md"
          disabled={saving || (enabled && noneSelected)}
          onClick={() => void save(false)}
        >
          {saving ? t('saving') : t('save')}
        </Btn>
      </div>
    </div>
  );
}
