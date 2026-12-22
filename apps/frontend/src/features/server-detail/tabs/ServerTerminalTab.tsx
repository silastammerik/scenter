/**
 * Aba "Terminal" do ServerDetail — execução de comandos shell ad-hoc
 * via agent. Polling 1.2s enquanto há task ativa; auto-scroll do output
 * só quando o user já estava no fim (sticky-at-bottom). Histórico das
 * últimas 20 execuções no rodapé. Suporta atalho ⌃/⌘+Enter.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentTaskDTO, ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { HelpLink } from '@/components/HelpLink';
import { ScheduledShellSection } from '@/features/server-detail/ScheduledShellSection';

export function ServerTerminalTab({ dto }: { dto: ServerDTO }) {
  const { t } = useTranslation('server', { keyPrefix: 'terminal_tab' });
  // No Windows o comando roda no PowerShell do agent, não no bash.
  const isWindows = dto.osFamily === 'windows';
  const prompt = isWindows ? 'PS>' : '$';
  const [command, setCommand] = useState('');
  const [timeoutSec, setTimeoutSec] = useState<string>('300');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
  const [activeCommand, setActiveCommand] = useState<string>('');
  const [task, setTask] = useState<AgentTaskDTO | null>(null);
  const [history, setHistory] = useState<
    Array<{ id: number; command: string; status: AgentTaskDTO['status']; ok: boolean | null }>
  >([]);
  const outputRef = useRef<HTMLPreElement | null>(null);
  // Auto-scroll: só ancora no fim quando user já estava no fim. Se ele
  // rolou pra cima pra ler algo, não atrapalha.
  const autoScrollRef = useRef(true);

  // Polling enquanto há task ativa.
  useEffect(() => {
    if (activeTaskId == null) return;
    let mounted = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const tk = await api.getTask(dto.id, activeTaskId);
        if (!mounted) return;
        setTask(tk);
        if (tk.status === 'done' || tk.status === 'failed' || tk.status === 'expired') {
          setHistory((h) =>
            h.map((it) =>
              it.id === activeTaskId
                ? { ...it, status: tk.status, ok: tk.ok ?? null }
                : it,
            ),
          );
          return;
        }
      } catch {
        // silencia — tenta de novo
      }
      timer = window.setTimeout(poll, 1200);
    };
    void poll();
    return () => {
      mounted = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [activeTaskId, dto.id]);

  // Auto-scroll do output enquanto roda.
  useEffect(() => {
    const el = outputRef.current;
    if (!el || !autoScrollRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [task?.outputLog]);

  function handleOutputScroll(e: React.UIEvent<HTMLPreElement>) {
    const el = e.currentTarget;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    autoScrollRef.current = atBottom;
  }

  async function runCommand() {
    setError(null);
    const cmd = command.trim();
    if (!cmd) {
      setError(t('errors.empty'));
      return;
    }
    if (cmd.length > 8000) {
      setError(t('errors.too_long'));
      return;
    }
    const timeoutNum = Number(timeoutSec);
    if (!Number.isFinite(timeoutNum) || timeoutNum < 1 || timeoutNum > 7200) {
      setError(t('errors.bad_timeout'));
      return;
    }
    setBusy(true);
    try {
      const tk = await api.enqueueTask(dto.id, {
        tool: 'run_shell',
        params: { command: cmd, timeoutSec: Math.round(timeoutNum) },
      });
      setActiveTaskId(tk.id);
      setActiveCommand(cmd);
      setTask(tk);
      autoScrollRef.current = true;
      setHistory((h) => [
        { id: tk.id, command: cmd, status: tk.status, ok: null },
        ...h,
      ].slice(0, 20));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Ctrl/Cmd+Enter dispara o comando — atalho clássico.
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !busy && dto.agent.online) {
      e.preventDefault();
      void runCommand();
    }
  }

  const running =
    activeTaskId != null && (!task || task.status === 'pending' || task.status === 'claimed');
  const ok = task?.status === 'done' && task.ok !== false;
  const failed = task?.status === 'failed' || (task?.status === 'done' && task.ok === false);
  const expired = task?.status === 'expired';

  const exitCode = (() => {
    const out = task?.output;
    if (out && typeof out === 'object' && 'exitCode' in out) {
      const v = (out as Record<string, unknown>).exitCode;
      return typeof v === 'number' ? v : null;
    }
    return null;
  })();

  return (
    <div className="p-5 max-w-5xl mx-auto w-full space-y-4">
      {!dto.agent.online && (
        <Card className="p-3 text-[12.5px] text-amber-200 border border-amber-500/30 bg-amber-500/10">
          {t('agent_offline_warning')}
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="px-4 h-11 border-b hairline flex items-center justify-between">
          <h2 className="text-[14px] font-medium flex items-center gap-2">
            {t('title', { label: dto.label })}
            <HelpLink anchor="terminal" />
          </h2>
          <span className="text-[11.5px] font-mono text-zinc-500">{t('subtitle')}</span>
        </div>
        <div className="p-4 space-y-3">
          <textarea
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={t(isWindows ? 'placeholder_windows' : 'placeholder')}
            className="w-full min-h-[100px] max-h-[260px] rounded-md border hairline bg-[#070709] text-zinc-100 font-mono text-[12.5px] p-3 outline-none focus:ring-1 focus:ring-amber-500/40"
          />
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-[12px] text-zinc-400">
              <label htmlFor="run-shell-timeout" className="font-mono">
                {t('timeout_label')}
              </label>
              <input
                id="run-shell-timeout"
                type="number"
                min={1}
                max={7200}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(e.target.value)}
                className="w-20 rounded-md border hairline bg-[#070709] text-zinc-200 font-mono text-[12px] px-2 py-1 outline-none focus:ring-1 focus:ring-amber-500/40"
              />
              <span className="text-zinc-500">{t('timeout_unit')}</span>
              <span className="text-zinc-600 px-2">·</span>
              <span className="text-zinc-500 font-mono">{t('shortcut_hint')}</span>
            </div>
            <div className="flex items-center gap-2">
              {command && (
                <Btn variant="ghost" size="sm" onClick={() => setCommand('')} disabled={busy}>
                  {t('clear')}
                </Btn>
              )}
              <Btn
                variant="primary"
                size="md"
                disabled={!dto.agent.online || busy || running}
                onClick={runCommand}
              >
                <I.Refresh size={13} /> {busy ? t('enqueueing') : running ? t('running') : t('execute')}
              </Btn>
            </div>
          </div>
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
              {error}
            </div>
          )}
        </div>
      </Card>

      {activeTaskId != null && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  running
                    ? 'bg-amber-400 animate-pulse'
                    : ok
                      ? 'bg-emerald-400'
                      : 'bg-rose-400'
                }`}
              />
              <span className="text-[12px] font-mono text-zinc-400 truncate">
                {prompt} {activeCommand}
              </span>
            </div>
            <div className="text-[11.5px] font-mono text-zinc-500 flex items-center gap-2 shrink-0">
              {running && <span>{t('status_running')}</span>}
              {ok && <span className="text-emerald-300">{t('status_ok')}</span>}
              {failed && <span className="text-rose-300">{t('status_failed')}</span>}
              {expired && <span className="text-zinc-400">{t('status_expired')}</span>}
              {exitCode != null && <span>{t('exit_code', { code: exitCode })}</span>}
            </div>
          </div>
          <pre
            ref={outputRef}
            onScroll={handleOutputScroll}
            className="bg-[#070709] text-zinc-200 font-mono text-[12px] p-3 overflow-auto max-h-[480px] whitespace-pre-wrap break-words"
          >
            {task?.outputLog ?? t('waiting_claim')}
          </pre>
        </Card>
      )}

      {history.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">{t('history_title')}</h2>
            <span className="text-[11.5px] text-zinc-500">
              {t('history_count', { count: history.length })}
            </span>
          </div>
          <ul className="divide-y hairline">
            {history.map((h) => {
              const dotClass =
                h.status === 'pending' || h.status === 'claimed'
                  ? 'bg-amber-400 animate-pulse'
                  : h.ok === false || h.status === 'failed'
                    ? 'bg-rose-400'
                    : h.ok === true
                      ? 'bg-emerald-400'
                      : 'bg-zinc-500';
              return (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTaskId(h.id);
                      setActiveCommand(h.command);
                      autoScrollRef.current = true;
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-white/[.025] flex items-center gap-2"
                  >
                    <span className={`inline-block w-1.5 h-1.5 rounded-full ${dotClass}`} />
                    <span className="font-mono text-[12px] text-zinc-300 truncate flex-1">
                      {prompt} {h.command}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                      {h.status}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <ScheduledShellSection dto={dto} draftCommand={command} />
    </div>
  );
}
