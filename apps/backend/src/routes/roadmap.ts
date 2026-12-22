/**
 * Roadmap público — montado em `/api/roadmap` atrás de `requireAuth`. O board
 * é GLOBAL (não multi-tenant): todos os usuários logados veem e votam nos
 * mesmos itens. Sugestões entram como `pending`: o AUTOR já vê o próprio card
 * (estado "aguardando aprovação", privado); os demais só veem após o admin
 * aprovar (mover pra uma coluna pública).
 *
 * Endpoints (usuário):
 *   GET    /            → board: públicos + os `pending` DO PRÓPRIO usuário
 *   POST   /            → sugere uma feature (entra como pending + auto-voto)
 *   POST   /:id/vote    → vota num item
 *   DELETE /:id/vote    → remove o voto
 *
 * Endpoints (admin — gateados por requireRole('admin')):
 *   GET    /pending      → fila de moderação (sugestões pendentes, todas)
 *   POST   /:id/translate → (re)gera as traduções por IA
 *   PATCH  /:id          → aprovar / mover de coluna / editar / nota
 *   DELETE /:id          → excluir item
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/middlewares/requireAuth';
import { ValidationError, NotFoundError } from '@/lib/errors';
import { getSystemSettings } from '@/lib/systemSettings';
import {
  PUBLIC_STATUSES,
  VOTABLE_STATUSES,
  ALL_STATUSES,
  toRoadmapItemDTO,
  translateAndStore,
  generateDescription,
  getRoadmapCapabilities,
  RoadmapDescribeDisabled,
} from '@/lib/roadmap';
import type { RoadmapStatus } from '@repo/types';
import { t } from '@/lib/i18n';

const router = Router();

const createSchema = z.object({
  title: z.string().trim().min(3, 'backend-api:validation.title_too_short').max(120),
  description: z.string().trim().max(2000).optional(),
  sourceLocale: z.string().trim().max(16).optional(),
});

const updateSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  status: z.enum(ALL_STATUSES as [RoadmapStatus, ...RoadmapStatus[]]).optional(),
  adminNote: z.string().trim().max(2000).nullable().optional(),
});

const describeSchema = z.object({
  title: z.string().trim().min(3, 'backend-api:validation.title_too_short').max(120),
  locale: z.string().trim().max(16).optional(),
});

/** Include do board/itens (sem autor — não vaza quem sugeriu). */
const boardInclude = { _count: { select: { votes: true } } } as const;
/** Include da moderação (com autor pra o admin ver quem sugeriu). */
const adminInclude = {
  creator: { select: { name: true } },
  _count: { select: { votes: true } },
} as const;

/** Busca um item pelo publicId da URL ou lança 404. */
async function loadItem(ref: string) {
  const publicId = ref.trim();
  if (!publicId) throw new ValidationError(t('backend-api:common.invalid_id'));
  const row = await prisma.roadmapItem.findUnique({
    where: { publicId },
    include: boardInclude,
  });
  if (!row) throw new NotFoundError(t('backend-api:roadmap.item_not_found'));
  return row;
}

/** Recarrega um item já com `votedByMe` resolvido pro usuário. */
async function itemDTOFor(publicId: string, uid: number) {
  const row = await loadItem(publicId);
  const vote = await prisma.roadmapVote.findUnique({
    where: { itemId_userId: { itemId: row.id, userId: uid } },
    select: { id: true },
  });
  return toRoadmapItemDTO(row, !!vote);
}

// ── GET / — board: públicos + os pending do próprio usuário ─────────────
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const uid = req.user!.uid;
    const rows = await prisma.roadmapItem.findMany({
      where: {
        OR: [{ status: { in: PUBLIC_STATUSES } }, { status: 'pending', creatorId: uid }],
      },
      orderBy: [{ votes: { _count: 'desc' } }, { createdAt: 'asc' }],
      include: boardInclude,
    });
    const myVotes = await prisma.roadmapVote.findMany({
      where: { userId: uid },
      select: { itemId: true },
    });
    const voted = new Set(myVotes.map((v) => v.itemId));
    res.json(rows.map((r) => toRoadmapItemDTO(r, voted.has(r.id))));
  } catch (err) {
    next(err);
  }
});

// ── GET /capabilities — o que a IA habilita (pro front mostrar botões) ──
router.get('/capabilities', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await getRoadmapCapabilities());
  } catch (err) {
    next(err);
  }
});

// ── POST /describe — gera uma descrição a partir do título (IA) ─────────
router.post('/describe', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = describeSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    // Gate do toggle (Admin → Sistema). Se off, 409 distinto do "IA off".
    const sys = await getSystemSettings();
    if (!sys.roadmapAiDescribe) throw new RoadmapDescribeDisabled();
    const description = await generateDescription(parsed.data.title, parsed.data.locale ?? 'pt-BR');
    res.json({ description });
  } catch (err) {
    next(err);
  }
});

