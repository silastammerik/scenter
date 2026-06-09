/**
 * Modal de confirmação pra exclusão de servidor. Mostra exatamente o que
 * vai ser removido (snapshots, alertas, tasks) e exige digitar o nome do
 * servidor pra liberar o botão — proteção contra clique acidental.
 *
 * O backend já trata cascade no DB (FK onDelete: Cascade), limpa a fila
 * (repeatable + jobs pendentes) e dispara SSE `server:deleted`.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Btn } from '@/components/ui';
import { I } from '@/components/icons';
import { useModalGuard } from '@/lib/refreshGuard';

export function DeleteServerDialog({
  dto,
  onCancel,
  onDeleted,
}: {
  dto: ServerDTO;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation('server', { keyPrefix: 'delete_server_dialog' });
  useModalGuard();
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canDelete = confirmText.trim() === dto.label && !deleting;

  const handleDelete = async () => {
    if (!canDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteServer(dto.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        className="absolute inset-0"
        onClick={onCancel}
        aria-label={t('close')}
      />
      <div className="relative w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border hairline surface-1 shadow-2xl">
        <div className="flex items-center justify-between px-5 h-12 border-b hairline">
          <div className="flex items-center gap-2">
            <I.X size={14} className="text-rose-400" />
            <h2 className="text-[14px] font-medium">{t('title')}</h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-zinc-400 hover:text-zinc-200"
            aria-label={t('close')}
          >
            <I.X size={14} />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div
            className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-[12.5px] text-rose-200 leading-relaxed"
            dangerouslySetInnerHTML={{ __html: t('warning_html', { label: dto.label }) }}
          />
          <ul className="text-[12.5px] text-zinc-400 leading-relaxed space-y-1 list-disc pl-5">
            <li>{t('bullet1')}</li>
            <li>{t('bullet2')}</li>
            <li>{t('bullet3')}</li>
            <li>{t('bullet4')}</li>
            <li>{t('bullet5')}</li>
          </ul>
          <div
            className="text-[12px] text-zinc-500"
            dangerouslySetInnerHTML={{ __html: t('agent_uninstall_hint_html') }}
          />
          <div>
            <label
              className="text-[12px] text-zinc-400 block mb-1.5"
              dangerouslySetInnerHTML={{ __html: t('confirm_prompt_html', { label: dto.label }) }}
            />
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={dto.label}
              autoFocus
              className="w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] font-mono text-zinc-100 ring-accent"
            />
          </div>
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              {error}
            </div>
          )}
          <div className="flex justify-end items-center gap-2 pt-3 border-t hairline">
            <Btn variant="ghost" size="md" onClick={onCancel} disabled={deleting}>
              {t('cancel')}
            </Btn>
            <Btn
              variant="danger"
              size="md"
              onClick={() => void handleDelete()}
              disabled={!canDelete}
            >
              <I.X size={12} /> {deleting ? t('deleting') : t('delete')}
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}
