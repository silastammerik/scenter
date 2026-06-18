/**
 * Detalhe de um chamado (usuário): cabeçalho com status/prioridade, thread
 * de mensagens com anexos e caixa de resposta. Notas internas do staff
 * nunca chegam aqui (filtradas no backend).
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { Card, Btn } from '@/components/ui';
import { api } from '@/lib/api';
import { navigateGlobal } from '@/lib/router';
import { useToast } from '@/components/Toast';
import type { TicketDTO } from '@repo/types';
import {
  StatusBadge,
  PriorityBadge,
  formatWhen,
  formatBytes,
  categoryLabel,
} from './ticketsUi';

const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.pdf';
const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function TicketDetailScreen({ ticketId }: { ticketId: string }) {
  const { t } = useTranslation('help');
  const navigate = navigateGlobal;
  const toast = useToast();
  const [ticket, setTicket] = useState<TicketDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);

  const load = async () => {
    try {
      setTicket(await api.getTicket(ticketId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  const closed = ticket?.status === 'closed';

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const accepted: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > MAX_FILE_BYTES) {
        toast.error(t('tickets.file_too_big', { name: f.name }));
        continue;
      }
      accepted.push(f);
    }
    setFiles((prev) => [...prev, ...accepted].slice(0, 5));
  };

  const send = async () => {
    if (reply.trim().length < 1 || sending) return;
    setSending(true);
    try {
      const updated = await api.replyTicket(ticketId, { body: reply.trim() });
      for (const f of files) {
        try {
          await api.uploadTicketAttachment(ticketId, f);
        } catch (e) {
          const msg = e instanceof Error ? e.message : '';
          toast.error(
            msg
              ? `${t('tickets.upload_failed', { name: f.name })} — ${msg}`
              : t('tickets.upload_failed', { name: f.name }),
          );
        }
      }
      setReply('');
      setFiles([]);
      // Recarrega pra trazer anexos recém-subidos junto da mensagem.
      if (files.length > 0) await load();
      else setTicket(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  if (error) {
    return (
      <div className="p-5 max-w-3xl mx-auto w-full">
        <BackLink onBack={() => navigate({ section: 'tickets' })} label={t('tickets.back_to_list')} />
        <Card className="p-4 text-[12.5px] text-rose-300">{error}</Card>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="p-5 max-w-3xl mx-auto w-full">
        <div className="text-[12.5px] text-zinc-500 py-8 text-center">{t('tickets.loading')}</div>
      </div>
    );
  }

  return (
    <div className="p-5 max-w-3xl mx-auto w-full">
      <BackLink onBack={() => navigate({ section: 'tickets' })} label={t('tickets.back_to_list')} />

      <div className="mb-4">
        <div className="flex items-center gap-2 mb-1.5">
          {ticket.number && (
            <span className="text-[12px] font-mono text-zinc-500">#{ticket.number}</span>
          )}
          <StatusBadge t={t} status={ticket.status} />
          <PriorityBadge t={t} priority={ticket.priority} />
        </div>
        <h1 className="text-[22px] font-medium tracking-tight">{ticket.subject}</h1>
        <div className="flex items-center gap-2 text-[11.5px] text-zinc-500 mt-1">
          <span>{categoryLabel(t, ticket.category)}</span>
          {ticket.serverLabel && (
            <>
              <span className="text-zinc-600">·</span>
              <span className="inline-flex items-center gap-1">
                <I.Server size={11} /> {ticket.serverLabel}
              </span>
            </>
          )}
          <span className="text-zinc-600">·</span>
          <span>{t('tickets.opened_at', { when: formatWhen(ticket.createdAt) })}</span>
        </div>
      </div>

      <div className="space-y-3 mb-5">
        {(ticket.messages ?? []).map((m) => (
          <MessageBubble
            key={m.id}
            ticketId={ticket.id}
            authorRole={m.authorRole}
            authorName={m.authorName}
            body={m.body}
            createdAt={m.createdAt}
            attachments={m.attachments}
            staffLabel={t('tickets.staff')}
            youLabel={t('tickets.you')}
          />
        ))}
      </div>

      {closed ? (
        <Card className="p-4 text-center text-[12.5px] text-zinc-400">
          {t('tickets.closed_notice')}
        </Card>
      ) : (
        <Card className="p-4">
          <span className="block text-[11.5px] text-zinc-400 mb-1">{t('tickets.reply_label')}</span>
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            rows={4}
            maxLength={10000}
            placeholder={t('tickets.reply_ph')}
            className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40 resize-y"
          />
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <label className="inline-flex items-center gap-1.5 text-[12px] text-zinc-300 px-2.5 py-1.5 rounded-md border hairline hover:bg-white/[.04] cursor-pointer">
              <I.Plus size={12} /> {t('tickets.add_file')}
              <input
                type="file"
                multiple
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.currentTarget.value = '';
                }}
              />
            </label>
            {files.map((f, i) => (
              <span
                key={`${f.name}-${i}`}
                className="inline-flex items-center gap-1.5 text-[11.5px] text-zinc-400 px-2 py-1 rounded bg-white/[.04]"
              >
                {f.name}
                <button
                  type="button"
                  onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                  className="text-zinc-500 hover:text-rose-300"
                >
                  <I.X size={11} />
                </button>
              </span>
            ))}
            <div className="ml-auto">
              <Btn
                variant="primary"
                onClick={() => void send()}
                disabled={reply.trim().length < 1 || sending}
              >
                {sending ? t('tickets.sending') : t('tickets.reply_send')}
              </Btn>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

function BackLink({ onBack, label }: { onBack: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="text-[12px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1 mb-3"
    >
      <I.ChevronL size={12} /> {label}
    </button>
  );
}

/** Bolha de mensagem — reutilizada nas telas de usuário e admin. */
export function MessageBubble({
  ticketId,
  authorRole,
  authorName,
  body,
  createdAt,
  attachments,
  staffLabel,
  youLabel,
  isInternal,
  attachmentUrl = api.ticketAttachmentUrl,
}: {
  ticketId: string;
  authorRole: 'user' | 'staff';
  authorName: string | null;
  body: string;
  createdAt: string;
  attachments: AttachmentLite[];
  staffLabel: string;
  youLabel: string;
  isInternal?: boolean;
  attachmentUrl?: (ticketId: string, attachmentId: string, opts?: { inline?: boolean }) => string;
}) {
  const isStaff = authorRole === 'staff';
  const [preview, setPreview] = useState<AttachmentLite | null>(null);
  const images = attachments.filter((a) => a.contentType.startsWith('image/'));
  const files = attachments.filter((a) => !a.contentType.startsWith('image/'));
  return (
    <div
      className={`rounded-lg border p-3.5 ${
        isInternal
          ? 'border-amber-500/30 bg-amber-500/[.06]'
          : isStaff
            ? 'border-[color:var(--accent)]/25 bg-[color:var(--accent-soft)]'
            : 'hairline bg-white/[.02]'
      }`}
    >
      <div className="flex items-center gap-2 mb-1.5">
        <span className="text-[12px] font-medium text-zinc-200">
          {authorName ?? (isStaff ? staffLabel : youLabel)}
        </span>
        <span
          className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded font-mono ${
            isStaff ? 'bg-[color:var(--accent)]/15 text-[color:var(--accent)]' : 'bg-white/[.05] text-zinc-400'
          }`}
        >
          {isStaff ? staffLabel : youLabel}
        </span>
        {isInternal && (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded font-mono bg-amber-500/15 text-amber-300">
            interna
          </span>
        )}
        <span className="ml-auto text-[11px] text-zinc-500">{formatWhen(createdAt)}</span>
      </div>
      <p className="text-[13px] text-zinc-200 whitespace-pre-wrap leading-relaxed">{body}</p>

      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2.5">
          {images.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setPreview(a)}
              title={a.filename}
              className="group relative h-[120px] w-[120px] rounded-md border hairline overflow-hidden bg-black/20 hover:border-[color:var(--accent)]/50"
            >
              <img
                src={attachmentUrl(ticketId, a.id, { inline: true })}
                alt={a.filename}
                loading="lazy"
                className="h-full w-full object-cover"
              />
              <span className="absolute inset-x-0 bottom-0 bg-black/55 text-[10px] text-zinc-200 px-1.5 py-0.5 truncate opacity-0 group-hover:opacity-100 transition-opacity">
                {a.filename}
              </span>
            </button>
          ))}
        </div>
      )}

      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2.5">
          {files.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setPreview(a)}
              className="inline-flex items-center gap-1.5 text-[11.5px] text-zinc-300 px-2 py-1 rounded border hairline hover:bg-white/[.04]"
            >
              <I.Eye size={11} />
              {a.filename}
              <span className="text-zinc-600">{formatBytes(a.size)}</span>
            </button>
          ))}
        </div>
      )}

      {preview && (
        <AttachmentLightbox
          att={preview}
          previewUrl={attachmentUrl(ticketId, preview.id, { inline: true })}
          downloadUrl={attachmentUrl(ticketId, preview.id)}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

interface AttachmentLite {
  id: string;
  filename: string;
  contentType: string;
  size: number;
}

/** Modal de preview (portal) — imagem em <img>, PDF em <iframe>. */
function AttachmentLightbox({
  att,
  previewUrl,
  downloadUrl,
  onClose,
}: {
  att: AttachmentLite;
  previewUrl: string;
  downloadUrl: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isImage = att.contentType.startsWith('image/');
  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex flex-col"
      onClick={onClose}
    >
      <div
        className="flex items-center gap-3 px-4 py-3 text-zinc-200"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-[13px] truncate flex-1">{att.filename}</span>
        <a
          href={downloadUrl}
          className="inline-flex items-center gap-1.5 text-[12px] px-2.5 py-1.5 rounded-md border hairline hover:bg-white/[.08]"
        >
          <I.CloudUp size={12} className="rotate-180" /> baixar
        </a>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md border hairline hover:bg-white/[.08]"
          aria-label="fechar"
        >
          <I.X size={14} />
        </button>
      </div>
      <div
        className="flex-1 min-h-0 px-4 pb-4 flex items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {isImage ? (
          <img
            src={previewUrl}
            alt={att.filename}
            className="max-h-full max-w-full object-contain rounded-md"
          />
        ) : (
          <iframe
            src={previewUrl}
            title={att.filename}
            className="w-full h-full bg-white rounded-md"
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
