/**
 * Feed de atividades — read-only. O dashboard consome este endpoint
 * pra alimentar o widget "Atividade Recente".
 *
 * Resolução de limites:
 *   1. Query string `?limit=N` & `?days=D` têm precedência (UI atual)
 *   2. Senão, lê `UserPreferences.activityViewMaxCount`/`MaxDays`
 *   3. Senão, usa o teto do admin (SystemSettings)
 *
 * Em qualquer caso, o resultado é clampado pelo teto do admin pra não
 * deixar o user pedir mais do que a política global permite.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { toActivityDTO } from '@/lib/activities';
import { getEntitlements, hasFeature } from '@/lib/entitlements';
import { getSystemSettings } from '@/lib/systemSettings';
import { workspaceId } from '@/lib/tenant';
import type { UserPreferences } from '@repo/types';
import { t } from '@/lib/i18n';

const router = Router();
router.use(requireAuth);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const sys = await getSystemSettings();

    // Lê preferências do usuário se houver. requireAuth populou req.user.uid.
    const uid = (req as Request & { user?: { uid?: number } }).user?.uid;
    let prefs: UserPreferences | null = null;
    if (uid != null) {
      const user = await prisma.user.findUnique({
        where: { id: uid },
        select: { preferencesJson: true },
      });
      if (user?.preferencesJson) {
        try {
          prefs = JSON.parse(user.preferencesJson) as UserPreferences;
        } catch {
          prefs = null;
        }
      }
    }

    // Limit: query > pref > admin max. Sempre clampado pelo admin max.
    const limitQ = Number.parseInt(String(req.query.limit ?? ''), 10);
    const userLimit = Number.isFinite(limitQ)
      ? limitQ
      : (prefs?.activityViewMaxCount ?? sys.activityRetentionMaxRows);
    const limit = Math.max(1, Math.min(userLimit, sys.activityRetentionMaxRows));

    // Days: query > pref > admin max.
    const daysQ = Number.parseInt(String(req.query.days ?? ''), 10);
    const userDays = Number.isFinite(daysQ)
      ? daysQ
      : (prefs?.activityViewMaxDays ?? sys.activityRetentionDays);
    const days = Math.max(1, Math.min(userDays, sys.activityRetentionDays));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60_000);

    const wid = workspaceId(req);

    // Filtro opcional por servidor — usado pela aba "Atividade" dentro
    // do ServerDetail. Aceita o publicId (string cuid). Se vier inválido
    // ou de outro workspace, devolve lista vazia em vez de erro.
    const serverPublicId =
      typeof req.query.server === 'string' && req.query.server.trim() !== ''
        ? req.query.server.trim()
        : undefined;
    let serverFilterId: number | undefined;
    if (serverPublicId) {
      const s = await prisma.server.findFirst({
        where: { publicId: serverPublicId, workspaceId: wid },
        select: { id: true },
      });
      if (!s) {
        res.json([]);
        return;
      }
      serverFilterId = s.id;
    }

    const rows = await prisma.activity.findMany({
      where: {
        workspaceId: wid,
        occurredAt: { gte: cutoff },
        ...(serverFilterId != null ? { serverId: serverFilterId } : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: limit,
      include: { server: { select: { label: true, publicId: true } } },
    });
    const ent = await getEntitlements(wid);
    const maskSecurity = !hasFeature(ent, 'security.read');
    res.json(
      rows.map((r) => toActivityDTO(r, r.server.label, r.server.publicId, { maskSecurity })),
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Detalhe de uma atividade isolada. Página dedicada usa pra carregar o
 * contexto certo (processos top pra load alto, package list pra updates,
 * etc.). Retorna 404 se foi purgada/inexiste.
 */
/**
 * Limpa o feed de atividades do workspace do caller. Operação destrutiva
 * — usa quando o usuário quer zerar o histórico (ruído após migração,
 * troca de equipe, debug). Suporta filtros via query string:
 *   • `?kind=root_login`         — só esse tipo
 *   • `?olderThanDays=30`        — apaga só os mais velhos que N dias
 * Sem filtros → apaga tudo do workspace.
 *
 * Retorna `{ removed: N }`.
 */
router.delete('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
    const olderThanDaysQ = Number.parseInt(String(req.query.olderThanDays ?? ''), 10);
    const olderThanDays = Number.isFinite(olderThanDaysQ) && olderThanDaysQ > 0
      ? olderThanDaysQ
      : undefined;

    const where: { workspaceId: number; kind?: string; occurredAt?: { lt: Date } } = {
      workspaceId: wid,
    };
    if (kind) where.kind = kind;
    if (olderThanDays != null) {
      where.occurredAt = { lt: new Date(Date.now() - olderThanDays * 24 * 60 * 60_000) };
    }

    const result = await prisma.activity.deleteMany({ where });
    res.json({ removed: result.count });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const publicId = (req.params.id ?? '').trim();
    if (!publicId) {
      res.status(400).json({ error: t('backend-api:common.invalid_id') });
      return;
    }
    const wid = workspaceId(req);
    const row = await prisma.activity.findFirst({
      where: { publicId, workspaceId: wid },
      include: { server: { select: { label: true, publicId: true } } },
    });
    if (!row) {
      res.status(404).json({ error: t('backend-api:activities.not_found') });
      return;
    }
    const ent = await getEntitlements(wid);
    const maskSecurity = !hasFeature(ent, 'security.read');
    res.json(toActivityDTO(row, row.server.label, row.server.publicId, { maskSecurity }));
  } catch (err) {
    next(err);
  }
});

export default router;
