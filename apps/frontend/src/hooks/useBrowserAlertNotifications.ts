/**
 * Hook de notificações nativas do browser pra eventos acionáveis: alertas
 * (abertos + resolvidos) e auto-apply de CVE (aplicado / reboot / pausado).
 *
 * Comportamento:
 *   - Quando uma activity nova chega via SSE com um kind em NOTIFY_KINDS,
 *     dispara `new Notification(...)` se permission estiver concedida E o
 *     user tiver habilitado nas preferências.
 *   - Faz dedup por activity.id usando o `tag` da Notification (mesmo
 *     tag → atualiza em vez de duplicar).
 *   - Alertas críticos (severity='crit') usam `requireInteraction=true`
 *     pra não sumir sozinhos depois de alguns segundos.
 *
 * Permission flow (UX):
 *   - `Notification.requestPermission()` SÓ funciona dentro de user gesture.
 *     Por isso expomos `requestPermission()` pra ser chamado num onClick
 *     de botão em Settings, nunca automaticamente no mount.
 *
 * Co-existe com:
 *   - `NotificationsBell` (sininho no topbar) — visual, dependente do dropdown estar aberto
 *   - `RecentActivityFeed` (home) — lista persistente
 *   - Aqui: notification fora-do-app, mesmo quando outra aba está focada
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useActivities } from '@/hooks/useServers';

// Kinds que disparam notificação nativa: alertas (abrir/resolver) + eventos
// acionáveis do auto-apply de CVE. `cve_autoapply_dryrun` fica DE FORA de
// propósito — é a simulação transitória da 1ª vez por servidor, viraria ruído.
const NOTIFY_KINDS = new Set<string>([
  'alert_opened',
  'alert_resolved',
  'cve_autoapply_applied',
  'cve_autoapply_reboot_needed',
  'cve_autoapply_skipped_stale',
]);

export interface UseBrowserAlertNotificationsResult {
  /** Permission atual do browser: 'default' | 'granted' | 'denied'. */
  permission: NotificationPermission;
  /** True quando o browser suporta a API (SSR e Safari antigos retornam false). */
  supported: boolean;
  /** Solicita permissão. CHAMAR DENTRO DE USER GESTURE (onClick). */
  requestPermission: () => Promise<NotificationPermission>;
}

export function useBrowserAlertNotifications(
  enabled: boolean,
): UseBrowserAlertNotificationsResult {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    supported ? Notification.permission : 'denied',
  );
  // Conjunto de activity IDs já processados. Inicializa null pra distinguir
  // "primeira carga" (não emite — seria spam de tudo que já existia) de
  // "atualização" (emite só pros realmente novos).
  const seenIds = useRef<Set<string> | null>(null);

  const { activities } = useActivities(30);

  useEffect(() => {
    if (!supported || !enabled || permission !== 'granted') return;
    if (activities.length === 0) {
      // Lista vazia: ainda não temos baseline. Não inicializa seen pra não
      // marcar "vazio" como baseline e disparar tudo na próxima fetch.
      return;
    }
    if (seenIds.current === null) {
      // Primeira carga com dados — seed sem emitir.
      seenIds.current = new Set(activities.map((a) => a.id));
      return;
    }
    for (const a of activities) {
      if (seenIds.current.has(a.id)) continue;
      seenIds.current.add(a.id);
      if (!NOTIFY_KINDS.has(a.kind)) continue;
      const isResolved = a.kind === 'alert_resolved';
      const titlePrefix = isResolved ? '✓ ' : '';
      const title = `${titlePrefix}${a.title}`;
      const body =
        a.serverLabel + (a.detail ? ` · ${a.detail}` : '');
      try {
        const n = new Notification(title, {
          body,
          // tag = id → mesma activity nunca duplica. Tb permite "atualizar"
          // a notificação ao receber alert_resolved depois do alert_opened
          // (mas usamos kind no tag pra diferenciar — queremos AS DUAS).
          tag: `scenter:activity:${a.id}`,
          icon: '/favicon.svg',
          // Crítico fica até o user dispensar manualmente.
          requireInteraction: a.severity === 'crit' && !isResolved,
          silent: false,
        });
        // Clicar na notification leva pra página da activity.
        n.onclick = () => {
          window.focus();
          window.history.pushState({}, '', `/activities/${a.id}`);
          window.dispatchEvent(new PopStateEvent('popstate'));
          n.close();
        };
      } catch {
        // Browser pode rejeitar (quota, modo privado restrito). Falha silenciosa.
      }
    }
  }, [activities, enabled, permission, supported]);

  // Re-sincroniza permission caso o user mude direto no browser (Settings
  // do Chrome → Site Settings). Listener leve, polling de 5s.
  useEffect(() => {
    if (!supported) return;
    const id = setInterval(() => {
      if (Notification.permission !== permission) {
        setPermission(Notification.permission);
      }
    }, 5000);
    return () => clearInterval(id);
  }, [permission, supported]);

  const requestPermission = useCallback(async (): Promise<NotificationPermission> => {
    if (!supported) return 'denied';
    try {
      const p = await Notification.requestPermission();
      setPermission(p);
      return p;
    } catch {
      return 'denied';
    }
  }, [supported]);

  return { permission, supported, requestPermission };
}
