// SettingsScreen — orquestrador da rota /settings.
//
// Tabs persistidas em #hash (deep-link friendly):
//   • general      → idioma + tema (light/dark)
//   • account      → senha + sair de todos os dispositivos
//   • preferences  → atividade recente + notif browser + alertas CVE
//   • alerts       → AlertRulesScreen (workspace-level)
//   • api          → API keys
//
// Extraído de pages/Dashboard.tsx no slice #15 com TODOS os cards e seus
// sub-componentes (ApiKeyRow, ClearActivitiesButton). Sem mudança de
// comportamento.

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { fmtDateTime } from '@/lib/intl';
import type { SystemSettingsDTO, UserPreferences } from '@repo/types';
import type { ApiKeyDTO } from '@/lib/api';
import { I } from '@/components/icons';
import { Btn, Card, Tabs } from '@/components/ui';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useAuth } from '@/lib/AuthContext';
import { api } from '@/lib/api';
import { AlertRulesScreen } from '@/features/settings/AlertRulesScreen';
import { CveAutoApplyScreen } from '@/features/settings/CveAutoApplyScreen';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { FeatureLocked } from '@/components/FeatureGate';

type SettingsTab = 'general' | 'account' | 'preferences' | 'alerts' | 'autoupdate' | 'api';