// ── POST / — sugere uma feature (pending + auto-voto do autor) ──────────
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const uid = req.user!.uid;
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const description = parsed.data.description?.trim();
    const row = await prisma.roadmapItem.create({
      data: {
        title: parsed.data.title,
        description: description && description.length > 0 ? description : null,
        status: 'pending',
        creatorId: uid,
        sourceLocale: parsed.data.sourceLocale ?? null,
        // O autor já entra votando na própria sugestão (voteCount começa em 1).
        votes: { create: { userId: uid } },
      },
      include: boardInclude,
    });
    res.status(201).json(toRoadmapItemDTO(row, true));
  } catch (err) {
    next(err);
  }
});

// ── POST /:id/vote — vota ──────────────────────────────────────────────
router.post('/:id/vote', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const uid = req.user!.uid;
    const item = await loadItem(req.params.id ?? '');
    if (!VOTABLE_STATUSES.includes(item.status as RoadmapStatus)) {
      throw new ValidationError(t('backend-api:roadmap.voting_closed'));
    }
    await prisma.roadmapVote.upsert({
      where: { itemId_userId: { itemId: item.id, userId: uid } },
      create: { itemId: item.id, userId: uid },
      update: {},
    });
    res.json(await itemDTOFor(item.publicId, uid));
  } catch (err) {
    next(err);
  }
});

// ── DELETE /:id/vote — remove o voto ───────────────────────────────────
router.delete('/:id/vote', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const uid = req.user!.uid;
    const item = await loadItem(req.params.id ?? '');
    // Mesma guarda do POST: só itens votáveis respondem aqui. Sem isso, o DTO
    // de um item não-público (ex.: `pending` de OUTRO usuário) vazaria pra
    // qualquer um que conheça o publicId.
    if (!VOTABLE_STATUSES.includes(item.status as RoadmapStatus)) {
      throw new ValidationError(t('backend-api:roadmap.voting_closed'));
    }
    await prisma.roadmapVote.deleteMany({ where: { itemId: item.id, userId: uid } });
    res.json(await itemDTOFor(item.publicId, uid));
  } catch (err) {
    next(err);
  }
});

// ── GET /pending — fila de moderação (admin) ───────────────────────────
router.get(
  '/pending',
  requireRole('admin'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await prisma.roadmapItem.findMany({
        where: { status: 'pending' },
        orderBy: { createdAt: 'asc' },
        include: adminInclude,
      });
      res.json(rows.map((r) => toRoadmapItemDTO(r, false, { includeAuthor: true })));
    } catch (err) {
      next(err);
    }
  },
);

// ── POST /:id/translate — (re)gera traduções por IA (admin) ────────────
router.post(
  '/:id/translate',
  requireRole('admin'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await loadItem(req.params.id ?? '');
      await translateAndStore(item.id, item.title, item.description);
      res.json(await itemDTOFor(item.publicId, req.user!.uid));
    } catch (err) {
      next(err);
    }
  },
);

// ── PATCH /:id — aprovar / mover de coluna / editar (admin) ────────────
router.patch(
  '/:id',
  requireRole('admin'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await loadItem(req.params.id ?? '');
      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
      const patch = parsed.data;

      const data: {
        title?: string;
        description?: string | null;
        status?: string;
        adminNote?: string | null;
        approvedAt?: Date;
      } = {};
      if (patch.title !== undefined) data.title = patch.title;
      if (patch.description !== undefined) {
        const d = patch.description?.trim();
        data.description = d && d.length > 0 ? d : null;
      }
      if (patch.adminNote !== undefined) {
        const n = patch.adminNote?.trim();
        data.adminNote = n && n.length > 0 ? n : null;
      }
      if (patch.status !== undefined) {
        data.status = patch.status;
        // 1ª saída de `pending` pra um status público → carimba approvedAt.
        if (item.status === 'pending' && patch.status !== 'pending' && !item.approvedAt) {
          data.approvedAt = new Date();
        }
      }

      await prisma.roadmapItem.update({ where: { id: item.id }, data });
      res.json(await itemDTOFor(item.publicId, req.user!.uid));
    } catch (err) {
      next(err);
    }
  },
);

// ── DELETE /:id — exclui o item (admin) ────────────────────────────────
router.delete(
  '/:id',
  requireRole('admin'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const item = await loadItem(req.params.id ?? '');
      await prisma.roadmapItem.delete({ where: { id: item.id } });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
);

export default router;
