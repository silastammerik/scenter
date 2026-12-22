// /api/cve-auto-apply — política de auto-aplicação de updates de CVE do
// workspace. requireAuth montado no index.ts. Scoped por workspaceId.
//   GET  → política atual + flag `configured` (pro onboarding)
//   PUT  → salva (enabled + severities) e marca como configurada

import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError } from '@/lib/errors';
import { workspaceId } from '@/lib/tenant';
import { getCveAutoApplyPolicy, setCveAutoApplyPolicy } from '@/lib/cveAutoApply';
import { t } from '@/lib/i18n';

export const cveAutoApplyRouter = Router();

cveAutoApplyRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const wid = workspaceId(req);
    res.json(await getCveAutoApplyPolicy(wid));
  } catch (err) {
    next(err);
  }
});

const putBody = z.object({
  enabled: z.boolean(),
  severities: z.array(z.enum(['critical', 'high', 'medium', 'low'])).max(4),
  hourUtc: z.number().int().min(0).max(23).optional(),
  mode: z.enum(['window', 'immediate']).optional(),
});

cveAutoApplyRouter.put('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = putBody.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const wid = workspaceId(req);
    const policy = await setCveAutoApplyPolicy(wid, parsed.data);
    res.json(policy);
  } catch (err) {
    next(err);
  }
});
