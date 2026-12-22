/**
 * Aprovação do device-code criado pelo agent (tokenless install).
 *
 * Fluxo:
 *   1. Agent rodou `curl ... install.sh | bash` sem token
 *   2. Script criou device-code via POST /api/agent/device-code (pública)
 *   3. User abre /install/:code no browser → frontend chama:
 *        GET  /api/install/:code         → retorna metadata reportada
 *        POST /api/install/:code/approve → cria Server + agentToken,
 *                                          marca code='approved'
 *   4. Script do agent (polling) pega agentToken e continua install
 *
 * Auth: ambas as rotas exigem login. /:code/approve usa o workspaceId
 * do user logado e cria o server lá.
 *
 * IMPORTANTE: o GET de metadata também exige login pra evitar enumeration
 * de codes válidos (alguém poderia tentar adivinhar codes e ver dados de
 * outros usuários — embora seja apenas hostname/ip do servidor que ele
 * mesmo apontou pra cá, fica chato).
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/middlewares/requireAuth';
import { workspaceId } from '@/lib/tenant';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { isValidDeviceCode } from '@/lib/deviceCode';
import { generateAgentToken } from '@/routes/agent';
import { t } from '@/lib/i18n';

const router = Router();
router.use(requireAuth);

router.get('/:code', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const code = String(req.params.code ?? '').toUpperCase();
    if (!isValidDeviceCode(code)) throw new NotFoundError(t('backend-api:install.device_code_not_found'));
    const row = await prisma.agentDeviceCode.findUnique({ where: { code } });
    if (!row) throw new NotFoundError(t('backend-api:install.device_code_not_found'));
    // Expirado ou já aprovado → frontend mostra estado correto.
    res.json({
      code: row.code,
      status: row.status,
      hostnameReported: row.hostnameReported,
      osReported: row.osReported,
      ipReported: row.ipReported,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    });
  } catch (err) {
    next(err);
  }
});

const approveSchema = z.object({
  /** Label do server (obrigatório — o user nomeia o servidor). */
  label: z.string().min(1).max(120),
  /** Hostname final. Pré-populado com o que o agent reportou, mas user
   *  pode trocar (ex.: trocar `localhost.localdomain` por um FQDN real). */
  hostname: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[a-zA-Z0-9._\-:]+$/, 'backend-api:validation.invalid_hostname'),
  /** Grupo opcional. */
  group: z.string().max(60).nullable().optional(),
});

router.post('/:code/approve', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const code = String(req.params.code ?? '').toUpperCase();
    if (!isValidDeviceCode(code)) throw new NotFoundError(t('backend-api:install.device_code_not_found'));
    const parsed = approveSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    const wid = workspaceId(req);
    const email = (req as Request & { user?: { email?: string } }).user?.email ?? null;

    // Transação: valida code + cria server + emite token + marca aprovado.
    const result = await prisma.$transaction(async (tx) => {
      const row = await tx.agentDeviceCode.findUnique({ where: { code } });
      if (!row) throw new NotFoundError(t('backend-api:install.device_code_not_found'));
      if (row.status === 'expired' || row.expiresAt.getTime() < Date.now()) {
        throw new ValidationError(t('backend-api:install.device_code_expired'));
      }
      if (row.status === 'approved') {
        throw new ValidationError(t('backend-api:install.device_code_already_approved'));
      }
      const agentToken = generateAgentToken();
      const server = await tx.server.create({
        data: {
          workspaceId: wid,
          label: parsed.data.label,
          hostname: parsed.data.hostname,
          group: parsed.data.group ?? null,
          agentToken,
          // agentLastSeen fica null até o 1º heartbeat
        },
        select: { id: true, publicId: true, label: true, hostname: true },
      });
      await tx.agentDeviceCode.update({
        where: { id: row.id },
        data: {
          status: 'approved',
          workspaceId: wid,
          serverId: server.id,
          agentToken,
          approvedBy: email,
          approvedAt: new Date(),
        },
      });
      return { server, agentToken };
    });

    // Cria probe default + workers (mesmo padrão do POST /api/servers).
    try {
      const { ensureRepeatableForServer } = await import('@/jobs/queues');
      await ensureRepeatableForServer(result.server.id);
      const { ensureDefaultPingProbe } = await import('@/lib/scheduledShell');
      await ensureDefaultPingProbe({
        id: result.server.id,
        workspaceId: wid,
        hostname: result.server.hostname,
      }).catch(() => undefined);
    } catch {
      // best-effort — não bloqueia a aprovação
    }

    res.json({
      ok: true,
      server: { id: result.server.publicId, label: result.server.label },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
