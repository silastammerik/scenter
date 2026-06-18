/**
 * Helpers de UI compartilhados pelas telas de tickets (usuário + admin):
 * mapas de label/tom pra status/prioridade/categoria, badge de status, e
 * formatadores (data, tamanho de arquivo).
 */
import type { TFunction } from 'i18next';
import { Badge } from '@/components/ui';
import type {
  TicketStatus,
  TicketPriority,
  TicketCategory,
} from '@repo/types';

type BadgeTone = 'neutral' | 'ok' | 'warn' | 'crit' | 'accent' | 'panel';

export const STATUS_TONE: Record<TicketStatus, BadgeTone> = {
  open: 'accent',
  pending: 'warn',
  answered: 'accent',
  resolved: 'ok',
  closed: 'neutral',
};

export const PRIORITY_TONE: Record<TicketPriority, BadgeTone> = {
  low: 'neutral',
  normal: 'neutral',
  high: 'warn',
  urgent: 'crit',
};

export const TICKET_STATUSES: TicketStatus[] = [
  'open',
  'pending',
  'answered',
  'resolved',
  'closed',
];
export const TICKET_PRIORITIES: TicketPriority[] = ['low', 'normal', 'high', 'urgent'];
export const TICKET_CATEGORIES: TicketCategory[] = [
  'technical',
  'billing',
  'question',
  'other',
];

export function statusLabel(t: TFunction, s: TicketStatus): string {
  return t(`tickets.status.${s}`, { defaultValue: s });
}
export function priorityLabel(t: TFunction, p: TicketPriority): string {
  return t(`tickets.priority.${p}`, { defaultValue: p });
}
export function categoryLabel(t: TFunction, c: TicketCategory): string {
  return t(`tickets.category.${c}`, { defaultValue: c });
}

export function StatusBadge({ t, status }: { t: TFunction; status: TicketStatus }) {
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{statusLabel(t, status)}</Badge>
  );
}

export function PriorityBadge({ t, priority }: { t: TFunction; priority: TicketPriority }) {
  return (
    <Badge tone={PRIORITY_TONE[priority] ?? 'neutral'}>{priorityLabel(t, priority)}</Badge>
  );
}

/** Data curta legível em pt-BR-ish (usa o locale ativo do browser). */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
