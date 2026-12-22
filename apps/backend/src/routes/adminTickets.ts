/**
 * Tickets de suporte — lado do admin/staff. Montado em `/api/admin/tickets`
 * atrás de `requireAuth` + `requireRole('admin')`. Visão GLOBAL: o staff
 * enxerga chamados de todos os workspaces (operador da plataforma).
 *
 * Endpoints:
 *   GET   /                → lista (filtros status/priority) + contadores
 *   GET   /:id             → detalhe + thread (inclui notas internas)
 *   POST  /:id/messages    → responde (pode ser nota interna)
 *   PATCH /:id             → muda status/prioridade
 *   GET   /:id/attachments/:aid → download via URL assinada
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { TicketStatusCounts } from '@repo/types';
import { prisma } from '@/lib/prisma';
import { requireAuth, requireRole } from '@/middlewares/requireAuth';
import { ValidationError, NotFoundError } from '@/lib/errors';
import { toAdminTicketDTO } from '@/lib/tickets';
import { getSignedDownloadUrl } from '@/lib/objectStorage';
import { notifyUserStaffReply, type TicketMailContext } from '@/lib/ticketMail';
import { t } from '@/lib/i18n';

const router = Router();
router.use(requireAuth, requireRole('admin'));

const statusSchema = z.enum(['open', 'pending', 'answered', 'resolved', 'closed']);
const prioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);

const replySchema = z.object({
  body: z.string().trim().min(1, 'backend-api:validation.empty_message').max(10_000),
  isInternal: z.boolean().optional(),
});

const patchSchema = z
  .object({ status: statusSchema.optional(), priority: prioritySchema.optional() })
  .refine((v) => v.status !== undefined || v.priority !== undefined, {
    message: 'backend-api:validation.nothing_to_update',
  });

const detailInclude = {
  server: { select: { publicId: true, label: true } },
  creator: { select: { name: true, email: true } },
  workspace: { select: { name: true } },
  messages: {
    orderBy: { createdAt: 'asc' as const },
    include: { author: { select: { name: true } }, attachments: true },
  },
} as const;

async function loadTicket(publicId: string) {
  const row = await prisma.ticket.findUnique({ where: { publicId }, include: detailInclude });
  if (!row) throw new NotFoundError(t('backend-api:tickets.not_found'));
  return row;
}

function mailContext(t: {
  publicId: string;
  number: string | null;
  subject: string;
  workspaceId: number;
}): TicketMailContext {
  return { publicId: t.publicId, number: t.number, subject: t.subject, workspaceId: t.workspaceId };
}

// ── GET / — lista + contadores ─────────────────────────────────────────
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
    const priorityFilter =
      typeof req.query.priority === 'string' ? req.query.priority : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);

    const where: { status?: string; priority?: string } = {};
    if (statusFilter !== 'all' && statusSchema.safeParse(statusFilter).success) {
      where.status = statusFilter;
    }
    if (priorityFilter && prioritySchema.safeParse(priorityFilter).success) {
      where.priority = priorityFilter;
    }

    const [rows, grouped] = await Promise.all([
      prisma.ticket.findMany({
        where,
        orderBy: { lastReplyAt: 'desc' },
        take: limit,
        include: {
          server: { select: { publicId: true, label: true } },
          creator: { select: { name: true, email: true } },
          workspace: { select: { name: true } },
          _count: { select: { messages: true } },
        },
      }),
      prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);

    const counts: TicketStatusCounts = {
      open: 0,
      pending: 0,
      answered: 0,
      resolved: 0,
      closed: 0,
      all: 0,
    };
    for (const g of grouped) {
      const n = g._count._all;
      counts.all += n;
      if (g.status in counts) counts[g.status as keyof TicketStatusCounts] = n;
    }

    res.json({ tickets: rows.map((r) => toAdminTicketDTO(r)), counts });
  } catch (err) {
    next(err);
  }
});

// ── GET /:id — detalhe ─────────────────────────────────────────────────
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ticket = await loadTicket((req.params.id ?? '').trim());
    res.json(toAdminTicketDTO(ticket, { includeMessages: true }));
  } catch (err) {
    next(err);
  }
});

// ── POST /:id/messages — resposta do staff (ou nota interna) ────────────
router.post('/:id/messages', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const ticket = await loadTicket((req.params.id ?? '').trim());
    const uid = req.user!.uid;
    const isInternal = parsed.data.isInternal ?? false;
    const now = new Date();

    await prisma.$transaction([
      prisma.ticketMessage.create({
        data: {
          ticketId: ticket.id,
          authorId: uid,
          authorRole: 'staff',
          body: parsed.data.body,
          isInternal,
        },
      }),
      // Nota interna não muda o status nem o relógio da thread (é invisível
      // ao usuário). Resposta pública → pending (aguardando o usuário).
      prisma.ticket.update({
        where: { id: ticket.id },
        data: isInternal
          ? {}
          : { status: ticket.status === 'closed' ? 'closed' : 'pending', lastReplyAt: now },
      }),
    ]);

    // Notifica o usuário só em resposta pública.
    if (!isInternal) {
      const creator = await prisma.user.findUnique({
        where: { id: ticket.creatorId },
        select: { name: true, email: true },
      });
      if (creator?.email) {
        void notifyUserStaffReply(mailContext(ticket), {
          toEmail: creator.email,
          toName: creator.name,
          body: parsed.data.body,
        });
      }
    }

    const fresh = await loadTicket(ticket.publicId);
    res.status(201).json(toAdminTicketDTO(fresh, { includeMessages: true }));
  } catch (err) {
    next(err);
  }
});

// ── PATCH /:id — status/prioridade ─────────────────────────────────────
router.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const ticket = await loadTicket((req.params.id ?? '').trim());
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: {
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
      },
    });
    const fresh = await loadTicket(ticket.publicId);
    res.json(toAdminTicketDTO(fresh, { includeMessages: true }));
  } catch (err) {
    next(err);
  }
});

// ── GET /:id/attachments/:aid — download via URL assinada ──────────────
router.get('/:id/attachments/:aid', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ticket = await loadTicket((req.params.id ?? '').trim());
    const att = await prisma.ticketAttachment.findFirst({
      where: { publicId: (req.params.aid ?? '').trim(), ticketId: ticket.id },
    });
    if (!att) throw new NotFoundError(t('backend-api:tickets.attachment_not_found'));
    const inline = req.query.disposition === 'inline';
    const url = await getSignedDownloadUrl('tickets', att.storageKey, {
      filename: att.filename,
      inline,
      contentType: att.contentType,
    });
    res.redirect(302, url);
  } catch (err) {
    next(err);
  }
});

export default router;
