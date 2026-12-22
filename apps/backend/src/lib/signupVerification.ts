/**
 * Verificação de signup via email — gerador de código + envio.
 *
 *   • Código: 9 dígitos numéricos zero-padded ("000123456").
 *   • Unicidade: garantida entre registros ATIVOS (não consumidos e
 *     não expirados). Espaço de chave = 10⁹, retries são raríssimos.
 *     Limite de 10 tentativas — depois falha hard (algo está errado).
 *   • TTL: 15 min. Após isso `/verify` recusa e o user pede resend.
 *
 * Template de email: HTML inline-styled (compatível com Gmail/Outlook),
 * com fallback de texto puro. Cores derivadas do brandAccent do
 * SystemSettings — fica aderente ao look do produto.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { t as translate } from '@/lib/i18n';
import { sendMail } from '@/lib/smtp';
import { getSystemSettings } from '@/lib/systemSettings';
import {
  emailCaption,
  emailHeading,
  emailHighlightBox,
  emailMonoBigLine,
  emailParagraph,
  escapeHtml,
  makeTheme,
  renderBrandedEmail,
} from '@/lib/emailTemplate';
import {
  DEFAULT_EMAIL_LOCALE,
  type EmailLocale,
  verificationStrings,
} from '@/lib/emailI18n';

const CODE_LENGTH = 9;
const CODE_TTL_MIN = 15;
const MAX_GENERATE_RETRIES = 10;
const MAX_ATTEMPTS = 5;
const MAX_RESENDS = 3;

export interface VerificationStartInput {
  email: string;
  name: string;
  workspaceName: string;
  passwordHash: string;
  ip?: string | null;
}

export interface VerificationRecord {
  id: number;
  email: string;
  code: string;
  name: string;
  workspaceName: string;
  passwordHash: string;
  expiresAt: Date;
  attempts: number;
  resendCount: number;
}

export const VERIFICATION_LIMITS = {
  codeLength: CODE_LENGTH,
  ttlMinutes: CODE_TTL_MIN,
  maxAttempts: MAX_ATTEMPTS,
  maxResends: MAX_RESENDS,
};

/**
 * Gera um código aleatório de 9 dígitos garantido único entre registros
 * ativos. `randomInt` é CSPRNG (não Math.random) — protege contra
 * adivinhação.
 */
export async function generateUniqueCode(): Promise<string> {
  for (let i = 0; i < MAX_GENERATE_RETRIES; i++) {
    const n = randomInt(0, 1_000_000_000); // [0, 10⁹)
    const code = String(n).padStart(CODE_LENGTH, '0');
    // Só considera colisão se a row com mesmo código está ativa
    // (não consumida + não expirada). Codes vencidos podem ser
    // reutilizados sem problema — limpamos via cron.
    const collision = await prisma.signupVerification.findFirst({
      where: {
        code,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!collision) return code;
  }
  throw new Error('não foi possível gerar código único');
}

/**
 * Inicia (ou reinicia) verificação pra um email. Se já existir registro
 * pendente, sobrescreve com código novo + reset attempts. Não envia
 * email aqui — caller decide via `sendVerificationEmail()`.
 */
export async function startOrReplaceVerification(
  input: VerificationStartInput,
): Promise<VerificationRecord> {
  const code = await generateUniqueCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MIN * 60_000);
  const emailLower = input.email.toLowerCase();

  const row = await prisma.signupVerification.upsert({
    where: { email: emailLower },
    update: {
      code,
      name: input.name,
      workspaceName: input.workspaceName,
      passwordHash: input.passwordHash,
      expiresAt,
      attempts: 0,
      // resendCount mantém o histórico — não zeramos quando o user
      // troca dados (ele pode submeter o form de novo).
      consumedAt: null,
      lastIp: input.ip ?? null,
    },
    create: {
      email: emailLower,
      code,
      name: input.name,
      workspaceName: input.workspaceName,
      passwordHash: input.passwordHash,
      expiresAt,
      lastIp: input.ip ?? null,
    },
  });

  return rowToRecord(row);
}

/**
 * Resend: regenera o código e incrementa `resendCount`. Lança quando
 * passar do limite. Não muda os campos do form (nome/workspaceName/
 * password) — usa o que já está salvo.
 */
export async function resendVerification(email: string): Promise<VerificationRecord> {
  const emailLower = email.toLowerCase();
  const row = await prisma.signupVerification.findUnique({ where: { email: emailLower } });
  if (!row) throw new Error(translate('backend-core:signup.no_pending'));
  if (row.consumedAt) throw new Error(translate('backend-core:signup.already_confirmed'));
  if (row.resendCount >= MAX_RESENDS) {
    throw new Error(translate('backend-core:signup.resend_limit', { max: MAX_RESENDS }));
  }
  const code = await generateUniqueCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MIN * 60_000);
  const updated = await prisma.signupVerification.update({
    where: { email: emailLower },
    data: {
      code,
      expiresAt,
      attempts: 0,
      resendCount: { increment: 1 },
    },
  });
  return rowToRecord(updated);
}

/**
 * Tenta consumir o código. Devolve o record (caller cria o user) ou
 * lança com mensagem amigável. Já incrementa `attempts` quando o code
 * está errado.
 */
