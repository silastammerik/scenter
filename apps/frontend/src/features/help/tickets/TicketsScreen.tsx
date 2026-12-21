/**
 * Tela de chamados do usuário (dentro da Ajuda). Lista os chamados do
 * workspace e permite abrir um novo. Clicar num chamado navega pro detalhe
 * (`/help/tickets/:id`). Abrir um novo mostra o formulário inline.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { Card, Btn } from '@/components/ui';
import { api } from '@/lib/api';
import { navigateGlobal } from '@/lib/router';
import { useServers } from '@/hooks/useServers';
import { useToast } from '@/components/Toast';
import type { TicketDTO, TicketCategory, TicketPriority } from '@repo/types';
import {
  StatusBadge,
  formatWhen,
  categoryLabel,
  priorityLabel,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
} from './ticketsUi';

const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.pdf';
const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function TicketsScreen() {
  const { t } = useTranslation('help');
  const navigate = navigateGlobal;
  const [tickets, setTickets] = useState<TicketDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const reload = async () => {
    try {
      setTickets(await api.listTickets());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void reload();
    // Veio do painel da Ajuda com "#new" → abre o formulário direto e limpa
    // o hash pra não reabrir em navegações futuras.
    if (typeof window !== 'undefined' && window.location.hash === '#new') {
      setCreating(true);
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  return (
    <div className="p-5 max-w-4xl mx-auto w-full">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => navigate({ section: 'help' })}
            className="text-[12px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1 mb-1.5"
          >
            <I.ChevronL size={12} /> {t('tickets.back_to_help')}
          </button>
          <h1 className="text-[26px] font-medium tracking-tight">{t('tickets.title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-1">{t('tickets.subtitle')}</p>
        </div>
        {!creating && (
          <Btn variant="primary" size="md" onClick={() => setCreating(true)}>
            <I.Plus size={14} /> {t('tickets.new_btn')}
          </Btn>
        )}
      </div>

      {creating && (
        <NewTicketForm
          onCancel={() => setCreating(false)}
          onCreated={(ticket) => {
            setCreating(false);
            navigate({ section: 'ticket-detail', ticketId: ticket.number ?? ticket.id });
          }}
        />
      )}

      {error && (
        <Card className="p-4 text-[12.5px] text-rose-300 mb-3">{error}</Card>
      )}

      {!creating && tickets && tickets.length === 0 && (
        <Card className="p-8 text-center">
          <I.Box size={28} className="text-zinc-600 mx-auto mb-2" />
          <p className="text-[13px] text-zinc-400">{t('tickets.empty')}</p>
        </Card>
      )}

      {!creating && tickets && tickets.length > 0 && (
        <div className="space-y-2">
          {tickets.map((tk) => (
            <button
              key={tk.id}
              type="button"
              onClick={() => navigate({ section: 'ticket-detail', ticketId: tk.number ?? tk.id })}
              className="w-full text-left p-3.5 rounded-lg border hairline bg-white/[.02] hover:bg-white/[.04] transition-colors"
            >
              <div className="flex items-center gap-2 mb-1">
                {tk.number && (
                  <span className="text-[11px] font-mono text-zinc-500">#{tk.number}</span>
                )}
                <span className="text-[14px] text-zinc-100 font-medium truncate flex-1">
                  {tk.subject}
                </span>
                <StatusBadge t={t} status={tk.status} />
              </div>
              <div className="flex items-center gap-3 text-[11.5px] text-zinc-500">
                <span>{categoryLabel(t, tk.category)}</span>
                <span className="text-zinc-600">·</span>
                <span>{priorityLabel(t, tk.priority)}</span>
                <span className="text-zinc-600">·</span>
                <span>{t('tickets.message_count', { count: tk.messageCount })}</span>
                <span className="ml-auto">{formatWhen(tk.lastReplyAt)}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {!creating && tickets === null && !error && (
        <div className="text-[12.5px] text-zinc-500 py-8 text-center">{t('tickets.loading')}</div>
      )}
    </div>
  );
}

function NewTicketForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (ticket: TicketDTO) => void;
}) {
  const { t } = useTranslation('help');
  const toast = useToast();
  const { servers } = useServers();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<TicketCategory>('question');
  const [priority, setPriority] = useState<TicketPriority>('normal');
  const [serverId, setServerId] = useState<string>('');
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = useMemo(
    () => subject.trim().length >= 3 && body.trim().length >= 1 && !submitting,
    [subject, body, submitting],
  );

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

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const ticket = await api.createTicket({
        subject: subject.trim(),
        body: body.trim(),
        category,
        priority,
        serverId: serverId || null,
      });
      // Sobe anexos (se houver) ligados à 1ª mensagem.
      for (const f of files) {
        try {
          await api.uploadTicketAttachment(ticket.id, f);
        } catch (e) {
          const msg = e instanceof Error ? e.message : '';
          toast.error(
            msg
              ? `${t('tickets.upload_failed', { name: f.name })} — ${msg}`
              : t('tickets.upload_failed', { name: f.name }),
          );
        }
      }
      toast.success(t('tickets.created'));
      onCreated(ticket);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <Card className="p-5 mb-4">
      <h2 className="text-[15px] font-medium mb-3">{t('tickets.new_title')}</h2>
      <div className="space-y-3">
        <Field label={t('tickets.field_subject')}>
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={160}
            placeholder={t('tickets.field_subject_ph')}
            className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </Field>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label={t('tickets.field_category')}>
            <Select value={category} onChange={(v) => setCategory(v as TicketCategory)}>
              {TICKET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(t, c)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('tickets.field_priority')}>
            <Select value={priority} onChange={(v) => setPriority(v as TicketPriority)}>
              {TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {priorityLabel(t, p)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('tickets.field_server')}>
            <Select value={serverId} onChange={setServerId}>
              <option value="">{t('tickets.field_server_none')}</option>
              {servers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label={t('tickets.field_body')}>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            maxLength={10000}
            placeholder={t('tickets.field_body_ph')}
            className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40 resize-y"
          />
        </Field>

        <Field label={t('tickets.field_attachments')}>
          <div className="flex flex-wrap items-center gap-2">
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
          </div>
          <p className="text-[11px] text-zinc-600 mt-1">{t('tickets.attachments_hint')}</p>
        </Field>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Btn variant="ghost" onClick={onCancel} disabled={submitting}>
            {t('tickets.cancel')}
          </Btn>
          <Btn variant="primary" onClick={() => void submit()} disabled={!canSubmit}>
            {submitting ? t('tickets.sending') : t('tickets.send')}
          </Btn>
        </div>
      </div>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11.5px] text-zinc-400 mb-1">{label}</span>
      {children}
    </label>
  );
}

function Select({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40"
    >
      {children}
    </select>
  );
}
