/**
 * Painel de suporte do admin/staff. Visão global (todos os workspaces):
 * lista com filtros + contadores à esquerda, thread + ações à direita.
 * O staff responde, marca nota interna, e muda status/prioridade.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { Card, Btn } from '@/components/ui';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import type {
  AdminTicketDTO,
  TicketStatusCounts,
  TicketStatus,
  TicketPriority,
} from '@repo/types';
import { MessageBubble } from '@/features/help/tickets/TicketDetailScreen';
import {
  StatusBadge,
  PriorityBadge,
  formatWhen,
  categoryLabel,
  statusLabel,
  priorityLabel,
  TICKET_STATUSES,
  TICKET_PRIORITIES,
} from '@/features/help/tickets/ticketsUi';

type StatusFilter = TicketStatus | 'all';

export function AdminTicketsScreen() {
  const { t } = useTranslation('help');
  const toast = useToast();
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [tickets, setTickets] = useState<AdminTicketDTO[]>([]);
  const [counts, setCounts] = useState<TicketStatusCounts | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reloadList = async (keepSelection = true) => {
    setLoading(true);
    try {
      const res = await api.adminListTickets({ status: filter === 'all' ? undefined : filter });
      setTickets(res.tickets);
      setCounts(res.counts);
      if (!keepSelection && res.tickets.length > 0) setSelectedId(res.tickets[0]!.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reloadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const FILTERS: StatusFilter[] = ['all', ...TICKET_STATUSES];
  const countFor = (f: StatusFilter) =>
    f === 'all' ? counts?.all ?? 0 : counts?.[f] ?? 0;

  return (
    <div className="p-5 max-w-6xl mx-auto w-full">
      <div className="mb-4">
        <h1 className="text-[22px] font-medium tracking-tight">{t('tickets.admin_title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-1">{t('tickets.admin_subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-1.5 mb-4">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`text-[12px] px-2.5 py-1 rounded-md border transition-colors ${
              filter === f
                ? 'border-[color:var(--accent)]/40 bg-[color:var(--accent-soft)] text-zinc-100'
                : 'hairline text-zinc-400 hover:bg-white/[.04]'
            }`}
          >
            {f === 'all' ? t('tickets.filter_all') : statusLabel(t, f)}
            <span className="ml-1.5 text-zinc-500 font-mono">{countFor(f)}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-4">
        {/* Lista */}
        <div className="space-y-2">
          {loading && tickets.length === 0 && (
            <div className="text-[12.5px] text-zinc-500 py-6 text-center">{t('tickets.loading')}</div>
          )}
          {!loading && tickets.length === 0 && (
            <Card className="p-6 text-center text-[12.5px] text-zinc-400">
              {t('tickets.admin_empty')}
            </Card>
          )}
          {tickets.map((tk) => (
            <button
              key={tk.id}
              type="button"
              onClick={() => setSelectedId(tk.id)}
              className={`w-full text-left p-3 rounded-lg border transition-colors ${
                selectedId === tk.id
                  ? 'border-[color:var(--accent)]/40 bg-[color:var(--accent-soft)]'
                  : 'hairline bg-white/[.02] hover:bg-white/[.04]'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                {tk.number && (
                  <span className="text-[10.5px] font-mono text-zinc-500">#{tk.number}</span>
                )}
                <span className="text-[13px] text-zinc-100 font-medium truncate flex-1">
                  {tk.subject}
                </span>
                <StatusBadge t={t} status={tk.status} />
              </div>
              <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                <span className="truncate">{tk.creatorName}</span>
                {tk.workspaceName && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="truncate">{tk.workspaceName}</span>
                  </>
                )}
                <span className="ml-auto whitespace-nowrap">{formatWhen(tk.lastReplyAt)}</span>
              </div>
            </button>
          ))}
        </div>

        {/* Detalhe */}
        <div>
          {selectedId ? (
            <AdminTicketDetail
              key={selectedId}
              ticketId={selectedId}
              onChanged={() => void reloadList()}
            />
          ) : (
            <Card className="p-8 text-center text-[12.5px] text-zinc-400">
              {t('tickets.admin_pick')}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function AdminTicketDetail({
  ticketId,
  onChanged,
}: {
  ticketId: string;
  onChanged: () => void;
}) {
  const { t } = useTranslation('help');
  const toast = useToast();
  const [ticket, setTicket] = useState<AdminTicketDTO | null>(null);
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [sending, setSending] = useState(false);

  const load = async () => {
    try {
      setTicket(await api.adminGetTicket(ticketId));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  const send = async () => {
    if (reply.trim().length < 1 || sending) return;
    setSending(true);
    try {
      const updated = await api.adminReplyTicket(ticketId, {
        body: reply.trim(),
        isInternal: internal,
      });
      setTicket(updated);
      setReply('');
      setInternal(false);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const patch = async (data: { status?: TicketStatus; priority?: TicketPriority }) => {
    try {
      setTicket(await api.adminUpdateTicket(ticketId, data));
      onChanged();
      toast.success(t('tickets.updated'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  if (!ticket) {
    return (
      <Card className="p-8 text-center text-[12.5px] text-zinc-500">{t('tickets.loading')}</Card>
    );
  }

  return (
    <div>
      <Card className="p-4 mb-3">
        <div className="flex items-center gap-2 mb-1.5">
          {ticket.number && (
            <span className="text-[12px] font-mono text-zinc-500">#{ticket.number}</span>
          )}
          <StatusBadge t={t} status={ticket.status} />
          <PriorityBadge t={t} priority={ticket.priority} />
        </div>
        <h2 className="text-[18px] font-medium tracking-tight">{ticket.subject}</h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-zinc-500 mt-1.5">
          <span>{ticket.creatorName}</span>
          <span className="text-zinc-300">{ticket.creatorEmail}</span>
          {ticket.workspaceName && (
            <span className="inline-flex items-center gap-1">
              <I.Layers size={11} /> {ticket.workspaceName}
            </span>
          )}
          <span>{categoryLabel(t, ticket.category)}</span>
          {ticket.serverLabel && (
            <span className="inline-flex items-center gap-1">
              <I.Server size={11} /> {ticket.serverLabel}
            </span>
          )}
        </div>

        {/* Ações: status + prioridade */}
        <div className="flex flex-wrap items-end gap-3 mt-3 pt-3 border-t hairline">
          <label className="block">
            <span className="block text-[11px] text-zinc-400 mb-1">{t('tickets.set_status')}</span>
            <select
              value={ticket.status}
              onChange={(e) => void patch({ status: e.target.value as TicketStatus })}
              className="rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 py-1.5 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40"
            >
              {TICKET_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(t, s)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-[11px] text-zinc-400 mb-1">{t('tickets.set_priority')}</span>
            <select
              value={ticket.priority}
              onChange={(e) => void patch({ priority: e.target.value as TicketPriority })}
              className="rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 py-1.5 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40"
            >
              {TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {priorityLabel(t, p)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Card>

      <div className="space-y-3 mb-3">
        {(ticket.messages ?? []).map((m) => (
          <MessageBubble
            key={m.id}
            ticketId={ticket.id}
            authorRole={m.authorRole}
            authorName={m.authorName}
            body={m.body}
            createdAt={m.createdAt}
            attachments={m.attachments}
            isInternal={m.isInternal}
            staffLabel={t('tickets.staff')}
            youLabel={t('tickets.customer')}
            attachmentUrl={api.adminTicketAttachmentUrl}
          />
        ))}
      </div>

      <Card className="p-4">
        <textarea
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          rows={4}
          maxLength={10000}
          placeholder={internal ? t('tickets.internal_ph') : t('tickets.reply_ph')}
          className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40 resize-y"
        />
        <div className="flex items-center gap-3 mt-2">
          <label className="inline-flex items-center gap-1.5 text-[12px] text-zinc-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={internal}
              onChange={(e) => setInternal(e.target.checked)}
              className="accent-amber-500"
            />
            {t('tickets.internal_note')}
          </label>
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
    </div>
  );
}
