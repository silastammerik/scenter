// /api/changelog — novidades por versão (parse do CHANGELOG.md do release-please).
// Público pra usuários logados; não expõe nada sensível.

import { Router, type Request, type Response, type NextFunction } from 'express';
import { getChangelog } from '@/lib/changelog';

export const changelogRouter = Router();

changelogRouter.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await getChangelog());
  } catch (err) {
    next(err);
  }
});