export function SettingsScreen({
  prefs,
  setPref,
  resetPrefs,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
  resetPrefs: () => void;
}) {
  const { t } = useTranslation('settings');
  const { has } = useEntitlements();
  // Tab persistida no hash (#general, #account, ...) pra recarregar
  // mantendo o contexto e pra deep-link funcionar (ex.: link "ver chaves"
  // num email → /settings#api).
  const [tab, setTab] = useState<SettingsTab>(() => {
    if (typeof location === 'undefined') return 'general';
    const h = location.hash.replace(/^#/, '');
    return (['general', 'account', 'preferences', 'alerts', 'autoupdate', 'api'] as SettingsTab[]).includes(h as SettingsTab)
      ? (h as SettingsTab)
      : 'general';
  });

  useEffect(() => {
    if (typeof history === 'undefined') return;
    if (location.hash.replace(/^#/, '') !== tab) {
      history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`);
    }
  }, [tab]);

  const tabs = [
    { id: 'general', label: t('tabs.general') },
    { id: 'account', label: t('tabs.account') },
    { id: 'preferences', label: t('tabs.preferences') },
    { id: 'alerts', label: t('tabs.alerts') },
    { id: 'autoupdate', label: t('tabs.autoupdate') },
    { id: 'api', label: t('tabs.api') },
  ];

  return (
    <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">{t('subtitle')}</p>
      </div>

      <Tabs tabs={tabs} value={tab} onChange={(id) => setTab(id as SettingsTab)} />

      {tab === 'general' && (
        <div className="space-y-4">
          <LanguagePrefsCard />
          {/* Apenas dark/light fica no nível do usuário — questão de acessibilidade.
              Cor de destaque + fonte vivem em Admin → Aparência (são branding global). */}
          <Card className="p-5 space-y-3">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('theme.title')}</div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPref('dark', true)}
                className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                  prefs.dark
                    ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                    : 'hairline text-zinc-400 hover:bg-white/[.04]'
                }`}
              >
                <I.Moon size={14} /> {t('theme.dark')}
              </button>
              <button
                type="button"
                onClick={() => setPref('dark', false)}
                className={`flex-1 h-10 rounded-md border text-[13px] inline-flex items-center justify-center gap-2 transition-colors ${
                  !prefs.dark
                    ? 'border-[color:var(--accent)]/50 bg-[color:var(--accent-soft)] text-zinc-100'
                    : 'hairline text-zinc-400 hover:bg-white/[.04]'
                }`}
              >
                <I.Sun size={14} /> {t('theme.light')}
              </button>
            </div>
            <div className="pt-2 flex justify-between items-center border-t hairline">
              <span
                className="text-[11.5px] text-zinc-500"
                dangerouslySetInnerHTML={{ __html: t('theme.hint_admin_html') }}
              />
              <Btn variant="ghost" size="sm" onClick={resetPrefs}>
                <I.Refresh size={12} /> {t('theme.reset')}
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {tab === 'account' && (
        <div className="space-y-4">
          <ChangePasswordCard />
          <SessionTimeoutCard prefs={prefs} setPref={setPref} />
          <SignOutEverywhereCard />
        </div>
      )}

      {tab === 'preferences' && (
        <div className="space-y-4">
          <ActivityViewPrefsCard prefs={prefs} setPref={setPref} />
          <BrowserNotificationsCard prefs={prefs} setPref={setPref} />
          <VulnNotifyPrefsCard prefs={prefs} setPref={setPref} />
        </div>
      )}

      {tab === 'alerts' && <AlertRulesScreen />}

      {tab === 'autoupdate' &&
        (has('security.read') ? (
          <CveAutoApplyScreen embedded />
        ) : (
          <FeatureLocked feature="autoupdate" className="" />
        ))}

      {tab === 'api' && (
        <div className="space-y-4">
          <ApiKeysCard />
        </div>
      )}
    </div>
  );
}


/**
 * Card de idioma — usa o LanguageSwitcher já pronto. O texto fica curto;
 * o switcher faz todo o trabalho (persistir, mudar URL, sync server).
 */
function LanguagePrefsCard() {
  const { t } = useTranslation('settings');
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('language.title')}</div>
          <p className="text-[12px] text-zinc-500 mt-1 leading-relaxed max-w-md">
            {t('language.description')}
          </p>
        </div>
        <LanguageSwitcher />
      </div>
    </Card>
  );
}


function ChangePasswordCard() {
  const { t } = useTranslation('settings');
  const { logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);
    if (!current || !next || !confirm) {
      setError(t('password.errors.fill_all'));
      return;
    }
    if (next.length < 8) {
      setError(t('password.errors.min8'));
      return;
    }
    if (next !== confirm) {
      setError(t('password.errors.mismatch'));
      return;
    }
    if (next === current) {
      setError(t('password.errors.same_as_current'));
      return;
    }
    setSubmitting(true);
    try {
      await api.changePassword(current, next);
      setSuccess(true);
      setCurrent('');
      setNext('');
      setConfirm('');
      // Force re-login with the new password. Brief pause so the user reads
      // the success message before the login screen replaces this view.
      setTimeout(() => {
        void logout();
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="p-5">
      <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">{t('password.title')}</div>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{t('password.current')}</div>
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{t('password.new')}</div>
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
          <div className="text-[10.5px] text-zinc-500 mt-1 font-mono">{t('password.hint_min8')}</div>
        </div>
        <div>
          <div className="text-[10.5px] uppercase tracking-wider text-zinc-500 mb-1">{t('password.confirm')}</div>
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
          />
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 font-mono">
            {t('password.success')}
          </div>
        )}

        <div className="pt-1 flex justify-end">
          <Btn type="submit" variant="primary" size="md" disabled={submitting} onClick={() => undefined}>
            {submitting ? t('password.submitting') : t('password.submit')}
          </Btn>
        </div>
      </form>
    </Card>
  );
}


/**
 * SignOutEverywhereCard — botão pra revogar TODAS as sessões deste user.
 *
 * Caso de uso: sCenter aberto no notebook de casa, no celular, num
 * computador esquecido — clique aqui e tudo morre. Usa o cutoff em
 * Redis (sessionStore) que rejeita refreshes anteriores; access tokens
 * de outros devices viram pó no próximo refresh (em até 15min).
 *
 * Sem confirmação tipo "tem certeza?" porque a ação é benigna: o pior
 * que acontece é precisar fazer login de novo. Dois cliques pra dar
 * conforto: 1 pra "Sair de todos" e 1 pra confirmar (botão muda).
 */
function SignOutEverywhereCard() {
  const { t } = useTranslation('settings');
  const { logoutAll } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onClick = async () => {
    if (!confirming) {
      setConfirming(true);
      // auto-reset depois de 5s se o user não confirmar — evita
      // botão "armado" permanente.
      window.setTimeout(() => setConfirming(false), 5000);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await logoutAll();
      // AuthContext já limpou user → App vai pra Login.
    } catch (err) {
      setError(err instanceof Error ? err.message : t('account.signout_all.error_generic'));
      setSubmitting(false);
      setConfirming(false);
    }
  };

  return (
    <Card>
      <div className="flex items-start justify-between gap-6">
        <div className="flex-1">
          <h3 className="text-[14px] font-medium text-zinc-100">
            {t('account.signout_all.title')}
          </h3>
          <p className="mt-1.5 text-[13px] text-zinc-400 leading-relaxed max-w-md">
            {t('account.signout_all.body')}
          </p>
          {error && (
            <p className="mt-2 text-[12.5px] text-rose-400 font-mono">{error}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onClick}
          disabled={submitting}
          className={
            'shrink-0 px-3.5 py-2 rounded-md text-[13px] font-medium border hairline transition-colors ' +
            (confirming
              ? 'bg-rose-500/15 text-rose-300 border-rose-500/40 hover:bg-rose-500/25'
              : 'text-zinc-300 hover:text-zinc-100 hover:bg-white/[.04]') +
            (submitting ? ' opacity-60 cursor-wait' : '')
          }
        >
          {submitting
            ? t('account.signout_all.submitting')
            : confirming
              ? t('account.signout_all.confirm')
              : t('account.signout_all.cta')}
        </button>
      </div>
    </Card>
  );
}


/**
 * Tempo de auto-logout por inatividade, configurável por usuário (min). Default
 * 30 quando não definido. Range 5–480; o teto duro continua sendo o refresh
 * token (7 dias). Atalhos comuns + input livre.
 */
function SessionTimeoutCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const DEFAULT_MIN = 30;
  const PRESETS = [15, 30, 60, 120];
  const value = prefs.sessionIdleTimeoutMin ?? DEFAULT_MIN;
  const clamp = (n: number) => Math.min(480, Math.max(5, Math.round(n)));

  return (
    <Card className="p-5 space-y-3">
      <div>
        <h3 className="text-[14px] font-medium text-zinc-100">{t('account.session_timeout.title')}</h3>
        <p className="mt-1.5 text-[13px] text-zinc-400 leading-relaxed max-w-md">
          {t('account.session_timeout.body')}
        </p>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {PRESETS.map((m) => {
          const on = value === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => setPref('sessionIdleTimeoutMin', m)}
              className={
                'px-3 py-1.5 rounded-md text-[12.5px] font-medium border hairline transition-colors ' +
                (on
                  ? 'bg-[color:var(--accent)]/15 text-zinc-100 border-[color:var(--accent)]/40'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[.04]')
              }
            >
              {t('account.session_timeout.minutes', { n: m })}
            </button>
          );
        })}
        <span className="text-zinc-600">·</span>
        <input
          type="number"
          min={5}
          max={480}
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '') return;
            setPref('sessionIdleTimeoutMin', clamp(Number.parseInt(v, 10) || DEFAULT_MIN));
          }}
          className="w-20 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent tabnum"
        />
        <span className="text-[12.5px] text-zinc-400">{t('account.session_timeout.unit')}</span>
      </div>
      <p className="text-[11px] text-zinc-500 font-mono">{t('account.session_timeout.hint')}</p>
    </Card>
  );
}

function ActivityViewPrefsCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const [sysMax, setSysMax] = useState<SystemSettingsDTO | null>(null);
  useEffect(() => {
    // Lê o teto. Se o usuário não for admin, /admin/system dá 403 — nesse
    // caso usamos defaults conservadores só pra mostrar o input (não há
    // como saber o teto real sem expor um endpoint público).
    void api.getSystemSettings().then(setSysMax).catch(() => setSysMax(null));
  }, []);

  // Quando o user não personaliza, mostra o default do sistema com placeholder.
  const placeholderCount = sysMax?.activityRetentionMaxRows ?? 5000;
  const placeholderDays = sysMax?.activityRetentionDays ?? 90;

  return (
    <Card className="p-5 space-y-4">
      <div>
        <h2 className="text-[15px] font-medium">{t('activity_view.title')}</h2>
        <p className="text-[12.5px] text-zinc-500 mt-1 leading-relaxed">
          {t('activity_view.description_prefix')}
          {sysMax && (
            <span
              className="text-zinc-400 font-mono"
              // i18next interpola valores numa string só — sem JSX inline,
              // o que mantém o JSON simples e traduzível.
            >
              {t('activity_view.system_default', {
                events: sysMax.activityRetentionMaxRows,
                days: sysMax.activityRetentionDays,
              })}
            </span>
          )}
          .
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            {t('activity_view.show_up_to')}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={sysMax?.activityRetentionMaxRows ?? 1_000_000}
              value={prefs.activityViewMaxCount ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setPref(
                  'activityViewMaxCount',
                  v === '' ? undefined : Math.max(1, Number.parseInt(v, 10) || 1),
                );
              }}
              placeholder={String(placeholderCount)}
              className="w-28 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent tabnum"
            />
            <span className="text-[12.5px] text-zinc-400">{t('activity_view.events')}</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
            {t('activity_view.last_n')}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={sysMax?.activityRetentionDays ?? 3650}
              value={prefs.activityViewMaxDays ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setPref(
                  'activityViewMaxDays',
                  v === '' ? undefined : Math.max(1, Number.parseInt(v, 10) || 1),
                );
              }}
              placeholder={String(placeholderDays)}
              className="w-24 h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 ring-accent tabnum"
            />
            <span className="text-[12.5px] text-zinc-400">{t('activity_view.days')}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-3 border-t hairline">
        <span className="text-[11px] text-zinc-500 font-mono">{t('activity_view.clamped_hint')}</span>
        <ClearActivitiesButton />
      </div>
    </Card>
  );
}


