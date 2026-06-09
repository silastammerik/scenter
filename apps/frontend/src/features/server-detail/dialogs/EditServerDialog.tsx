/**
 * Dialog de edição dos metadados do servidor (label, hostname, group,
 * port, username WHM, insecureTLS). Trocar credenciais de WHM (apiToken)
 * tem fluxo separado em `WhmCredentialsDialog` — não dá pra rotacionar
 * token aqui porque o backend precisa validar via probeVersion antes.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO, UpdateServerInput } from '@repo/types';
import { api } from '@/lib/api';
import { Btn } from '@/components/ui';
import { I } from '@/components/icons';
import { useModalGuard } from '@/lib/refreshGuard';

export function EditServerDialog({
  dto,
  onClose,
  onSaved,
}: {
  dto: ServerDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'edit_server_dialog' });
  useModalGuard();
  const [label, setLabel] = useState(dto.label);
  const [hostname, setHostname] = useState(dto.hostname);
  const [group, setGroup] = useState(dto.group ?? '');
  const [port, setPort] = useState(dto.port ? String(dto.port) : '');
  const [username, setUsername] = useState(dto.username ?? '');
  const [insecureTLS, setInsecureTLS] = useState(dto.insecureTLS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!label.trim()) return setError(t('errors.label_required'));
    if (!hostname.trim()) return setError(t('errors.hostname_required'));
    if (port && (!Number.isFinite(Number(port)) || Number(port) < 1 || Number(port) > 65535)) {
      return setError(t('errors.port_range'));
    }
    setSubmitting(true);
    try {
      // Monta o patch só com campos que mudaram — minimiza chance de
      // disparar a validação de hostname+port unique sem necessidade.
      const patch: UpdateServerInput = {};
      if (label.trim() !== dto.label) patch.label = label.trim();
      if (hostname.trim() !== dto.hostname) patch.hostname = hostname.trim();
      const newGroup = group.trim() || null;
      if (newGroup !== (dto.group ?? null)) patch.group = newGroup;
      const newPort = port.trim() ? Number.parseInt(port.trim(), 10) : null;
      if (newPort !== (dto.port ?? null)) patch.port = newPort;
      const newUser = username.trim() || null;
      if (newUser !== (dto.username ?? null)) patch.username = newUser;
      if (insecureTLS !== dto.insecureTLS) patch.insecureTLS = insecureTLS;
      if (Object.keys(patch).length === 0) {
        onClose();
        return;
      }
      await api.updateServer(dto.id, patch);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  // Pra servidores agent-only ou sem painel detectado, port/username não
  // fazem sentido — escondemos pra reduzir ruído.
  const hasPanel = dto.latestSnapshot?.panels?.length
    ? dto.latestSnapshot.panels.length > 0
    : !!dto.latestSnapshot?.cpanelVersion;
  const showWhmFields = hasPanel || dto.hasWhmCredentials;
  const hostnameOrPortChanged =
    hostname.trim() !== dto.hostname ||
    (port.trim() ? Number.parseInt(port.trim(), 10) : null) !== (dto.port ?? null);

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
        aria-label={t('close')}
      />
      <form
        onSubmit={submit}
        className="relative w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border hairline surface-1 shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <div className="flex items-center gap-2">
            <I.Settings size={14} className="text-zinc-400" />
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
        <div className="p-5 space-y-3 text-[13px]">
          <div>
            <label className="text-[12px] text-zinc-400 block mb-1">{t('field_label')}</label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          <div>
            <label className="text-[12px] text-zinc-400 block mb-1">{t('field_hostname')}</label>
            <input
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder={t('hostname_placeholder')}
              className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
            <div className="text-[11px] text-zinc-500 mt-1">{t('hostname_hint')}</div>
          </div>
          <div>
            <label className="text-[12px] text-zinc-400 block mb-1">{t('field_group')}</label>
            <input
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              placeholder={t('group_placeholder')}
              className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          {showWhmFields && (
            <>
              <div className="pt-2 border-t hairline">
                <div className="text-[11.5px] text-zinc-500 mb-2 uppercase tracking-wider font-mono">
                  {t('whm_section')}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[12px] text-zinc-400 block mb-1">{t('field_port')}</label>
                    <input
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      placeholder="2087"
                      className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
                    />
                  </div>
                  <div>
                    <label className="text-[12px] text-zinc-400 block mb-1">{t('field_username')}</label>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="root"
                      className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500/40"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-[12.5px] text-zinc-300 mt-2">
                  <input
                    type="checkbox"
                    checked={insecureTLS}
                    onChange={(e) => setInsecureTLS(e.target.checked)}
                  />
                  {t('insecure_tls_label')}
                </label>
                <div
                  className="text-[11px] text-zinc-500 mt-1"
                  dangerouslySetInnerHTML={{ __html: t('rotate_token_hint_html') }}
                />
              </div>
            </>
          )}
          {hostnameOrPortChanged && dto.hasWhmCredentials && (
            <div
              className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-[12px] text-amber-200"
              dangerouslySetInnerHTML={{ __html: t('host_changed_warning_html') }}
            />
          )}
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
              {error}
            </div>
          )}
        </div>
        <div className="px-5 h-12 border-t hairline flex items-center justify-end gap-2">
          <Btn type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
            {t('cancel')}
          </Btn>
          <Btn type="submit" variant="primary" size="sm" disabled={submitting}>
            {submitting ? t('saving') : t('save')}
          </Btn>
        </div>
      </form>
    </div>
  );
}
