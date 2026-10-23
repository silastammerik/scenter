/**
 * CRM — convite recorrente de "deploy" (instalar o agente em pelo menos
 * 1 servidor). Reúne o que o sweep (jobs/deployInviteSweep.ts) e a rota
 * pública de opt-out (routes/deployInvite.ts) precisam:
 *
 *   • Cadência (nextInviteDueAt) — pura, testável.
 *   • Render + envio do e-mail branded i18n (deployInviteStrings).
 *   • Token assinado pro link de cancelamento (reusa JWT_SECRET).
 *
 * O e-mail NÃO faz throw em falha de SMTP — `sendMail` já é fault-tolerant
 * (no-op quando desativado). Não expõe nada sensível no link de opt-out:
 * o token só carrega o workspaceId + um `kind` dedicado.
 */

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '@/lib/prisma';
import { sendMail } from '@/lib/smtp';
import {
  emailHeading,
  emailParagraph,
  escapeHtml,
  makeTheme,
  renderBrandedEmail,
  type EmailTheme,
} from '@/lib/emailTemplate';
import { deployInviteStrings, type EmailLocale } from '@/lib/emailI18n';

const SECRET = process.env.JWT_SECRET ?? '';
const UNSUB_KIND = 'deploy-invite-unsub';
const UNSUB_TTL_DAYS = 180;

/** Base pública do backend (onde a rota de opt-out responde). */
function apiBase(): string {
  return (process.env.PUBLIC_API_URL?.replace(/\/$/, '') || 'https://api.scenter.cloud');
}

/** Base pública do frontend (painel). */
function appBase(): string {
  return (process.env.PUBLIC_APP_URL?.replace(/\/$/, '') || 'https://app.scenter.cloud');
}

/** Comando de instalação do agente — mesmo da landing/hero. */
function installCommand(): string {
  return `curl -fsSL ${apiBase()}/agent/install.sh | sudo bash`;
}

// ── Token de opt-out ──────────────────────────────────────────────────

interface UnsubClaims {
  wid: number;
  kind: typeof UNSUB_KIND;
}

/** Assina um token de cancelamento pro link do rodapé. */
export function signUnsubToken(workspaceId: number): string {
  const payload: UnsubClaims = { wid: workspaceId, kind: UNSUB_KIND };
  return jwt.sign(payload, SECRET, { expiresIn: `${UNSUB_TTL_DAYS}d` });
}

/** Verifica o token do link; devolve o workspaceId ou null. */
export function verifyUnsubToken(token: string): number | null {
  try {
    const decoded = jwt.verify(token, SECRET) as Partial<UnsubClaims>;
    if (decoded.kind !== UNSUB_KIND || typeof decoded.wid !== 'number') return null;
    return decoded.wid;
  } catch {
    return null;
  }
}

/** Marca o workspace como opt-out (idempotente). */
export async function optOutWorkspace(workspaceId: number): Promise<void> {
  await prisma.workspace.updateMany({
    where: { id: workspaceId },
    data: { deployInviteOptOut: true },
  });
}

/** URL completa de cancelamento pro workspace. */
export function unsubUrl(workspaceId: number): string {
  return `${apiBase()}/api/deploy-invite/unsubscribe?t=${encodeURIComponent(signUnsubToken(workspaceId))}`;
}

// ── Cadência ──────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

/**
 * Quando o PRÓXIMO convite deve sair, dada a cadência. Null = não há mais
 * convite a enviar (teto atingido ou agenda esgotada sem repetição).
 *
 *   • Primeiros `scheduleDays.length` convites: em createdAt + scheduleDays[n],
 *     mas nunca antes de lastSentAt + (scheduleDays[n] − scheduleDays[n−1]).
 *     Sem esse piso, uma conta antiga (backlog) com a agenda toda vencida
 *     receberia os convites 1, 2 e 3 em ticks consecutivos.
 *   • Depois: a cada `repeatDays` dias a partir do último envio (0 = para).
 *   • `maxCount` 0 = ilimitado.
 */
export function nextInviteDueAt(opts: {
  createdAt: Date;
  count: number;
  lastSentAt: Date | null;
  scheduleDays: number[];
  repeatDays: number;
  maxCount: number;
}): Date | null {
  const { createdAt, count, lastSentAt, scheduleDays, repeatDays, maxCount } = opts;
  if (maxCount > 0 && count >= maxCount) return null;
  if (count < scheduleDays.length) {
    const fromSignup = addDays(createdAt, scheduleDays[count] ?? 0);
    if (count > 0 && lastSentAt) {
      const gap = Math.max(1, (scheduleDays[count] ?? 0) - (scheduleDays[count - 1] ?? 0));
      const fromLast = addDays(lastSentAt, gap);
      return fromLast > fromSignup ? fromLast : fromSignup;
    }
    return fromSignup;
  }
  if (repeatDays <= 0) return null;
  return addDays(lastSentAt ?? createdAt, repeatDays);
}

