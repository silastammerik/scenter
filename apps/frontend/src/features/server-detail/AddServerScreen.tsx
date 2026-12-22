/**
 * Tela "Adicionar servidor" — formulário simples (label/hostname/group),
 * cria o registro via `POST /api/servers` e mostra o comando de install
 * do agent na sequência. Polling do `AgentHeartbeatStatus` confirma
 * quando o agent fez o 1º heartbeat.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { agentInstallCommandFor, api, type InstallOs } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { Field } from '@/components/Field';
import { OsToggle } from '@/components/OsToggle';
import { AgentHeartbeatStatus } from '@/features/server-detail/AgentHeartbeatStatus';

export function AddServerScreen({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('server', { keyPrefix: 'add_server' });
  const [label, setLabel] = useState('');
  const [hostname, setHostname] = useState('');
  const [group, setGroup] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    id: string;
    hostname: string;
    agentToken: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [os, setOs] = useState<InstallOs>('linux');

  // Copy robusto: tenta navigator.clipboard (precisa de contexto seguro);
  // se falhar (HTTP, iframe sem permissão, etc.) cai pro execCommand legacy
  // que não precisa de permissão. Dá feedback "copiado!" por 1.5s.
  const copyCmd = async (text: string) => {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // ignora; tenta fallback
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const submit = async () => {
    setError(null);
    if (!label.trim() || !hostname.trim()) {
      setError(t('error_required'));
      return;
    }
    setSubmitting(true);
    try {
      const c = await api.createServer({
        label: label.trim(),
        hostname: hostname.trim(),
        group: group.trim() || null,
      });
      setCreated({ id: c.id, hostname: c.hostname, agentToken: c.agentToken });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (created) {
    const installCmd = agentInstallCommandFor(os, created.agentToken);
    const isWindows = os === 'windows';
    return (
      <div className="p-5 max-w-3xl mx-auto w-full space-y-4">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight">{t('title_created')}</h1>
          <p
            className="text-[13px] text-zinc-500 mt-0.5"
            dangerouslySetInnerHTML={{ __html: t('subtitle_created') }}
          />
        </div>
        <Card className="p-5 space-y-4">
          <div>
            <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500">
                {t(isWindows ? 'install_cmd_label_windows' : 'install_cmd_label', {
                  hostname: created.hostname,
                })}
              </div>
              <OsToggle value={os} onChange={setOs} />
            </div>
            <div className="rounded-md border hairline bg-[#070709] overflow-hidden">
              <div className="flex items-center justify-between h-9 px-3 border-b hairline bg-white/[.02]">
                <span className="font-mono text-[11px] text-zinc-500">
                  {isWindows ? t('windows_prompt_title') : `root@${created.hostname}`}
                </span>
                <button
                  type="button"
                  onClick={() => void copyCmd(installCmd)}
                  className="text-[11px] text-zinc-400 hover:text-[color:var(--accent)] inline-flex items-center gap-1"
                >
                  <I.Copy size={11} /> {copied ? t('copied') : t('copy')}
                </button>
              </div>
              <pre className="px-4 py-4 font-mono text-[12px] text-zinc-200 overflow-x-auto whitespace-pre-wrap break-all">
                <span className="text-[color:var(--accent)]">{isWindows ? 'PS>' : '$'}</span> {installCmd}
              </pre>
            </div>
            {isWindows && (
              <p className="text-[11.5px] text-zinc-500 mt-2 leading-relaxed">{t('windows_hint')}</p>
            )}
            <p
              className="text-[11.5px] text-zinc-500 mt-2 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: t('later_hint_html') }}
            />
          </div>

          <AgentHeartbeatStatus serverId={created.id} />

          <div className="flex justify-end items-center pt-4 border-t hairline">
            <Btn variant="primary" size="md" onClick={onDone}>
              {t('view_server')} <I.ArrowR size={13} />
            </Btn>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 space-y-4 max-w-2xl mx-auto w-full">
      <div>
        <h1 className="text-[22px] font-medium tracking-tight">{t('title_form')}</h1>
        <p className="text-[13px] text-zinc-500 mt-0.5">{t('subtitle_form')}</p>
      </div>

      <Card className="p-6 space-y-5">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label={t('field_label')} v={label} onChange={setLabel} />
          <Field label={t('field_group')} v={group} onChange={setGroup} />
          <div className="sm:col-span-2">
            <Field label={t('field_hostname')} v={hostname} onChange={setHostname} mono />
            <p className="text-[11px] text-zinc-500 font-mono mt-1">
              {t('hostname_example_prefix')}{' '}
              <span className="text-zinc-300">{t('hostname_example_host')}</span> {t('hostname_example_or')}{' '}
              <span className="text-zinc-300">{t('hostname_example_ip')}</span>
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
            {error}
          </div>
        )}

        <div className="flex justify-between items-center pt-2 border-t hairline">
          <Btn variant="ghost" size="md" onClick={onDone} disabled={submitting}>
            {t('cancel')}
          </Btn>
          <Btn variant="primary" size="md" onClick={() => void submit()} disabled={submitting}>
            {submitting ? t('submitting') : t('next_install')} <I.ArrowR size={13} />
          </Btn>
        </div>

        <p className="text-[11.5px] text-zinc-500 font-mono leading-relaxed">{t('footer_hint')}</p>
      </Card>
    </div>
  );
}
