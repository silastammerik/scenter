// /api/landing-content — overrides editáveis pelo admin.
//
// Duas faces:
//   • GET /api/landing-content/:locale  → público (sem auth).
//     Retorna apenas os overrides desse locale. Landing.tsx mescla com
//     o i18n local.
//   • /api/admin/landing-content        → exige requireAuth+requireRole('admin').
//     GET     — todos os overrides + catálogo de keys conhecidas
//     PUT     — set/upsert um override
//     DELETE  — reverte um override pro default

import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { HttpError, ValidationError } from '@/lib/errors';
import { invalidatePattern } from '@/lib/cache';
import { requireAuth, requireRole } from '@/middlewares/requireAuth';
import {
  deleteLandingOverride,
  getAllLandingOverrides,
  getLandingOverridesForLocale,
  isKnownLandingKey,
  isLandingLocale,
  localizedLandingKeys,
  landingLocales,
  setLandingOverride,
} from '@/lib/landingContent';
import { t } from '@/lib/i18n';

// ── Público (sem auth) ─────────────────────────────────────────────────

export const publicLandingContentRouter = Router();

publicLandingContentRouter.get(
  '/:locale',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const locale = req.params.locale;
      if (!locale || !isLandingLocale(locale)) {
        throw new HttpError(400, t('backend-api:landing.invalid_locale_use', { locales: landingLocales().join(', ') }));
      }
      const overrides = await getLandingOverridesForLocale(locale);
      // Cache curto na CDN — landing.json muda raramente; revalida em 60s
      res.setHeader('Cache-Control', 'public, max-age=10, s-maxage=60');
      res.json({ locale, overrides });
    } catch (err) {
      next(err);
    }
  },
);

// ── Admin (requireAuth + requireRole) ──────────────────────────────────

export const adminLandingContentRouter = Router();

adminLandingContentRouter.use(requireAuth, requireRole('admin'));

/**
 * GET /api/admin/landing-content
 * Retorna o catálogo de chaves conhecidas + todos os overrides atuais.
 * O admin merge no front com os defaults vindos do i18n bundle.
 */
adminLandingContentRouter.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const overrides = await getAllLandingOverrides();
    res.json({
      locales: landingLocales(),
      keys: localizedLandingKeys(),
      overrides,
    });
  } catch (err) {
    next(err);
  }
});

const upsertBody = z.object({
  locale: z.string().min(2).max(10),
  key: z.string().min(1).max(200),
  /** Valor; quando string vazia (após trim) deleta o override. */
  value: z.string().max(8000),
});

/**
 * PUT /api/admin/landing-content
 * Upsert de um override. Quando value vazio → reverte pro default.
 */
adminLandingContentRouter.put(
  '/',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new HttpError(401, t('backend-api:common.unauthenticated'));
      const parsed = upsertBody.safeParse(req.body);
      if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
      const { locale, key, value } = parsed.data;
      if (!isLandingLocale(locale)) {
        throw new HttpError(400, t('backend-api:landing.invalid_locale_use', { locales: landingLocales().join(', ') }));
      }
      if (!isKnownLandingKey(key)) {
        throw new HttpError(400, t('backend-api:landing.unknown_key_named', { key }));
      }
      const result = await setLandingOverride({
        locale,
        key,
        value,
        updatedById: req.user.uid,
      });
      // Invalida o HTML SSR cacheado — edição aparece na próxima request.
      await invalidatePattern('landing:html:*');
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * DELETE /api/admin/landing-content/:locale/:key
 * Remove o override (volta pro default).
 */
adminLandingContentRouter.delete(
  '/:locale/:key',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const locale = req.params.locale;
      const key = req.params.key;
      if (!locale || !isLandingLocale(locale)) {
        throw new HttpError(400, t('backend-api:landing.invalid_locale'));
      }
      if (!key || !isKnownLandingKey(key)) {
        throw new HttpError(400, t('backend-api:landing.unknown_key'));
      }
      await deleteLandingOverride(locale, key);
      await invalidatePattern('landing:html:*');
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);
