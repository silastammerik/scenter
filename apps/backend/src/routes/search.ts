// GET /api/search?q=... — busca global do workspace (servidores + contas).
// requireAuth montado no index.ts. Scoped por workspaceId.

import { Router, type Request, type Response, type NextFunction } from 'express';
import { workspaceId } from '@/lib/tenant';
import { searchWorkspace } from '@/lib/search';

export const searchRouter = Router();

searchRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const wid = workspaceId(req);
    const results = await searchWorkspace(wid, q);
    res.json(results);
  } catch (err) {
    next(err);
  }
});
