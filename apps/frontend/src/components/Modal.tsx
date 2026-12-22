/**
 * Modal genérico — overlay + container centralizado com header (title + X)
 * e área de conteúdo. Click no backdrop OU no X chama `onClose`.
 *
 * Acessibilidade: usa `role="dialog"` + `aria-modal="true"`. O backdrop
 * é um `<button>` invisível absoluto pra trap-de-clique funcionar sem
 * div interativa (a11y-correct).
 *
 * Limite: max-width = `max-w-lg`, max-height = viewport - 2rem com
 * overflow-y auto pra conteúdo longo.
 */

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { useModalGuard } from '@/lib/refreshGuard';

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation('common');
  // Enquanto este modal está montado, pausa o auto-refresh (SSE/polling) pra
  // não re-renderizar a tela por baixo e fechar o pop-up.
  useModalGuard();
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        className="absolute inset-0"
        onClick={onClose}
        aria-label={t('actions.close')}
      />
      <div className="relative w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border hairline surface-1 shadow-2xl">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <h2 className="text-[14px] font-medium">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-200"
            aria-label={t('actions.close')}
          >
            <I.X size={14} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
