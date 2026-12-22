/**
 * Helpers de tenant — extraem o `workspaceId` do request autenticado.
 *
 * Uso típico em handlers:
 *
 *   const wid = workspaceId(req);
 *   const servers = await prisma.server.findMany({ where: { workspaceId: wid } });
 *
 * Pra rotas que autenticam via agent token (não via JWT de usuário), o
 * `workspaceId` vem do próprio `Server.workspaceId` — não precisa desse
 * helper, use a coluna direta da row.
 */
import type { Request } from 'express';
import { HttpError } from '@/lib/errors';
import { t } from '@/lib/i18n';

class TenantMissingError extends HttpError {
  constructor() {
    super(401, t('backend-core:tenant.workspace_missing'));
  }
}

/**
 * Lê o workspaceId do `req.user` (populado por requireAuth). Lança se
 * não houver — handler que protegeu a rota com requireAuth não deve
 * conseguir chamar esse helper sem user.
 */
export function workspaceId(req: Request): number {
  const wid = req.user?.wid;
  if (typeof wid !== 'number') throw new TenantMissingError();
  return wid;
}
