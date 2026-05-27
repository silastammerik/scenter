/**
 * Sininho do topbar — dropdown com as atividades **não-lidas** (alertas
 * abertos/resolvidos, root logins, primeira coleta, etc).
 *
 * UX:
 *   • Bolinha vermelha no canto quando há atividades novas desde a
 *     última visita.
 *   • Dropdown lista APENAS atividades com `occurredAt > lastSeen` —
 *     se não houver, mostra "tudo em dia ✓".
 *   • Persistência server-side via `UserPreferences.notificationsLastSeenAt`
 *     (PATCH /api/auth/me/preferences). Funciona cross-device, sem
 *     localStorage.
 *   • Click em uma linha navega pra /activities/<id>.
 *   • Click-fora ou ESC fecha o dropdown.
 *   • Feed via `useActivities` (compartilhado com RecentActivityFeed,
 *     SSE-aware), com limite menor (20) pra dar margem ao filtro.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { StatusDot } from '@/components/ui';
import { api } from '@/lib/api';
import { getStoredToken } from '@/lib/auth';
import { formatAge, useActivities, useNowTick } from '@/hooks/useServers';

function severityToDot(sev: string): 'ok' | 'warn' | 'crit' | 'na' {
  switch (sev) {
    case 'crit':
      return 'crit';
    case 'warn':
      return 'warn';
    case 'ok':
      return 'ok';
    default:
      return 'na';
  }
}

export function NotificationsBell() {
  const { t } = useTranslation('dashboard');
  const [open, setOpen] = useState(false);
  const { activities, loading } = useActivities(20);
  const now = useNowTick();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // 0 = "ainda não carregou do server" → trate tudo como lido até a primeira
  // hidratação pra evitar bolinha vermelha flashando no boot.
  const [lastSeen, setLastSeen] = useState<number | null>(null);

  // Pull inicial das prefs pra pegar `notificationsLastSeenAt`. Só roda
  // se houver token — landing anônima não tem prefs.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!getStoredToken()) {
      setLastSeen(0);
      return;
    }
    let cancelled = false;
    void api
      .getPreferences()
      .then((prefs) => {
        if (cancelled) return;
        const iso = prefs.notificationsLastSeenAt;
        const ms = iso ? new Date(iso).getTime() : 0;
        setLastSeen(Number.isFinite(ms) ? ms : 0);
      })
      .catch(() => {
        if (!cancelled) setLastSeen(0);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Snapshot do `lastSeen` no momento em que o dropdown é aberto. Usado
  // pra filtrar o que mostrar enquanto o popover está visível — assim
  // o "marca como lido" ao abrir NÃO faz a lista esvaziar na hora.
  // Quando fechado, usamos `lastSeen` direto (pra contar bolinha vermelha).
  const [lastSeenAtOpen, setLastSeenAtOpen] = useState<number | null>(null);

  // Contagem da bolinha vermelha — usa lastSeen "vivo".
  // Enquanto `lastSeen === null` (pré-hidratação), nada conta como
  // não-lido (evita piscar antes do server responder).
  const unreadCountBadge = useMemo(() => {
    if (lastSeen === null) return 0;
    return activities.reduce(
      (n, a) => (new Date(a.occurredAt).getTime() > lastSeen ? n + 1 : n),
      0,
    );
  }, [activities, lastSeen]);

  // Lista renderizada dentro do dropdown — usa o snapshot. Se ainda não
  // abriu (snapshot null), cai pro lastSeen atual (mas isso só importa
  // visualmente quando o popover está fechado, e ele nem renderiza nesse
  // caso).
  const unread = useMemo(() => {
    const ref = lastSeenAtOpen ?? lastSeen;
    if (ref === null) return [];
    return activities.filter((a) => new Date(a.occurredAt).getTime() > ref);
  }, [activities, lastSeen, lastSeenAtOpen]);

  // Ao abrir o dropdown: (1) captura snapshot pra filtrar a lista,
  // (2) marca a mais recente como vista no server (best-effort). Usa o
  // timestamp da activity, não Date.now(), pra não engolir uma activity
  // que chegue no exato instante do click.
  // Ao fechar: limpa o snapshot pra próxima abertura recapturar.
  useEffect(() => {
    if (!open) {
      setLastSeenAtOpen(null);
      return;
    }
    if (activities.length === 0) return;
    // Captura o lastSeen atual (que será usado pelo filtro de exibição).
    // Só seta uma vez por abertura — `lastSeenAtOpen` permanece estável
    // enquanto `open` for true.
    setLastSeenAtOpen((prev) => (prev != null ? prev : (lastSeen ?? 0)));
    const newestMs = activities.reduce(
      (max, a) => Math.max(max, new Date(a.occurredAt).getTime()),
      0,
    );
    if (newestMs <= (lastSeen ?? 0)) return;
    const iso = new Date(newestMs).toISOString();
    setLastSeen(newestMs);
    if (getStoredToken()) {
      void api
        .updatePreferences({ notificationsLastSeenAt: iso })
        .catch(() => undefined);
    }
  }, [open, activities, lastSeen]);

  // Click fora / ESC fecham.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const tgt = e.target as Node;
      if (popoverRef.current?.contains(tgt) || buttonRef.current?.contains(tgt)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleRowClick = useCallback((activityPublicId: string) => {
    setOpen(false);
    history.pushState(null, '', `/activities/${activityPublicId}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, []);

  // Bolinha vermelha = não-lidas "ao vivo" (lastSeen atual).
  // Contagem do header do dropdown = não-lidas do snapshot (o que está
  // de fato sendo exibido na lista).
  const unreadCountList = unread.length;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative w-8 h-8 grid place-items-center rounded-md hover:bg-white/[.05] text-zinc-400"
        aria-label={t('topbar.notifications_aria')}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <I.Bell size={14} />
        {unreadCountBadge > 0 && (
          <>
            <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-rose-400" />
            <span className="absolute top-1 right-1 w-2.5 h-2.5 rounded-full bg-rose-400/40 animate-ping pointer-events-none" />
          </>
        )}
      </button>

      {open && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label={t('topbar.notifications_aria')}
          className="absolute right-0 top-full mt-1.5 w-[360px] max-w-[calc(100vw-1rem)] rounded-md border hairline surface-1 shadow-2xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between h-10 px-3 border-b hairline bg-white/[.02]">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-zinc-100">
                {t('home.activity.title')}
              </span>
              <span className="text-[10px] font-mono text-emerald-400">
                {t('home.activity.live_badge')}
              </span>
            </div>
            <span className="text-[11px] font-mono text-zinc-500">
              {unreadCountList > 0
                ? t('home.activity.count_events', { count: unreadCountList })
                : ''}
            </span>
          </div>

          <div className="nice-scroll max-h-[480px] overflow-auto">
            {loading && activities.length === 0 ? (
              <div className="px-3 py-6 text-center text-[12.5px] text-zinc-500">
                {t('home.activity.loading')}
              </div>
            ) : unread.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500 leading-relaxed">
                {activities.length === 0
                  ? t('home.activity.empty')
                  : t('home.activity.all_caught_up')}
              </div>
            ) : (
              <ul className="p-1">
                {unread.map((a, i) => {
                  const occurredMs = new Date(a.occurredAt).getTime();
                  return (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() => handleRowClick(a.id)}
                        className="w-full text-left flex gap-2.5 px-2.5 py-2 rounded-md transition-colors hover:bg-white/[.04] cursor-pointer bg-white/[.02]"
                        title={t('home.activity.row_tooltip_with_label', { label: a.serverLabel })}
                      >
                        <div className="shrink-0 mt-0.5">
                          <StatusDot kind={severityToDot(a.severity)} pulse={i < 1} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span className="text-[12.5px] truncate text-zinc-100 font-medium">
                              {a.title}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-500 truncate">
                            <span className="text-zinc-400">{a.serverLabel}</span>
                            {a.detail ? ` · ${a.detail}` : ''}
                          </div>
                          <div className="text-[10.5px] font-mono text-zinc-600 mt-0.5">
                            {t('home.activity.ago_relative', { age: formatAge(occurredMs, now) })}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Footer com link pro feed completo na home (que mostra lidas + não-lidas). */}
          <div className="border-t hairline px-3 h-9 flex items-center justify-end bg-white/[.02]">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                history.pushState(null, '', '/');
                window.dispatchEvent(new PopStateEvent('popstate'));
              }}
              className="text-[11.5px] text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1"
            >
              {t('topbar.notifications_see_all')} <I.ArrowR size={11} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
