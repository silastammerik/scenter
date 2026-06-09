/**
 * Dialog pra adicionar credenciais WHM/Plesk/DirectAdmin a um servidor
 * que ainda não tem (ou pra recadastrar após rotação de token).
 * Backend valida o token via `probeVersion` antes de salvar.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Btn } from '@/components/ui';
import { I } from '@/components/icons';
import { Field } from '@/components/Field';
import { useModalGuard } from '@/lib/refreshGuard';

export function WhmCredentialsDialog({
  dto,
  onClose,
  onSuccess,
}: {
  dto: ServerDTO;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'whm_creds_dialog' });
  useModalGuard();
  // Default port/username come from the detected panel if available.
  const panel = dto.latestSnapshot?.panels[0];
  const defaultPort = panel?.port ?? 2087;
  const [port, setPort] = useState(String(defaultPort));
  const [username, setUsername] = useState('root');
  const [apiToken, setApiToken] = useState('');
  const [insecureTLS, setInsecureTLS] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!apiToken.trim()) {
      setError(t('error_token_required'));
      return;
    }
    setSubmitting(true);
    try {
      await api.addWhmCredentials(dto.id, {
        port: Number.parseInt(port, 10) || 2087,
        username: username.trim() || 'root',
        apiToken: apiToken.trim(),
        insecureTLS,
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const panelLabel =
    panel?.kind === 'cpanel' ? 'cPanel' : panel?.kind === 'plesk' ? 'Plesk' : panel?.kind === 'directadmin' ? 'DirectAdmin' : t('panel_label_default');

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0" onClick={onClose} aria-label={t('close')} />
      <form
        onSubmit={submit}
        className="relative w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border hairline surface-1 shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <div className="flex items-center gap-2">
            <I.Lock size={14} className="text-zinc-400" />
            <h2 className="text-[14px] font-medium">{t('title', { panel: panelLabel, label: dto.label })}</h2>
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
          {panel?.kind === 'cpanel' && (
            <div
              className="text-[12.5px] text-zinc-400 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: t('cpanel_hint_html') }}
            />
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('field_port')} v={port} onChange={setPort} mono />
            <Field label={t('field_username')} v={username} onChange={setUsername} mono />
          </div>
          <Field label={t('field_api_token')} v={apiToken} onChange={setApiToken} mono />
          <label className="flex items-start gap-3 p-3 rounded-md border hairline cursor-pointer">
            <input
              type="checkbox"
              checked={insecureTLS}
              onChange={(e) => setInsecureTLS(e.target.checked)}
              className="mt-0.5 accent-[color:var(--accent)]"
            />
            <div className="flex-1">
              <div className="text-[13px] text-zinc-100">{t('insecure_tls_title')}</div>
              <div className="text-[11.5px] text-zinc-500">{t('insecure_tls_hint')}</div>
            </div>
          </label>

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              {error}
            </div>
          )}

          <div className="flex justify-between items-center pt-3 border-t hairline">
            <Btn type="button" variant="ghost" size="md" onClick={onClose}>
              {t('cancel')}
            </Btn>
            <Btn type="submit" variant="primary" size="md" disabled={submitting} onClick={() => undefined}>
              {submitting ? t('submitting') : t('save')} <I.ArrowR size={13} />
            </Btn>
          </div>
        </div>
      </form>
    </div>
  );
}
