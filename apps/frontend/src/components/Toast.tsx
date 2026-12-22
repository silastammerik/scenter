/**
 * Sistema de toast global — float top-right, auto-dismiss, stackable.
 *
 * API:
 *   1. Wrap a árvore com `<ToastProvider>` (no Dashboard root)
 *   2. Em qualquer componente abaixo: `const toast = useToast()`
 *   3. Dispara: `toast.success('Salvo')` / `toast.error('Falhou: X')` / `toast.info('...')`
 *
 * Cada toast auto-some depois de 3s (success/info) ou 5s (error — mais
 * tempo pro user ler o que deu errado). Stackable: múltiplos toasts
 * aparecem empilhados.
 *
 * Acessibilidade:
 *   - aria-live="polite" pro screen reader anunciar
 *   - role="status"
 *
 * Por que não usei uma lib (react-hot-toast, sonner): zero dep extra,
 * comportamento exatamente o que precisamos, e o estilo casa com o
 * design system do sCenter.
 */

import { useTranslation } from 'react-i18next';

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';

type ToastKind = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  /** Quando o user clica no X — remove antes do auto-dismiss. */
  dismissedAt?: number;
}

interface ToastAPI {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastAPI | null>(null);

export function useToast(): ToastAPI {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // No-op fallback quando usado fora do Provider — não quebra o app
    // (e em testes você pode renderizar componentes sem provider).
    return {
      success: () => undefined,
      error: () => undefined,
      info: () => undefined,
    };
  }
  return ctx;
}

const DISMISS_MS: Record<ToastKind, number> = {
  success: 3000,
  info: 3000,
  error: 5000,
};

const KIND_STYLES: Record<ToastKind, string> = {
  success: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-100',
  error: 'bg-rose-500/15 border-rose-500/40 text-rose-100',
  info: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-100',
};

const KIND_ICON: Record<ToastKind, string> = {
  success: '✓',
  info: 'ℹ',
  error: '⚠',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const push = useCallback((kind: ToastKind, message: string) => {
    const id = nextId.current++;
    setToasts((prev) => [...prev, { id, kind, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, DISMISS_MS[kind]);
  }, []);

  const api: ToastAPI = {
    success: (m) => push('success', m),
    error: (m) => push('error', m),
    info: (m) => push('info', m),
  };

  const { t: tr } = useTranslation('common');
  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="fixed top-4 right-4 z-[100] flex flex-col gap-2 pointer-events-none"
        aria-live="polite"
        role="status"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-md border px-3 py-2 shadow-lg min-w-[240px] max-w-[400px] flex items-start gap-2 text-[13px] backdrop-blur ${KIND_STYLES[t.kind]} animate-slide-in-right`}
          >
            <span className="font-mono text-[14px] leading-tight shrink-0">
              {KIND_ICON[t.kind]}
            </span>
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="opacity-60 hover:opacity-100 shrink-0 ml-1 text-[16px] leading-none"
              aria-label={tr('actions.close')}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