/** Parse tolerante do JSON de offsets (fallback pra agenda default). */
export function parseScheduleDays(raw: string): number[] {
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      const nums = arr.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0);
      if (nums.length > 0 || arr.length === 0) return nums.map((n) => Math.floor(n));
    }
  } catch {
    /* cai pro default */
  }
  return [1, 3, 7];
}

// ── Render do e-mail ──────────────────────────────────────────────────

function ctaButton(label: string, url: string, t: EmailTheme): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px 0;">
    <tr>
      <td style="border-radius:8px;background:${t.accent};">
        <a href="${url}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:#0a0a0b;text-decoration:none;border-radius:8px;">${escapeHtml(label)}</a>
      </td>
    </tr>
  </table>`;
}

function commandBox(cmd: string, t: EmailTheme): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 18px 0;">
    <tr>
      <td class="e-bg-inset" style="background:${t.dark.bgInset};border:1px solid ${t.dark.border};border-radius:8px;padding:12px 14px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:12.5px;line-height:1.5;color:${t.accent};word-break:break-all;">${escapeHtml(cmd)}</td>
    </tr>
  </table>`;
}

function benefitsList(items: readonly string[], t: EmailTheme): string {
  const lis = items
    .map((b) => `<li class="e-text-sec" style="margin-bottom:5px;color:${t.dark.textSec};">${escapeHtml(b)}</li>`)
    .join('');
  return `<ul style="margin:0 0 16px 0;padding-left:20px;font-size:14px;line-height:1.55;">${lis}</ul>`;
}

export function renderDeployInviteEmail(opts: {
  name: string;
  brandAccent: string;
  workspaceId: number;
  uuid: string;
  sentAt?: Date;
  locale?: EmailLocale;
}): { subject: string; html: string; text: string } {
  const L = deployInviteStrings(opts.locale ?? 'pt-BR');
  const t = makeTheme(opts.brandAccent);
  const firstName = opts.name.split(/\s+/)[0] ?? opts.name;
  const cta = appBase();
  const cmd = installCommand();
  const unsub = unsubUrl(opts.workspaceId);

  const bodyHtml = [
    emailHeading(L.greeting(firstName), t),
    emailParagraph(L.introHtml, t),
    emailParagraph(L.benefitsIntroHtml, t),
    benefitsList(L.benefits, t),
    emailParagraph(L.installHint, t),
    commandBox(cmd, t),
    ctaButton(L.ctaLabel, cta, t),
    emailParagraph(L.outro, t, { muted: true }),
    emailParagraph(L.optOutHtml(unsub), t, { muted: true }),
  ].join('\n');

  const html = renderBrandedEmail({
    title: L.subject,
    tag: L.tag,
    bodyHtml,
    theme: t,
    uuid: opts.uuid,
    sentAt: opts.sentAt,
  });

  const text = [
    `${L.greeting(firstName)}!`,
    '',
    L.textIntro,
    '',
    L.textBenefitsIntro,
    ...L.benefits.map((b) => `- ${b}`),
    '',
    L.textInstall,
    '',
    `   ${cmd}`,
    '',
    L.textCta(cta),
    '',
    L.textOutro,
    '',
    L.textOptOut(unsub),
    '',
    '—',
    L.textFooter,
  ].join('\n');

  return { subject: L.subject, html, text };
}

/**
 * Renderiza + envia o convite. Não faz throw — devolve { ok } (o caller
 * só carimba count/lastSentAt quando ok=true, pra não "queimar" convite
 * com SMTP desligado).
 */
export async function sendDeployInviteEmail(opts: {
  workspaceId: number;
  to: { email: string; name: string };
  brandAccent: string;
  locale?: EmailLocale;
}): Promise<{ ok: boolean; error?: string }> {
  const uuid = randomUUID();
  const sentAt = new Date();
  const { subject, html } = renderDeployInviteEmail({
    name: opts.to.name,
    brandAccent: opts.brandAccent,
    workspaceId: opts.workspaceId,
    uuid,
    sentAt,
    locale: opts.locale,
  });
  const result = await sendMail({
    to: { email: opts.to.email, name: opts.to.name },
    subject,
    body: html,
    kind: 'deploy-invite',
    workspaceId: opts.workspaceId,
    uuid,
  });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
