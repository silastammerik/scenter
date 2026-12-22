/**
 * Dialog do install do agent — gera token + comando curl. Inclui:
 *   - cópia do comando pra clipboard
 *   - botão "regenerar token" (invalida o atual)
 *   - polling do estado do agent (waiting → online) com animação de sucesso
 *     quando o 1º heartbeat chega
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { agentInstallCommandFor, api, type InstallOs } from '@/lib/api';
import { Btn } from '@/components/ui';
import { I } from '@/components/icons';
import { useModalGuard } from '@/lib/refreshGuard';
import { OsToggle } from '@/components/OsToggle';

export function AgentInstallDialog({
  dto,
  onClose,
}: {
  dto: ServerDTO;
  onClose: () => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'install_agent_dialog' });
  useModalGuard();
  const [token, setToken] = useState<string | null>(null);
  // Servidor que já reportou como Windows abre direto na aba Windows.
  const [os, setOs] = useState<InstallOs>(dto.osFamily === 'windows' ? 'windows' : 'linux');
  const isWindows = os === 'windows';
  const cmd = token ? agentInstallCommandFor(os, token) : null;
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  // True the moment the agent transitions from "never seen" to "online" while
  // this dialog is open. Drives the success animation + the optional auto-close.
  const wasInstalled = useRef(dto.agent.installed);
  const [justConnected, setJustConnected] = useState(false);
  useEffect(() => {
    if (!wasInstalled.current && dto.agent.installed && dto.agent.online) {
      setJustConnected(true);
    }
    wasInstalled.current = dto.agent.installed;
  }, [dto.agent.installed, dto.agent.online]);

  const load = useCallback(async () => {
    setError(null);
    try {
      // Backend returns the raw token; the install URL is built client-side
      // so it always points at the domain the user is actually using
      // (VITE_API_URL or the current origin in prod, Vite proxy in dev).
      const r = await api.getAgentInstall(dto.id);
      setToken(r.agentToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [dto.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async () => {
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // navigator.clipboard might be unavailable on insecure origins. Falls
      // back to a manual select-all hint — the user can copy from the <pre>.
    }
  };

  const regenerate = async () => {
    if (!confirm(t('regenerate_confirm'))) {
      return;
    }
    setRegenerating(true);
    try {
      await api.regenerateAgentToken(dto.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0" onClick={onClose} aria-label={t('close')} />
      <div className="relative w-full max-w-2xl max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border hairline surface-1 shadow-2xl">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <div className="flex items-center gap-2">
            <I.CloudUp size={14} className="text-zinc-400" />
            <h2 className="text-[14px] font-medium">{t('title', { label: dto.label })}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 grid place-items-center rounded hover:bg-white/[.05]"
            aria-label={t('close')}
          >
            <I.X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex justify-end">
            <OsToggle value={os} onChange={setOs} />
          </div>
          <div
            className="text-[12.5px] text-zinc-400 leading-relaxed"
            dangerouslySetInnerHTML={{
              __html: t(isWindows ? 'intro_windows_html' : 'intro_html', { hostname: dto.hostname }),
            }}
          />

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              {error}
            </div>
          )}

          <div className="rounded-md border hairline bg-[#070709] overflow-hidden">
            <div className="flex items-center justify-between h-9 px-3 border-b hairline bg-white/[.02]">
              <span className="font-mono text-[11px] text-zinc-500">
                {isWindows ? t('windows_prompt_title') : `root@${dto.hostname}`}
              </span>
              <button
                type="button"
                onClick={copy}
                disabled={!cmd}
                className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <I.Copy size={11} /> {copied ? t('copied') : t('copy')}
              </button>
            </div>
            <pre className="px-4 py-4 font-mono text-[12px] text-zinc-200 overflow-x-auto whitespace-pre-wrap break-all min-h-[60px]">
              {cmd ? (
                <>
                  <span className="text-[color:var(--accent)]">{isWindows ? 'PS>' : '$'}</span> {cmd}
                </>
              ) : (
                <span className="text-zinc-500">{t('loading_cmd')}</span>
              )}
            </pre>
          </div>

          <div className="rounded-md border hairline bg-white/[.02] px-3 py-2.5 text-[11.5px] text-zinc-400 font-mono leading-relaxed">
            <div className="text-zinc-200 mb-1">{t('what_installer_does')}</div>
            {isWindows ? (
              <>
                <div>{t('win_step1')}</div>
                <div dangerouslySetInnerHTML={{ __html: t('win_step2_html') }} />
                <div dangerouslySetInnerHTML={{ __html: t('win_step3_html') }} />
                <div dangerouslySetInnerHTML={{ __html: t('win_step4_html') }} />
                <div>{t('win_step5')}</div>
              </>
            ) : (
              <>
                <div>{t('step1')}</div>
                <div dangerouslySetInnerHTML={{ __html: t('step2_html') }} />
                <div dangerouslySetInnerHTML={{ __html: t('step3_html') }} />
                <div dangerouslySetInnerHTML={{ __html: t('step4_html') }} />
                <div>{t('step5')}</div>
              </>
            )}
          </div>

          {justConnected && (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-2.5 text-[12.5px] text-emerald-200 flex items-center gap-2 animate-pulse">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 pulse-ok" />
              {t('just_connected', { version: dto.agent.version ?? '?' })}
            </div>
          )}

          <div className="flex justify-between items-center pt-3 border-t hairline">
            <Btn variant="ghost" size="sm" onClick={() => void regenerate()} disabled={regenerating || !cmd}>
              <I.Refresh size={12} /> {regenerating ? t('regenerating') : t('regenerate')}
            </Btn>
            {/* Status pill matches the header badges: online=verde, offline=âmbar, never=cinza. */}
            {dto.agent.installed ? (
              dto.agent.online ? (
                <div className="inline-flex items-center gap-2 text-[11.5px] font-mono text-emerald-300">
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 pulse-ok" />
                  {t('agent_online', { version: dto.agent.version ?? '?' })}
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 text-[11.5px] font-mono text-amber-300">
                  <span className="inline-block w-2 h-2 rounded-full bg-amber-400" />
                  {t('agent_offline', { version: dto.agent.version ?? '?' })}
                </div>
              )
            ) : (
              <div className="inline-flex items-center gap-2 text-[11.5px] font-mono text-zinc-500">
                <span className="inline-block w-2 h-2 rounded-full bg-zinc-500 animate-pulse" />
                {t('agent_waiting_heartbeat')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
