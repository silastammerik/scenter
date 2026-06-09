/**
 * Modal-terminal: renderiza um log monoespaçado que vai crescendo, com
 * auto-scroll pra última linha. Usado pra mostrar `apt upgrade`, `dnf
 * upgrade`, etc, em tempo real.
 *
 * `tone` afeta a cor do dot/header:
 *   - running: amarelo pulsando
 *   - ok: verde
 *   - fail: vermelho
 *
 * Compartilhado entre features (Updates, Security fix, cPanel upgrade)
 * — vive em components/ pra evitar import cíclico.
 */

import { useEffect, useRef } from 'react';
import { I } from '@/components/icons';
import { useModalGuard } from '@/lib/refreshGuard';

export function TerminalModal({
  title,
  running,
  tone,
  log,
  onClose,
  onCancel,
  cancelling,
}: {
  title: string;
  running: boolean;
  tone: 'running' | 'ok' | 'fail';
  log: string;
  onClose: () => void;
  /** Quando presente E running=true, mostra botão pra cancelar a task
   *  no backend (marca expired). Usado pra destravar tasks órfãs (ex.:
   *  cpanel_upgrade onde upcp reiniciou serviços + matou run_tool). */
  onCancel?: () => void;
  cancelling?: boolean;
}) {
  // Pausa o auto-refresh enquanto o terminal está aberto (apply/upgrade ao vivo
  // não pode sumir por um reload de fundo).
  useModalGuard();
  const scrollRef = useRef<HTMLPreElement | null>(null);
  // Mantém o scroll na ponta enquanto novos chunks chegam, MAS só se o
  // usuário já está perto do fim (não quebra a leitura manual).
  const userScrolled = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!userScrolled.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [log]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    userScrolled.current = !nearBottom;
  };

  const dotColor =
    tone === 'running'
      ? 'bg-amber-400 animate-pulse'
      : tone === 'ok'
        ? 'bg-emerald-400'
        : 'bg-rose-400';

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        className="absolute inset-0"
        onClick={onClose}
        aria-label="Fechar"
      />
      <div className="relative w-full max-w-3xl rounded-lg border hairline surface-1 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`inline-block w-2 h-2 rounded-full ${dotColor} shrink-0`} />
            <h2 className="text-[13.5px] font-medium truncate">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-200"
            aria-label={running ? 'Fechar (a task continua em background)' : 'Fechar'}
            title={
              running
                ? 'Fechar — a task continua em background no servidor. Reabra pelo banner no header.'
                : 'Fechar'
            }
          >
            <I.X size={14} />
          </button>
        </div>
        <pre
          ref={scrollRef}
          onScroll={onScroll}
          className="flex-1 bg-black/80 p-4 text-[11.5px] font-mono text-zinc-200 leading-relaxed overflow-auto whitespace-pre-wrap break-all min-h-[280px]"
        >
          {log || (running ? '⏳ aguardando primeira saída do agent…' : '(vazio)')}
          {running && <span className="inline-block w-2 h-3.5 ml-0.5 bg-zinc-300 animate-pulse align-text-bottom" />}
        </pre>
        <div className="px-5 h-10 border-t hairline flex items-center justify-between text-[11px] text-zinc-500 font-mono shrink-0 gap-3">
          <span className="truncate">
            {running
              ? 'streaming · pode fechar — continua em background'
              : `${log.length.toLocaleString('pt-BR')} chars`}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            {running && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={cancelling}
                className="text-rose-300 hover:text-rose-200 disabled:opacity-50"
                title="Marca a task como expirada no sCenter. O processo no servidor pode continuar rodando — use o Terminal pra verificar."
              >
                {cancelling ? 'cancelando…' : 'cancelar task'}
              </button>
            )}
            {!running && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(log);
                }}
                className="text-zinc-400 hover:text-zinc-200"
              >
                copiar log
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
