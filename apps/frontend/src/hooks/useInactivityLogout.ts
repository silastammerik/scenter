// useInactivityLogout — auto-logout depois de N minutos sem interação.
//
// Por que: sCenter é produto de segurança. Tela aberta no notebook esquecido
// = acesso total à frota. Best practice OWASP é encerrar sessão por
// inatividade independente do TTL do token.
//
// Como: ouve mousemove/keydown/click/scroll/touchstart na janela. Cada
// evento reseta um timer. Quando o timer estoura, chama onTimeout (que
// dispara logout + toast).
//
// Não persiste estado: se o usuário recarregar a página antes do timeout,
// o timer reinicia. Isso é OK — o TTL do JWT no servidor é a segunda
// camada (Fase A: 1d; Fase B: 15min de access token).

import { useEffect, useRef } from 'react';

export interface InactivityOptions {
  /** Minutos sem interação até disparar onTimeout. */
  timeoutMinutes: number;
  /** Chamado quando o timer estoura. Faça logout aqui. */
  onTimeout: () => void;
  /** Quando false, hook fica inerte (ex: usuário não logado). */
  enabled?: boolean;
}

// Eventos que contam como "atividade do usuário". Mouse, teclado, toque
// e scroll cobrem 99% dos casos sem comer CPU listening pra coisa demais.
const ACTIVITY_EVENTS = [
  'mousemove',
  'mousedown',
  'keydown',
  'touchstart',
  'scroll',
  'click',
] as const;

export function useInactivityLogout({
  timeoutMinutes,
  onTimeout,
  enabled = true,
}: InactivityOptions): void {
  // Guarda o callback num ref pra não reiniciar o effect quando o caller
  // recria a função em cada render.
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined') return;

    const timeoutMs = Math.max(60_000, timeoutMinutes * 60_000); // mín. 1min

    let timerId: number | undefined;
    let fired = false;

    const resetTimer = () => {
      if (fired) return; // já estourou: ignora atividade pós-logout
      if (timerId !== undefined) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        fired = true;
        onTimeoutRef.current();
      }, timeoutMs);
    };

    // Throttle leve: vários mousemove num segundo só agendam 1 reset.
    let lastReset = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastReset < 1000) return;
      lastReset = now;
      resetTimer();
    };

    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, onActivity, { passive: true });
    }
    resetTimer(); // arma o timer no mount

    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, onActivity);
      }
    };
  }, [enabled, timeoutMinutes]);
}
