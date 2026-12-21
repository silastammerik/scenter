/**
 * Painel de chamados exibido no índice da Ajuda. Mostra os chamados em
 * aberto do usuário (preview) + botão "Abrir chamado". Clicar num chamado
 * abre o detalhe; "Abrir chamado" vai pra lista já com o formulário aberto.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { Card, Btn } from '@/components/ui';
import { api } from '@/lib/api';
import { navigateGlobal } from '@/lib/router';
import type { TicketDTO } from '@repo/types';
import { StatusBadge, formatWhen } from './ticketsUi';

/** Quantos chamados abertos mostrar no preview antes do "ver todos". */
const PREVIEW_LIMIT = 4;

export function HelpTicketsPanel() {
  const { t } = useTranslation('help');
  const [tickets, setTickets] = useState<TicketDTO[] | null>(null);

  useEffect(() => {
    let alive = true;
    void api
      .listTickets()
      .then((rows) => {
        if (alive) setTickets(rows);
      })
      .catch(() => {
        if (alive) setTickets([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Considera "aberto" tudo que não foi encerrado.
  const open = (tickets ?? []).filter((tk) => tk.status !== 'closed');
  const preview = open.slice(0, PREVIEW_LIMIT);

  // Vai pra lista já com o formulário aberto (TicketsScreen lê o "#new").
  const openNew = () => navigateGlobal({ section: 'tickets' }, '#new');

  return (
    <Card className="p-4 mb-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg grid place-items-center bg-[color:var(--accent)]/15 text-[color:var(--accent)] shrink-0">
            <I.Bell size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[14.5px] font-medium text-zinc-100">{t('tickets.title')}</h2>
            <p className="text-[12px] text-zinc-500 truncate">{t('tickets.panel_desc')}</p>
          </div>
        </div>
        <Btn variant="primary" size="md" onClick={openNew}>
          <I.Plus size={14} /> {t('tickets.new_btn')}
        </Btn>
      </div>

      {tickets === null ? (
        <div className="text-[12px] text-zinc-500 py-3 text-center">{t('tickets.loading')}</div>
      ) : open.length === 0 ? (
        <div className="text-[12.5px] text-zinc-500 py-2">{t('tickets.panel_empty')}</div>
      ) : (
        <div className="space-y-1.5">
          {preview.map((tk) => (
            <button
              key={tk.id}
              type="button"
              onClick={() =>
                navigateGlobal({ section: 'ticket-detail', ticketId: tk.number ?? tk.id })
              }
              className="w-full text-left px-3 py-2 rounded-md border hairline hover:bg-white/[.04] transition-colors flex items-center gap-2.5"
            >
              {tk.number && (
                <span className="text-[10.5px] font-mono text-zinc-500 shrink-0">#{tk.number}</span>
              )}
              <span className="text-[13px] text-zinc-100 truncate flex-1">{tk.subject}</span>
              <span className="text-[11px] text-zinc-500 hidden sm:inline shrink-0">
                {formatWhen(tk.lastReplyAt)}
              </span>
              <StatusBadge t={t} status={tk.status} />
            </button>
          ))}
          <button
            type="button"
            onClick={() => navigateGlobal({ section: 'tickets' })}
            className="w-full text-left px-3 py-1.5 text-[12px] text-[color:var(--accent)] hover:underline inline-flex items-center gap-1"
          >
            {open.length > preview.length
              ? t('tickets.panel_see_all_count', { count: open.length })
              : t('tickets.panel_see_all')}
            <I.ChevronR size={11} />
          </button>
        </div>
      )}
    </Card>
  );
}
