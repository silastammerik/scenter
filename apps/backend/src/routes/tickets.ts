/**
 * Tickets de suporte — lado do usuário. Montado em `/api/tickets` atrás de
 * `requireAuth`. Tudo escopado pelo workspace do token (multi-tenant): um
 * usuário vê e cria chamados do próprio workspace.
 *
 * Endpoints:
 *   GET    /                    → lista os chamados do workspace
 *   POST   /                    → abre um chamado (+ 1ª mensagem)
 *   GET    /:id                 → detalhe + thread (sem notas internas)
 *   POST   /:id/messages        → responde o chamado
 *   POST   /:id/attachments     → anexa arquivo (multipart) à última mensagem
 *   GET    /:id/attachments/:aid → redirect 302 pra URL assinada de download
 */
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { workspaceId } from '@/lib/tenant';
import { ValidationError, NotFoundError } from '@/lib/errors';
import { generateTicketNumber, toTicketDTO } from '@/lib/tickets';
import { uploadObject, getSignedDownloadUrl } from '@/lib/objectStorage';
import { ALLOWED_CONTENT_TYPES, processAttachment } from '@/lib/ticketAttachments';
import {
  notifyStaffNewTicket,
  notifyStaffUserReply,
  type TicketMailContext,
} from '@/lib/ticketMail';
import { t } from '@/lib/i18n';

const router = Router();

// Upload em memória — anexos de ticket são pequenos (prints/PDFs). Limite
// duro de 10MB por arquivo; imagens são comprimidas antes de gravar no S3.
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES } });

const categorySchema = z.enum(['technical', 'billing', 'question', 'other']);
const prioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);

const createSchema = z.object({
  subject: z.string().trim().min(3, 'backend-api:validation.subject_too_short').max(160),
  body: z.string().trim().min(1, 'backend-api:validation.empty_message').max(10_000),
  category: categorySchema.optional(),
  priority: prioritySchema.optional(),
  serverId: z.string().trim().min(1).optional().nullable(),
});

const replySchema = z.object({
  body: z.string().trim().min(1, 'backend-api:validation.empty_message').max(10_000),
});

/** Include padrão pra montar o DTO de detalhe (thread + servidor). */
const detailInclude = {
  server: { select: { publicId: true, label: true } },
  messages: {
    orderBy: { createdAt: 'asc' as const },
    include: { author: { select: { name: true } }, attachments: true },
  },
} as const;

/**
 * Busca um ticket pelo identificador da URL, garantindo que pertence ao
 * workspace. Aceita tanto o `number` humano (8 dígitos, usado nas URLs
 * novas) quanto o `publicId` (cuid) — assim links antigos seguem válidos.
 */
async function loadOwnedTicket(req: Request, ref: string) {
  const wid = workspaceId(req);
  const row = await prisma.ticket.findFirst({
    where: { workspaceId: wid, OR: [{ number: ref }, { publicId: ref }] },
    include: detailInclude,
  });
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

// ── GET / — lista os chamados do workspace ─────────────────────────────
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const rows = await prisma.ticket.findMany({
      where: { workspaceId: wid },
      orderBy: { lastReplyAt: 'desc' },
      include: {
        server: { select: { publicId: true, label: true } },
        _count: { select: { messages: { where: { isInternal: false } } } },
      },
    });
    res.json(rows.map((r) => toTicketDTO(r)));
  } catch (err) {
    next(err);
  }
});

// ── POST / — abre um chamado ───────────────────────────────────────────
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const uid = req.user!.uid;
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    }
    const input = parsed.data;

    // Resolve o servidor vinculado (se houver) — precisa ser do workspace.
    let serverId: number | null = null;
    if (input.serverId) {
      const server = await prisma.server.findFirst({
        where: { publicId: input.serverId, workspaceId: wid },
        select: { id: true },
      });
      if (!server) throw new ValidationError(t('backend-api:tickets.invalid_server'));
      serverId = server.id;
    }

    const number = await generateTicketNumber();
    const ticket = await prisma.ticket.create({
      data: {
        workspaceId: wid,
        creatorId: uid,
        serverId,
        number,
        subject: input.subject,
        category: input.category ?? 'question',
        priority: input.priority ?? 'normal',
        status: 'open',
        messages: {
          create: { authorId: uid, authorRole: 'user', body: input.body },
        },
      },
      include: detailInclude,
    });

    // Notifica o staff (fire-and-forget).
    const creator = await prisma.user.findUnique({
      where: { id: uid },
      select: { name: true, email: true },
    });
    void notifyStaffNewTicket(mailContext(ticket), {
      creatorName: creator?.name ?? '—',
      creatorEmail: creator?.email ?? '—',
      body: input.body,
    });

    res.status(201).json(toTicketDTO(ticket, { includeMessages: true }));
  } catch (err) {
    next(err);
  }
});

