/**
 * Rota PÚBLICA do convite de deploy — só o opt-out (link do rodapé do
 * e-mail). Sem auth: o próprio token assinado (JWT_SECRET) autentica a
 * intenção. Responde HTML simples porque é aberto direto no navegador
 * a partir do cliente de e-mail.
 */

import { Router, type Request, type Response } from 'express';
import { getSystemSettings } from '@/lib/systemSettings';
import { optOutWorkspace, verifyUnsubToken } from '@/lib/deployInvite';
import { escapeHtml } from '@/lib/emailTemplate';

const router = Router();

function page(accent: string, title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)} · sCenter</title>
</head>
<body style="margin:0;background:#0a0a0b;color:#e4e4e7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:460px;margin:12vh auto 0;padding:0 20px;text-align:center;">
    <div style="font-size:18px;font-weight:600;letter-spacing:-0.02em;color:${escapeHtml(accent)};margin-bottom:20px;">sCenter</div>
    <h1 style="font-size:20px;font-weight:600;margin:0 0 10px;">${escapeHtml(title)}</h1>
    <p style="font-size:14px;line-height:1.55;color:#a1a1aa;margin:0;">${body}</p>
  </div>
</body>
</html>`;
}

router.get('/unsubscribe', async (req: Request, res: Response) => {
  const token = typeof req.query.t === 'string' ? req.query.t : '';
  const accent = await getSystemSettings()
    .then((s) => (s.brandAccent || '#f97316').trim())
    .catch(() => '#f97316');

  const wid = token ? verifyUnsubToken(token) : null;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  if (!wid) {
    res
      .status(400)
      .send(
        page(
          accent,
          'Link inválido',
          'Este link de cancelamento é inválido ou expirou. Você pode ajustar os convites nas configurações do painel.',
        ),
      );
    return;
  }

  try {
    await optOutWorkspace(wid);
    res.send(
      page(
        accent,
        'Convites cancelados',
        'Pronto — você não vai mais receber lembretes pra instalar o agente. Mudou de ideia? É só instalar o agente que o painel volta a funcionar normalmente.',
      ),
    );
  } catch {
    res
      .status(500)
      .send(page(accent, 'Algo deu errado', 'Não conseguimos processar agora. Tente de novo em instantes.'));
  }
});

export default router;