export async function verifyAndConsume(
  email: string,
  code: string,
): Promise<VerificationRecord> {
  const emailLower = email.toLowerCase();
  const row = await prisma.signupVerification.findUnique({ where: { email: emailLower } });
  if (!row) throw new Error(translate('backend-core:signup.code_not_found'));
  if (row.consumedAt) throw new Error(translate('backend-core:signup.already_confirmed'));
  if (row.expiresAt.getTime() < Date.now()) {
    throw new Error(translate('backend-core:signup.code_expired'));
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw new Error(translate('backend-core:signup.too_many_attempts'));
  }

  if (row.code !== code.trim()) {
    await prisma.signupVerification.update({
      where: { email: emailLower },
      data: { attempts: { increment: 1 } },
    });
    const remaining = MAX_ATTEMPTS - row.attempts - 1;
    throw new Error(
      remaining > 0
        ? translate('backend-core:signup.code_invalid_remaining', { count: remaining })
        : translate('backend-core:signup.code_invalid'),
    );
  }

  // Match! Marca consumed agora pra evitar replay caso a transaction
  // que cria User falhe lá fora — o user é forçado a recomeçar.
  const consumed = await prisma.signupVerification.update({
    where: { email: emailLower },
    data: { consumedAt: new Date() },
  });
  return rowToRecord(consumed);
}

function rowToRecord(row: {
  id: number;
  email: string;
  code: string;
  name: string;
  workspaceName: string;
  passwordHash: string;
  expiresAt: Date;
  attempts: number;
  resendCount: number;
}): VerificationRecord {
  return {
    id: row.id,
    email: row.email,
    code: row.code,
    name: row.name,
    workspaceName: row.workspaceName,
    passwordHash: row.passwordHash,
    expiresAt: row.expiresAt,
    attempts: row.attempts,
    resendCount: row.resendCount,
  };
}

// ── Email rendering ─────────────────────────────────────────────────

/** Formata "000123456" → "000 123 456". Mais fácil de ler/digitar. */
export function formatCodeDisplay(code: string): string {
  return code.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
}

/**
 * Renderiza o HTML do email de verificação. Reusa o template branded
 * compartilhado (lib/emailTemplate) — qualquer email transacional
 * novo deve seguir o mesmo padrão visual.
 */
export function renderVerificationEmail(opts: {
  name: string;
  code: string;
  expiresInMin: number;
  brandAccent: string;
  uuid: string;
  sentAt?: Date;
  /** Locale do destinatário — define idioma do subject/body. */
  locale?: EmailLocale;
}): { subject: string; html: string; text: string } {
  const codeDisplay = formatCodeDisplay(opts.code);
  const locale = opts.locale ?? DEFAULT_EMAIL_LOCALE;
  const L = verificationStrings(locale);
  const subject = L.subject(codeDisplay);
  const t = makeTheme(opts.brandAccent);
  const firstName = opts.name.split(/\s+/)[0] ?? opts.name;

  // `introHtml` e `proPitchHtml` contêm <strong> embutido — vão pro
  // emailParagraph como HTML cru (não passa por escapeHtml; o nome do
  // user é escapado separadamente no heading via emailHeading).
  const bodyHtml = [
    emailHeading(L.greeting(firstName), t),
    emailParagraph(L.introHtml, t),
    emailHighlightBox(
      emailMonoBigLine(codeDisplay, t) +
        emailCaption(L.captionExpires(opts.expiresInMin), t),
      t,
    ),
    emailParagraph(L.proPitchHtml, t),
    emailParagraph(L.notYou, t, { muted: true }),
  ].join('\n');

  const html = renderBrandedEmail({
    title: subject,
    tag: L.tag,
    bodyHtml,
    theme: t,
    uuid: opts.uuid,
    sentAt: opts.sentAt,
    locale,
  });

  const text = [
    `${L.greeting(firstName)}!`,
    '',
    L.textIntro,
    '',
    `   ${codeDisplay}`,
    '',
    L.textExpires(opts.expiresInMin),
    '',
    L.textProPitch,
    '',
    L.textNotYou,
    '',
    '—',
    L.textFooter,
  ].join('\n');

  // Anti-warning: `escapeHtml` precisa estar marcado como usado quando
  // o body for editado pra incluir strings cruas no futuro.
  void escapeHtml;

  return { subject, html, text };
}

/**
 * Renderiza + envia o email de verificação. Não throw em falha de
 * SMTP — só retorna { ok: false } com motivo (caller decide se loga
 * ou avisa o user).
 */
export async function sendVerificationEmail(
  rec: VerificationRecord,
  ctx?: { sourceIp?: string | null; locale?: EmailLocale },
): Promise<{ ok: boolean; error?: string; uuid: string }> {
  const sys = await getSystemSettings();
  const accent = (sys.brandAccent || '#f97316').trim();
  // UUID gerado antes do render pra impressão no footer do email
  // bater com o que vai pro EmailLog.
  const uuid = randomUUID();
  const sentAt = new Date();
  const { subject, html } = renderVerificationEmail({
    name: rec.name,
    code: rec.code,
    expiresInMin: Math.max(1, Math.round((rec.expiresAt.getTime() - Date.now()) / 60_000)),
    brandAccent: accent,
    uuid,
    sentAt,
    locale: ctx?.locale,
  });
  const result = await sendMail({
    to: { email: rec.email, name: rec.name },
    subject,
    body: html,
    kind: 'signup-verification',
    sourceIp: ctx?.sourceIp ?? null,
    uuid,
  });
  return result.ok
    ? { ok: true, uuid: result.uuid }
    : { ok: false, error: result.error, uuid: result.uuid };
}