/**
 * Botão "limpar feed" — apaga TODAS as atividades do workspace do
 * usuário corrente. Operação destrutiva, exige confirmação. Backend
 * faz `DELETE /api/activities` (sem filtros = limpa tudo do tenant).
 */
function ClearActivitiesButton() {
  const { t } = useTranslation('settings');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const handle = async () => {
    if (!confirm(t('clear_activities.confirm'))) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await api.clearActivities();
      setResult(t('clear_activities.result', { count: r.removed }));
      setTimeout(() => setResult(null), 4000);
    } catch (err) {
      setResult(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-3">
      {result && <span className="text-[11.5px] font-mono text-zinc-400">{result}</span>}
      <Btn variant="danger" size="sm" onClick={() => void handle()} disabled={busy}>
        <I.X size={11} /> {busy ? t('clear_activities.busy') : t('clear_activities.label')}
      </Btn>
    </div>
  );
}


/**
 * Card de notificações nativas do browser pra alertas.
 *
 * Estados de UX (3 cenários):
 *   1. Browser não suporta (SSR ou Safari muito antigo) — esconde card
 *   2. permission='default' → mostra botão "Permitir notificações"
 *      (requestPermission só funciona em user gesture; por isso o
 *      botão dispara em onClick)
 *   3. permission='granted' → mostra toggle (liga/desliga a preference)
 *   4. permission='denied' → mostra instrução pra reabilitar no browser
 *      (não conseguimos abrir o prompt de novo via API; depende do user
 *      ir em chrome://settings/content/notifications)
 */
function BrowserNotificationsCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    supported ? Notification.permission : 'denied',
  );
  // Resync periódico caso o user mude direto no browser.
  useEffect(() => {
    if (!supported) return;
    const id = setInterval(() => {
      if (Notification.permission !== permission) setPermission(Notification.permission);
    }, 5000);
    return () => clearInterval(id);
  }, [permission, supported]);

  const enabled = prefs.notificationsBrowserEnabled === true;

  const handleRequest = async () => {
    if (!supported) return;
    try {
      const p = await Notification.requestPermission();
      setPermission(p);
      if (p === 'granted') {
        setPref('notificationsBrowserEnabled', true);
        // Pequeno toast de confirmação via própria API.
        new Notification(t('browserNotif.welcome_title'), {
          body: t('browserNotif.welcome_body'),
          icon: '/favicon.svg',
          tag: 'scenter:welcome',
        });
        // Resumo dos alertas já abertos. Alertas antigos não re-disparam
        // notification por design (não inundar a cada page refresh), mas
        // queremos avisar UMA VEZ no momento que o user habilita pela
        // primeira vez — senão ele liga, vê "ok" e some um alerta crítico
        // de 6 dias atrás que ele nem sabia que tinha.
        try {
          const alerts = await api.listAlerts(false);
          const crit = alerts.filter((a) => a.severity === 'critical' && !a.resolvedAt);
          const warn = alerts.filter((a) => a.severity === 'warning' && !a.resolvedAt);
          if (crit.length + warn.length > 0) {
            const body = [
              crit.length > 0 ? t('browserNotif.summary_crit', { count: crit.length }) : '',
              warn.length > 0 ? t('browserNotif.summary_warn', { count: warn.length }) : '',
            ]
              .filter(Boolean)
              .join(' · ');
            const n = new Notification(t('browserNotif.summary_title'), {
              body,
              icon: '/favicon.svg',
              tag: 'scenter:welcome-summary',
              requireInteraction: crit.length > 0,
            });
            n.onclick = () => {
              window.focus();
              window.history.pushState({}, '', '/');
              window.dispatchEvent(new PopStateEvent('popstate'));
              n.close();
            };
          }
        } catch {
          // listAlerts não-essencial; falha silenciosa
        }
      }
    } catch {
      // ignore
    }
  };

  if (!supported) return null;

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between mb-1">
        <h3 className="text-[13px] font-medium text-zinc-100">
          {t('browserNotif.title')}
        </h3>
        <span className="text-[10.5px] font-mono uppercase tracking-wider text-zinc-500">
          {permission === 'granted'
            ? t('browserNotif.status_granted')
            : permission === 'denied'
              ? t('browserNotif.status_denied')
              : t('browserNotif.status_default')}
        </span>
      </div>
      <p className="text-[12px] text-zinc-500 mb-3 leading-snug">
        {t('browserNotif.description')}
      </p>

      {permission === 'default' && (
        <Btn variant="primary" size="md" onClick={() => void handleRequest()}>
          {t('browserNotif.request_button')}
        </Btn>
      )}

      {permission === 'granted' && (
        <label className="flex items-center gap-3 cursor-pointer">
          <button
            type="button"
            onClick={() => setPref('notificationsBrowserEnabled', !enabled)}
            className={`shrink-0 relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              enabled ? 'bg-emerald-500/70' : 'bg-zinc-700/50'
            }`}
            aria-label={enabled ? t('browserNotif.toggle_off') : t('browserNotif.toggle_on')}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                enabled ? 'translate-x-5' : 'translate-x-1'
              }`}
            />
          </button>
          <span className="text-[12.5px] text-zinc-300">
            {enabled ? t('browserNotif.toggle_on_label') : t('browserNotif.toggle_off_label')}
          </span>
        </label>
      )}

      {permission === 'denied' && (
        <p className="text-[12px] text-amber-300 leading-snug">
          {t('browserNotif.denied_hint')}
        </p>
      )}
    </Card>
  );
}


/**
 * Preferência de notificação de vulnerabilidades. Usuário marca quais
 * severidades quer receber por email. Recomendado: só `critical` — evita
 * avalanche. KEV já entra como `critical` via override no matcher.
 */
function VulnNotifyPrefsCard({
  prefs,
  setPref,
}: {
  prefs: UserPreferences;
  setPref: <K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) => void;
}) {
  const { t } = useTranslation('settings');
  const ALL: Array<{ key: 'critical' | 'high' | 'medium' | 'low'; label: string; hint: string; tone: string }> = [
    { key: 'critical', label: t('vuln_notify.severities.critical_label'), hint: t('vuln_notify.severities.critical_hint'), tone: 'text-rose-300' },
    { key: 'high', label: t('vuln_notify.severities.high_label'), hint: t('vuln_notify.severities.high_hint'), tone: 'text-orange-300' },
    { key: 'medium', label: t('vuln_notify.severities.medium_label'), hint: t('vuln_notify.severities.medium_hint'), tone: 'text-amber-300' },
    { key: 'low', label: t('vuln_notify.severities.low_label'), hint: t('vuln_notify.severities.low_hint'), tone: 'text-zinc-300' },
  ];
  const selected = new Set<string>(prefs.vulnNotifySeverities ?? ['critical']);
  // Flash "salvo ✓" por ~1.5s após cada toggle. Auto-save é silencioso por
  // design (já roda na atualização do tema/fonte/etc.) mas aqui a mudança
  // afeta volume de email — usuário precisa ver confirmação.
  const [savedFlash, setSavedFlash] = useState(false);
  const flashTimer = useRef<number | null>(null);
  const toggle = (k: 'critical' | 'high' | 'medium' | 'low') => {
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setPref('vulnNotifySeverities', Array.from(next) as ('critical' | 'high' | 'medium' | 'low')[]);
    setSavedFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setSavedFlash(false), 1500);
  };
  useEffect(() => {
    return () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, []);
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('vuln_notify.title')}</div>
          <p
            className="text-[12px] text-zinc-500 mt-1 leading-relaxed"
            dangerouslySetInnerHTML={{ __html: t('vuln_notify.description_html') }}
          />
        </div>
        <span
          className={`text-[11px] font-mono shrink-0 transition-opacity duration-200 ${
            savedFlash ? 'text-emerald-300 opacity-100' : 'opacity-0'
          }`}
          aria-live="polite"
        >
          {t('vuln_notify.saved_flash')}
        </span>
      </div>
      <div className="space-y-2">
        {ALL.map(({ key, label, hint, tone }) => (
          <label
            key={key}
            className="flex items-center gap-3 px-3 py-2 rounded-md hairline hover:bg-white/[.025] cursor-pointer"
          >
            <input
              type="checkbox"
              checked={selected.has(key)}
              onChange={() => toggle(key)}
              className="accent-[color:var(--accent)]"
            />
            <span className={`text-[13px] font-medium ${tone}`}>{label}</span>
            <span className="text-[11.5px] text-zinc-500 font-mono">· {hint}</span>
          </label>
        ))}
      </div>
      <div className="pt-2 border-t hairline text-[11px] text-zinc-500 font-mono">
        {t('vuln_notify.footer')} {selected.size === 0 && (
          <span className="text-amber-300">{t('vuln_notify.none_warning')}</span>
        )}
      </div>
    </Card>
  );
}


/**
 * Card de API keys — gerencia chaves usadas por integrações de terceiros
 * que consomem /api/v1. A key em claro só aparece UMA vez (no momento da
 * criação) com um aviso de "copie agora"; depois disso só o prefixo
 * (sk_xxxx…) fica visível pra identificar.
 */
function ApiKeysCard() {
  const { t } = useTranslation('settings');
  const [keys, setKeys] = useState<ApiKeyDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'user' | 'admin'>('user');
  const [newExpiresInDays, setNewExpiresInDays] = useState<string>('');
  const [revealedKey, setRevealedKey] = useState<{ key: string; prefix: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const reload = async () => {
    try {
      const rows = await api.listApiKeys();
      setKeys(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  const create = async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    setError(null);
    try {
      const expires = newExpiresInDays.trim() ? Number(newExpiresInDays) : undefined;
      const out = await api.createApiKey({
        name,
        role: newRole,
        ...(expires && Number.isFinite(expires) ? { expiresInDays: expires } : {}),
      });
      setRevealedKey({ key: out.key, prefix: out.prefix });
      setNewName('');
      setNewRole('user');
      setNewExpiresInDays('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id: string, name: string) => {
    if (!window.confirm(t('apikeys.confirm_revoke', { name }))) return;
    try {
      await api.revokeApiKey(id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyKey = async () => {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard pode falhar em contextos não-HTTPS — usuário copia manual
    }
  };

  const activeKeys = (keys ?? []).filter((k) => !k.revokedAt);
  const revokedKeys = (keys ?? []).filter((k) => k.revokedAt);

  return (
    <Card className="p-5 space-y-4">
      <div>
        <div className="text-[11px] uppercase tracking-wider text-zinc-500">
          {t('apikeys.title')}
        </div>
        <p className="text-[12.5px] text-zinc-500 mt-1">
          {t('apikeys.subtitle')}{' '}
          <a
            href="/api/v1/docs"
            target="_blank"
            rel="noreferrer"
            className="text-[color:var(--accent)] hover:underline"
          >
            {t('apikeys.docs_link')} →
          </a>
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono break-all">
          {error}
        </div>
      )}

      {/* Banner com a key recém-criada — só aparece UMA vez. Usuário tem que
          copiar agora, depois não tem como recuperar. */}
      {revealedKey && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
          <div className="flex items-center gap-2 text-[12px] text-amber-200">
            <strong>{t('apikeys.copy_now_title')}</strong>
          </div>
          <p className="text-[12px] text-amber-100/80">{t('apikeys.copy_now_hint')}</p>
          <div className="flex gap-2 items-stretch">
            <code className="flex-1 rounded border hairline bg-[#070709] px-2 py-1.5 text-[12px] font-mono text-zinc-100 break-all">
              {revealedKey.key}
            </code>
            <Btn variant="primary" size="sm" onClick={() => void copyKey()}>
              {copied ? t('apikeys.copied') : t('apikeys.copy')}
            </Btn>
          </div>
          <button
            type="button"
            onClick={() => setRevealedKey(null)}
            className="text-[11px] text-amber-200/70 hover:text-amber-100 underline"
          >
            {t('apikeys.dismiss')}
          </button>
        </div>
      )}

      {/* Form de criação — sem container interno (que ficava cinza horroroso
          no light mode). Os fields herdam o fundo do Card, separados do resto
          do conteúdo por um border-top sutil. */}
      <div className="pt-3 border-t hairline space-y-2">
        <div className="text-[11px] uppercase tracking-wider text-zinc-500">
          {t('apikeys.create_title')}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr,140px,120px,auto] gap-2 items-end">
          <div>
            <label className="text-[11px] text-zinc-500 block mb-1">
              {t('apikeys.field_name')}
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t('apikeys.placeholder_name')}
              maxLength={80}
              className="w-full rounded-md border hairline bg-white/[.02] px-2.5 py-1.5 text-[13px] ring-accent"
            />
          </div>
          <div>
            <label className="text-[11px] text-zinc-500 block mb-1">
              {t('apikeys.field_role')}
            </label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'user' | 'admin')}
              className="w-full rounded-md border hairline bg-white/[.02] px-2.5 py-1.5 text-[13px] ring-accent"
            >
              <option value="user">{t('apikeys.role_user')}</option>
              <option value="admin">{t('apikeys.role_admin')}</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-zinc-500 block mb-1">
              {t('apikeys.field_expires')}
            </label>
            <input
              type="number"
              min={1}
              max={3650}
              value={newExpiresInDays}
              onChange={(e) => setNewExpiresInDays(e.target.value)}
              placeholder={t('apikeys.placeholder_expires')}
              className="w-full rounded-md border hairline bg-white/[.02] px-2.5 py-1.5 text-[13px] ring-accent"
            />
          </div>
          <Btn
            variant="primary"
            size="md"
            onClick={() => void create()}
            disabled={!newName.trim() || creating}
          >
            {creating ? '…' : t('apikeys.create_btn')}
          </Btn>
        </div>
      </div>

      {/* Lista */}
      {keys === null ? (
        <div className="text-[12px] text-zinc-500 font-mono">{t('apikeys.loading')}</div>
      ) : activeKeys.length === 0 && revokedKeys.length === 0 ? (
        <div className="text-[12px] text-zinc-500 font-mono italic">{t('apikeys.empty')}</div>
      ) : (
        <div className="space-y-1.5">
          {activeKeys.map((k) => (
            <ApiKeyRow key={k.id} k={k} onRevoke={() => void revoke(k.id, k.name)} />
          ))}
          {revokedKeys.length > 0 && (
            <div className="pt-2 mt-2 border-t hairline space-y-1.5">
              <div className="text-[10.5px] uppercase tracking-wider text-zinc-600">
                {t('apikeys.revoked_section')}
              </div>
              {revokedKeys.map((k) => (
                <ApiKeyRow key={k.id} k={k} onRevoke={null} />
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}


function ApiKeyRow({
  k,
  onRevoke,
}: {
  k: ApiKeyDTO;
  onRevoke: (() => void) | null;
}) {
  const { t } = useTranslation('settings');
  const expired = k.expiresAt && new Date(k.expiresAt).getTime() < Date.now();
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 rounded-md border hairline bg-white/[.02] ${
        k.revokedAt ? 'opacity-50' : ''
      }`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-zinc-100 truncate">{k.name}</span>
          <code className="text-[11px] font-mono text-zinc-500">{k.prefix}…</code>
          {k.role === 'admin' && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              admin
            </span>
          )}
          {expired && !k.revokedAt && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
              {t('apikeys.expired_tag')}
            </span>
          )}
          {k.revokedAt && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-700/40 text-zinc-400 border border-zinc-600/40">
              {t('apikeys.revoked_tag')}
            </span>
          )}
        </div>
        <div className="text-[11px] text-zinc-500 font-mono mt-0.5">
          {t('apikeys.created_at', { date: fmtDateTime(k.createdAt) })}
          {k.lastUsedAt && (
            <>
              {' · '}
              {t('apikeys.last_used', { date: fmtDateTime(k.lastUsedAt) })}
            </>
          )}
          {k.expiresAt && (
            <>
              {' · '}
              {t('apikeys.expires_at', { date: fmtDateTime(k.expiresAt) })}
            </>
          )}
        </div>
      </div>
      {onRevoke && (
        <Btn variant="ghost" size="sm" onClick={onRevoke}>
          {t('apikeys.revoke')}
        </Btn>
      )}
    </div>
  );
}
