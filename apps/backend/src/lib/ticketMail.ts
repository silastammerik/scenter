/**
 * Emails transacionais do sistema de tickets/suporte. Monta o HTML com o
 * template de marca (`renderBrandedEmail`) e dispara via `sendMail`.
 *
 * Três notificações:
 *   • notifyStaffNewTicket  → staff recebe quando um chamado é aberto.
 *   • notifyStaffUserReply  → staff recebe quando o usuário responde.
 *   • notifyUserStaffReply  → usuário recebe quando o staff responde.
 *
 * Idioma: cada email sai no idioma do DESTINATÁRIO — a preferência salva do
 * usuário dono do endereço (`pickEmailLocaleForAddress`); a caixa de suporte
 * sem usuário correspondente recebe no idioma padrão. `opts.locale` força um
 * idioma. Textos em `backend-emails.json` → `ticket.*`.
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
import {
  pickEmailLocaleForAddress,
  ticketStrings,
  type EmailLocale,
} from '@/lib/emailI18n';
import { publicAppUrl } from '@/lib/publicUrl';

/** URL base do frontend — mesmo padrão dos outros emails (env var). */
function appBase(): string {
  return publicAppUrl();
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
  opts: { creatorName: string; creatorEmail: string; body: string; locale?: EmailLocale },
): Promise<void> {
  const to = supportInbox();
  if (!to) return;
  try {
    const t = await theme();
    const locale = opts.locale ?? (await pickEmailLocaleForAddress(to));
    const L = ticketStrings(locale);
    const uuid = randomUUID();
    const ref = ctx.number ? `#${ctx.number}` : ctx.subject;
    const link = `${appBase()}/admin/tickets`;
    const bodyHtml = [
      emailHeading(L.staffNew.heading(ref), t),
      emailParagraph(
        L.staffNew.introHtml(emailStrong(opts.creatorName, t), escapeText(opts.creatorEmail)),
        t,
      ),
      emailHighlightBox(
        `${emailStrong(L.subjectLabel, t)} ${escapeText(ctx.subject)}<br/><br/>${escapeText(preview(opts.body))}`,
        t,
      ),
      emailParagraph(`<a href="${link}" style="color:${t.accent};">${escapeText(L.openPanel)}</a>`, t),
    ].join('');
    await sendMail({
      to: { email: to },
      subject: L.staffNew.subject(ref, ctx.subject),
      body: renderBrandedEmail({ title: L.staffNew.title, tag: L.tag, bodyHtml, theme: t, uuid, locale }),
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
  opts: { creatorName: string; body: string; locale?: EmailLocale },
): Promise<void> {
  const to = supportInbox();
  if (!to) return;
  try {
    const t = await theme();
    const locale = opts.locale ?? (await pickEmailLocaleForAddress(to));
    const L = ticketStrings(locale);
    const uuid = randomUUID();
    const ref = ctx.number ? `#${ctx.number}` : ctx.subject;
    const link = `${appBase()}/admin/tickets`;
    const bodyHtml = [
      emailHeading(L.staffReply.heading(ref), t),
      emailParagraph(L.staffReply.introHtml(emailStrong(opts.creatorName, t)), t),
      emailHighlightBox(escapeText(preview(opts.body)), t),
      emailParagraph(`<a href="${link}" style="color:${t.accent};">${escapeText(L.openPanel)}</a>`, t),
    ].join('');
    await sendMail({
      to: { email: to },
      subject: L.staffReply.subject(ref, ctx.subject),
      body: renderBrandedEmail({ title: L.staffReply.title, tag: L.tag, bodyHtml, theme: t, uuid, locale }),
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
  opts: { toEmail: string; toName: string; body: string; locale?: EmailLocale },
): Promise<void> {
  try {
    const t = await theme();
    const locale = opts.locale ?? (await pickEmailLocaleForAddress(opts.toEmail));
    const L = ticketStrings(locale);
    const uuid = randomUUID();
    const ref = ctx.number ? `#${ctx.number}` : ctx.subject;
    const link = `${appBase()}/help/tickets/${ctx.number ?? ctx.publicId}`;
    const bodyHtml = [
      emailHeading(L.userReply.heading(ref), t),
      emailParagraph(L.userReply.introHtml(escapeText(ctx.subject)), t),
      emailHighlightBox(escapeText(preview(opts.body)), t),
      emailParagraph(`<a href="${link}" style="color:${t.accent};">${escapeText(L.viewTicket)}</a>`, t),
    ].join('');
    await sendMail({
      to: { email: opts.toEmail, name: opts.toName },
      subject: L.userReply.subject(ref, ctx.subject),
      body: renderBrandedEmail({ title: L.userReply.title, tag: L.tag, bodyHtml, theme: t, uuid, locale }),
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
