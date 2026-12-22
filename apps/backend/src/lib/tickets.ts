/**
 * Helpers do sistema de tickets: gerador de número humano + serializadores
 * row→DTO. Compartilhado pelas rotas do usuário (`routes/tickets`) e do
 * admin (`routes/adminTickets`).
 */
import { randomInt } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import type {
  TicketDTO,
  TicketMessageDTO,
  TicketAttachmentDTO,
  AdminTicketDTO,
  TicketCategory,
  TicketPriority,
  TicketStatus,
} from '@repo/types';

/**
 * Gera um número humano de 8 dígitos único pro ticket (10000000–99999999).
 * `randomInt` é CSPRNG. Retry em colisão.
 */
export async function generateTicketNumber(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const number = String(randomInt(10_000_000, 100_000_000));
    const exists = await prisma.ticket.findUnique({ where: { number }, select: { id: true } });
    if (!exists) return number;
  }
  throw new Error('não foi possível gerar número de ticket único');
}

// ── Tipos das rows com includes que os serializadores esperam ──────────

interface AttachmentRow {
  publicId: string;
  filename: string;
  contentType: string;
  size: number;
  createdAt: Date;
}

interface MessageRow {
  publicId: string;
  authorRole: string;
  body: string;
  isInternal: boolean;
  createdAt: Date;
  author?: { name: string } | null;
  attachments?: AttachmentRow[];
}

interface TicketRow {
  publicId: string;
  number: string | null;
  subject: string;
  category: string;
  priority: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  lastReplyAt: Date;
  server?: { publicId: string; label: string } | null;
  messages?: MessageRow[];
  _count?: { messages: number };
}

export function toAttachmentDTO(a: AttachmentRow): TicketAttachmentDTO {
  return {
    id: a.publicId,
    filename: a.filename,
    contentType: a.contentType,
    size: a.size,
    createdAt: a.createdAt.toISOString(),
  };
}

export function toMessageDTO(m: MessageRow): TicketMessageDTO {
  return {
    id: m.publicId,
    authorRole: m.authorRole === 'staff' ? 'staff' : 'user',
    authorName: m.author?.name ?? null,
    body: m.body,
    isInternal: m.isInternal,
    createdAt: m.createdAt.toISOString(),
    attachments: (m.attachments ?? []).map(toAttachmentDTO),
  };
}

/**
 * Serializa um ticket. Quando `includeMessages` é true, anexa a thread.
 * `internal` controla se notas internas entram (true só no lado do admin).
 */
export function toTicketDTO(
  t: TicketRow,
  opts: { includeMessages?: boolean; internal?: boolean } = {},
): TicketDTO {
  const allMessages = t.messages ?? [];
  const visible = opts.internal ? allMessages : allMessages.filter((m) => !m.isInternal);
  const messageCount = opts.internal
    ? (t._count?.messages ?? allMessages.length)
    : visible.length;
  return {
    id: t.publicId,
    number: t.number,
    subject: t.subject,
    // 'billing' é categoria legada (removida): tickets antigos caem em 'other'.
    category: (t.category === 'billing' ? 'other' : t.category) as TicketCategory,
    priority: t.priority as TicketPriority,
    status: t.status as TicketStatus,
    serverId: t.server?.publicId ?? null,
    serverLabel: t.server?.label ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    lastReplyAt: t.lastReplyAt.toISOString(),
    messageCount,
    ...(opts.includeMessages ? { messages: visible.map(toMessageDTO) } : {}),
  };
}

interface AdminTicketRow extends TicketRow {
  workspaceId: number;
  creator?: { name: string; email: string } | null;
  workspace?: { name: string | null } | null;
}

export function toAdminTicketDTO(
  t: AdminTicketRow,
  opts: { includeMessages?: boolean } = {},
): AdminTicketDTO {
  return {
    ...toTicketDTO(t, { includeMessages: opts.includeMessages, internal: true }),
    creatorName: t.creator?.name ?? '—',
    creatorEmail: t.creator?.email ?? '—',
    workspaceId: t.workspaceId,
    workspaceName: t.workspace?.name ?? null,
  };
}
