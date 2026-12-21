/**
 * Emails transacionais do sistema de tickets/suporte. Monta o HTML com o
 * template de marca (`renderBrandedEmail`) e dispara via `sendMail`.
 *
 * Três notificações:
 *   • notifyStaffNewTicket  → staff recebe quando um chamado é aberto.
 *   • notifyStaffUserReply  → staff recebe quando o usuário responde.
 *   • notifyUserStaffReply  → usuário recebe quando o staff responde.
 *
 * Todas são fire-and-forget: erros viram warn, nunca quebram o request
 * que originou (criar ticket / responder não pode falhar por causa de
 * email). Use `void notify...()` no caller.
 */
import { randomUUID } from 'node:crypto';
import { sendMail } from '@/lib/smtp';
import { getSystemSettings } from '@/lib/systemSettings';
import {
  renderBrandedEmail,
  emailHeading,
  emailParagraph,
  emailHighlightBox,
  emailStrong,
  makeTheme,
} from '@/lib/emailTemplate';

/** URL base do frontend — mesmo padrão dos outros emails (env var). */
function appBase(): string {
  return process.env.PUBLIC_APP_URL || 'https://app.scenter.cloud';
}

/** Inbox de suporte que recebe as notificações de novos chamados/respostas. */
function supportInbox(): string | null {
  const v = (process.env.SUPPORT_EMAIL || process.env.ADMIN_EMAIL || '').trim();
  return v.length > 0 ? v : null;
}

/** Trunca o corpo pra preview no email (a thread completa fica no app). */
function preview(body: string, max = 600): string {
  const clean = body.trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

async function theme() {
  const s = await getSystemSettings().catch(() => null);
  return makeTheme(s?.brandAccent || '#f97316');
}

export interface TicketMailContext {
  publicId: string;
  number: string | null;
  subject: string;
  workspaceId: number;
}

/** Staff: um novo chamado foi aberto. */
export async function notifyStaffNewTicket(
  ctx: TicketMailContext,
  opts: { creatorName: string; creatorEmail: string; body: string },
): Promise<void> {
  const to = supportInbox();
  if (!to) return;
  try {
    const t = await theme();
    const uuid = randomUUID();
    const ref = ctx.number ? `#${ctx.number}` : ctx.subject;
    const link = `${appBase()}/admin/tickets`;
    const bodyHtml = [
      emailHeading(`Novo chamado ${ref}`, t),
      emailParagraph(
        `${emailStrong(opts.creatorName, t)} (${opts.creatorEmail}) abriu um chamado de suporte.`,
        t,
      ),
      emailHighlightBox(
        `${emailStrong('Assunto:', t)} ${escapeText(ctx.subject)}<br/><br/>${escapeText(preview(opts.body))}`,
        t,
      ),
      emailParagraph(`<a href="${link}" style="color:${t.accent};">Abrir no painel de suporte →</a>`, t),
    ].join('');
    await sendMail({
      to: { email: to },
      subject: `[Suporte] Novo chamado ${ref}: ${ctx.subject}`,
      body: renderBrandedEmail({ title: 'Novo chamado', tag: 'SUPORTE', bodyHtml, theme: t, uuid }),
      kind: 'ticket-new',
      workspaceId: ctx.workspaceId,
      uuid,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[ticketMail] notifyStaffNewTicket falhou:', err);
  }
}

/** Staff: o usuário respondeu um chamado. */
export async function notifyStaffUserReply(
  ctx: TicketMailContext,
  opts: { creatorName: string; body: string },
): Promise<void> {
  const to = supportInbox();
  if (!to) return;
  try {
    const t = await theme();
    const uuid = randomUUID();
    const ref = ctx.number ? `#${ctx.number}` : ctx.subject;
    const link = `${appBase()}/admin/tickets`;
    const bodyHtml = [
      emailHeading(`Resposta no chamado ${ref}`, t),
      emailParagraph(`${emailStrong(opts.creatorName, t)} respondeu o chamado.`, t),
      emailHighlightBox(escapeText(preview(opts.body)), t),
      emailParagraph(`<a href="${link}" style="color:${t.accent};">Abrir no painel de suporte →</a>`, t),
    ].join('');
    await sendMail({
      to: { email: to },
      subject: `[Suporte] Resposta no chamado ${ref}: ${ctx.subject}`,
      body: renderBrandedEmail({ title: 'Resposta no chamado', tag: 'SUPORTE', bodyHtml, theme: t, uuid }),
      kind: 'ticket-reply-user',
      workspaceId: ctx.workspaceId,
      uuid,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[ticketMail] notifyStaffUserReply falhou:', err);
  }
}

/** Usuário: o staff respondeu o chamado dele. */
export async function notifyUserStaffReply(
  ctx: TicketMailContext,
  opts: { toEmail: string; toName: string; body: string },
): Promise<void> {
  try {
    const t = await theme();
    const uuid = randomUUID();
    const ref = ctx.number ? `#${ctx.number}` : ctx.subject;
    const link = `${appBase()}/help/tickets/${ctx.number ?? ctx.publicId}`;
    const bodyHtml = [
      emailHeading(`Nova resposta no seu chamado ${ref}`, t),
      emailParagraph(`Nossa equipe respondeu o seu chamado "${escapeText(ctx.subject)}".`, t),
      emailHighlightBox(escapeText(preview(opts.body)), t),
      emailParagraph(`<a href="${link}" style="color:${t.accent};">Ver o chamado →</a>`, t),
    ].join('');
    await sendMail({
      to: { email: opts.toEmail, name: opts.toName },
      subject: `Resposta no seu chamado ${ref}: ${ctx.subject}`,
      body: renderBrandedEmail({ title: 'Resposta do suporte', tag: 'SUPORTE', bodyHtml, theme: t, uuid }),
      kind: 'ticket-reply-staff',
      workspaceId: ctx.workspaceId,
      uuid,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[ticketMail] notifyUserStaffReply falhou:', err);
  }
}

/** Escapa texto do usuário e converte quebras de linha em <br/> pro HTML. */
function escapeText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');
}
