/**
 * Linha key/value compacta — usada nos cards do ServerOverview pra exibir
 * pares "label : valor" em ordem vertical. Mantém a label em uppercase
 * monoespaçada do mesmo jeito que os outros eyebrow do app.
 */

import type { ReactNode } from 'react';

export function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-zinc-500 uppercase tracking-wider text-[10.5px]">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}