// ── GET /:id — detalhe + thread ────────────────────────────────────────
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const ticket = await loadOwnedTicket(req, publicId);
    res.json(toTicketDTO(ticket, { includeMessages: true }));
  } catch (err) {
    next(err);
  }
});

// ── POST /:id/messages — responde o chamado ────────────────────────────
router.post('/:id/messages', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    }
    const ticket = await loadOwnedTicket(req, publicId);
    if (ticket.status === 'closed') {
      throw new ValidationError(t('backend-api:tickets.closed'));
    }
    const uid = req.user!.uid;
    const now = new Date();
    await prisma.$transaction([
      prisma.ticketMessage.create({
        data: { ticketId: ticket.id, authorId: uid, authorRole: 'user', body: parsed.data.body },
      }),
      // Resposta do usuário reabre o fluxo pro staff (answered).
      prisma.ticket.update({
        where: { id: ticket.id },
        data: { status: 'answered', lastReplyAt: now },
      }),
    ]);

    const creator = await prisma.user.findUnique({
      where: { id: ticket.creatorId },
      select: { name: true },
    });
    void notifyStaffUserReply(mailContext(ticket), {
      creatorName: creator?.name ?? '—',
      body: parsed.data.body,
    });

    const fresh = await loadOwnedTicket(req, publicId);
    res.status(201).json(toTicketDTO(fresh, { includeMessages: true }));
  } catch (err) {
    next(err);
  }
});

// ── POST /:id/attachments — anexa arquivo à última mensagem ────────────
router.post(
  '/:id/attachments',
  upload.single('file'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
      const file = req.file;
      if (!file) throw new ValidationError(t('backend-api:tickets.file_missing'));
      if (!ALLOWED_CONTENT_TYPES.has(file.mimetype)) {
        throw new ValidationError(t('backend-api:tickets.unsupported_file_type'));
      }
      const ticket = await loadOwnedTicket(req, publicId);

      // Liga à última mensagem da thread (a recém-criada no create/reply).
      const lastMessage = await prisma.ticketMessage.findFirst({
        where: { ticketId: ticket.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });

      // Comprime imagens (PDF passa direto) antes de gravar.
      const processed = await processAttachment(file.buffer, file.mimetype);

      // Nome/path organizados pelo identificador humano do chamado:
      //   filename → "<ref>-<seq>.<ext>"  (ex: 48273915-1.pdf)
      //   storageKey → "tickets/<ref>/<ref>-<seq>.<ext>"
      const ref = ticket.number ?? ticket.publicId;
      const seq = (await prisma.ticketAttachment.count({ where: { ticketId: ticket.id } })) + 1;
      const filename = `${ref}-${seq}.${processed.ext}`;
      // Sufixo aleatório na chave evita sobrescrita se dois uploads no mesmo
      // chamado caírem no mesmo `seq` (o nome exibido segue sendo o amigável).
      const key = `tickets/${ref}/${ref}-${seq}-${randomUUID().slice(0, 8)}.${processed.ext}`;
      await uploadObject({
        purpose: 'tickets',
        key,
        body: processed.buffer,
        contentType: processed.contentType,
      });

      const att = await prisma.ticketAttachment.create({
        data: {
          ticketId: ticket.id,
          messageId: lastMessage?.id ?? null,
          storageKey: key,
          filename,
          contentType: processed.contentType,
          size: processed.buffer.length,
        },
      });
      res.status(201).json({
        id: att.publicId,
        filename: att.filename,
        contentType: att.contentType,
        size: att.size,
        createdAt: att.createdAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  },
);

// ── GET /:id/attachments/:aid — download via URL assinada ──────────────
router.get(
  '/:id/attachments/:aid',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const publicId = (req.params.id ?? '').trim();
      const aid = (req.params.aid ?? '').trim();
      const ticket = await loadOwnedTicket(req, publicId);
      const att = await prisma.ticketAttachment.findFirst({
        where: { publicId: aid, ticketId: ticket.id },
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
  },
);

export default router;
