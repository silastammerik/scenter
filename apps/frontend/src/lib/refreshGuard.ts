/**
 * Guard global de auto-refresh.
 *
 * Problema: o live update (SSE/heartbeat ~60s + polling) recarrega a lista de
 * servidores, o que troca o `dto` do ServerDetail e re-renderiza a tela —
 * fechando modais/pop-ups abertos e jogando o usuário de volta pra Visão geral.
 *
 * Solução: enquanto QUALQUER modal está aberto, pausamos os reloads automáticos.
 * Mantemos uma contagem de modais abertos (vários podem coexistir). Quando o
 * último fecha, notificamos os assinantes pra fazerem UM reload (flush) e
 * ficarem em dia. Reload manual (clique do usuário) não passa por aqui.
 */

import { useEffect } from 'react';

let openCount = 0;
const resumeListeners = new Set<() => void>();

/** Há algum modal aberto agora? (auto-refresh deve ficar suspenso) */
export function isRefreshPaused(): boolean {
  return openCount > 0;
}

/**
 * Marca um modal como aberto e devolve a função de release (idempotente).
 * Quando o contador zera, dispara os listeners de "resume".
 */
export function acquireRefreshPause(): () => void {
  openCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openCount = Math.max(0, openCount - 1);
    if (openCount === 0) {
      for (const fn of resumeListeners) fn();
    }
  };
}

/** Assina o evento "último modal fechou" (pra fazer o flush do reload pendente). */
export function onRefreshResume(fn: () => void): () => void {
  resumeListeners.add(fn);
  return () => resumeListeners.delete(fn);
}

/**
 * Hook pra componentes de modal: enquanto montado, pausa o auto-refresh.
 * Plugado nos modais compartilhados (Modal, TerminalModal) → cobre todos os
 * pop-ups do app sem tocar em cada tela.
 */
export function useModalGuard(active: boolean = true): void {
  useEffect(() => {
    if (!active) return;
    const release = acquireRefreshPause();
    return release;
  }, [active]);
}
