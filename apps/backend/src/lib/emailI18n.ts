/**
 * i18n minimalista pros emails transacionais do sCenter — Fase 6 do plano
 * de internacionalização.
 *
 * Diferente do frontend (que usa i18next), aqui é tudo strings em TS:
 *
 *   • Só temos um punhado de textos (verificação, smtp-test, eventuais
 *     alertas no futuro). Não vale o overhead de carregar
 *     i18next no backend.
 *   • Locale chega por 3 canais (em ordem de precedência):
 *       1. Pref explícita do user (UserPreferences.locale) — quando há
 *          user autenticado (smtp test).
 *       2. Header `Accept-Language` — pro signup público, antes de ter
 *          User no banco.
 *       3. Default `pt-BR`.
 *
 * Manter as 3 línguas em SYNC: se adicionar uma key em pt-BR, adicionar
 * também em en e es — TypeScript reclama via o type `EmailLocaleDict`.
 *
 * Pro `Intl.DateTimeFormat`, mapeamos pra BCP-47 com region: pt-BR,
 * en-US, es-419 (Latam).
 */

import type { Request } from 'express';
import type { UserPreferences } from '@repo/types';
import { intlTag, isSupportedLocale, parseAcceptLanguage, SOURCE_LOCALE, tr } from '@/lib/i18n';
import { prisma } from '@/lib/prisma';

/** Código de um idioma disponível (pasta em `apps/frontend/src/locales/`). */
export type EmailLocale = string;
export const DEFAULT_EMAIL_LOCALE: EmailLocale = SOURCE_LOCALE;

/** Tag BCP-47 pra `Intl.DateTimeFormat` do idioma (ex: `es` → `es-419`). */
export function bcp47ForLocale(locale: EmailLocale): string {
  return intlTag(locale);
}

export { parseAcceptLanguage };

/**
 * Resolve o locale pro envio de um email. Prefere a pref persistida do
 * user; cai pro Accept-Language quando não tem user (signup público);
 * cai pro default.
 */
export function pickEmailLocale(opts: {
  preferences?: UserPreferences | null;
  acceptLanguageHeader?: string | null;
}): EmailLocale {
  const fromPrefs = opts.preferences?.locale;
  if (isSupportedLocale(fromPrefs)) return fromPrefs;
  const fromHeader = parseAcceptLanguage(opts.acceptLanguageHeader ?? null);
  if (fromHeader) return fromHeader;
  return DEFAULT_EMAIL_LOCALE;
}

/** Atalho que extrai do `Request` (Accept-Language). Útil pro signup. */
export function pickEmailLocaleFromRequest(req: Request): EmailLocale {
  return pickEmailLocale({
    acceptLanguageHeader: (req.headers['accept-language'] as string | undefined) ?? null,
  });
}

/**
 * Idioma de um destinatário a partir do endereço: usa a preferência salva do
 * usuário com esse email (`User.preferencesJson.locale`). Sem usuário, sem
 * preferência ou em erro de banco, cai no default — nunca lança (envio de
 * email não pode falhar por causa do idioma).
 */
export async function pickEmailLocaleForAddress(email: string | null | undefined): Promise<EmailLocale> {
  const address = (email ?? '').trim().toLowerCase();
  if (!address) return DEFAULT_EMAIL_LOCALE;
  try {
    const user = await prisma.user.findUnique({
      where: { email: address },
      select: { preferencesJson: true },
    });
    return pickEmailLocale({ preferences: parseUserPreferences(user?.preferencesJson) });
  } catch {
    return DEFAULT_EMAIL_LOCALE;
  }
}

// ── Textos ───────────────────────────────────────────────────────────
//
// Os textos ficam em `apps/frontend/src/locales/<idioma>/backend-emails.json`, junto
// das demais traduções. Aqui só montamos objetos tipados em cima deles.

/** Strings da verificação de signup. */
export interface VerificationEmailStrings {
  subject: (codeDisplay: string) => string;
  greeting: (firstName: string) => string;
  introHtml: string; // pode conter <strong>
  captionExpires: (mins: number) => string;
  notYou: string;
  tag: string;
  // Texto puro fallback
  textIntro: string;
  textExpires: (mins: number) => string;
  textNotYou: string;
  textFooter: string;
}

export function verificationStrings(locale: EmailLocale): VerificationEmailStrings {
  const e = (key: string, vars?: Record<string, string | number>) =>
    tr(locale, `backend-emails:verification.${key}`, vars);
  return {
    subject: (code) => e('subject', { code }),
    greeting: (name) => e('greeting', { name }),
    introHtml: e('intro_html'),
    captionExpires: (minutes) => e('caption_expires', { minutes }),
    notYou: e('not_you'),
    tag: e('tag'),
    textIntro: e('text_intro'),
    textExpires: (minutes) => e('text_expires', { minutes }),
    textNotYou: e('text_not_you'),
    textFooter: e('text_footer'),
  };
}

/** Strings do email de teste (Administração → E-mail → Enviar teste). */
export interface SmtpTestEmailStrings {
  defaultSubject: string;
  heading: string;
  introHtml: string;
  monoOk: string;
  captionSentAt: (stamp: string) => string;
  bodyLayout: string;
  bodyBrandAccentHint: string;
  tag: string;
}

export function smtpTestStrings(locale: EmailLocale): SmtpTestEmailStrings {
  const e = (key: string, vars?: Record<string, string | number>) =>
    tr(locale, `backend-emails:smtp_test.${key}`, vars);
  return {
    defaultSubject: e('default_subject'),
    heading: e('heading'),
    introHtml: e('intro_html'),
    monoOk: e('mono_ok'),
    captionSentAt: (stamp) => e('caption_sent_at', { stamp }),
    bodyLayout: e('body_layout'),
    bodyBrandAccentHint: e('body_brand_accent_hint'),
    tag: e('tag'),
  };
}

/** Strings das notificações de chamados de suporte (`lib/ticketMail`). */
export interface TicketEmailStrings {
  tag: string;
  subjectLabel: string;
  openPanel: string;
  viewTicket: string;
  staffNew: {
    subject: (ref: string, subject: string) => string;
    title: string;
    heading: (ref: string) => string;
    /** `nameHtml`/`emailHtml` já escapados — o resultado é HTML. */
    introHtml: (nameHtml: string, emailHtml: string) => string;
  };
  staffReply: {
    subject: (ref: string, subject: string) => string;
    title: string;
    heading: (ref: string) => string;
    introHtml: (nameHtml: string) => string;
  };
  userReply: {
    subject: (ref: string, subject: string) => string;
    title: string;
    heading: (ref: string) => string;
    introHtml: (subjectHtml: string) => string;
  };
}

export function ticketStrings(locale: EmailLocale): TicketEmailStrings {
  const e = (key: string, vars?: Record<string, string | number>) =>
    tr(locale, `backend-emails:ticket.${key}`, vars);
  return {
    tag: e('tag'),
    subjectLabel: e('subject_label'),
    openPanel: e('open_panel'),
    viewTicket: e('view_ticket'),
    staffNew: {
      subject: (ref, subject) => e('staff_new.subject', { ref, subject }),
      title: e('staff_new.title'),
      heading: (ref) => e('staff_new.heading', { ref }),
      introHtml: (name, email) => e('staff_new.intro_html', { name, email }),
    },
    staffReply: {
      subject: (ref, subject) => e('staff_reply.subject', { ref, subject }),
      title: e('staff_reply.title'),
      heading: (ref) => e('staff_reply.heading', { ref }),
      introHtml: (name) => e('staff_reply.intro_html', { name }),
    },
    userReply: {
      subject: (ref, subject) => e('user_reply.subject', { ref, subject }),
      title: e('user_reply.title'),
      heading: (ref) => e('user_reply.heading', { ref }),
      introHtml: (subject) => e('user_reply.intro_html', { subject }),
    },
  };
}

/** Strings do convite de deploy (CRM — workspace sem agente instalado). */
export interface DeployInviteEmailStrings {
  subject: string;
  greeting: (firstName: string) => string;
  introHtml: string; // pode conter <strong>
  benefitsIntroHtml: string;
  benefits: readonly string[]; // bullets de valor
  installHint: string; // "rode isto no seu servidor:"
  ctaLabel: string;
  outro: string; // linha muted de fechamento
  optOutHtml: (url: string) => string; // rodapé com link de cancelamento
  tag: string;
  // Texto puro fallback
  textIntro: string;
  textBenefitsIntro: string;
  textInstall: string;
  textCta: (url: string) => string;
  textOutro: string;
  textOptOut: (url: string) => string;
  textFooter: string;
}

const DEPLOY_INVITE: Record<EmailLocale, DeployInviteEmailStrings> = {
  'pt-BR': {
    subject: 'Comece a monitorar seu primeiro servidor (grátis)',
    greeting: (n) => `Olá, ${n} 👋`,
    introHtml:
      'Vimos que sua conta no <strong>sCenter</strong> ainda não está monitorando nenhum servidor. Instalar o agente leva ~2 minutos e já funciona no <strong>plano Free</strong> — até 20 servidores, sem cartão de crédito.',
    benefitsIntroHtml: 'Assim que o agente conectar, você passa a ter:',
    benefits: [
      'Monitoramento de CPU, RAM, disco e carga em tempo real',
      'Alertas automáticos por thresholds que você define',
      'CVEs cruzadas com os pacotes instalados + hardening de segurança',
      'Visão consolidada dos seus backups',
    ],
    installHint: 'Rode isto no seu servidor Linux (como root):',
    ctaLabel: 'Abrir o painel →',
    outro: 'Precisa de ajuda pra instalar? É só responder este e-mail.',
    optOutHtml: (url) =>
      `Não quer mais receber estes lembretes? <a href="${url}" style="color:inherit;text-decoration:underline;">Cancelar convites</a>.`,
    tag: 'convite',
    textIntro:
      'Vimos que sua conta no sCenter ainda não está monitorando nenhum servidor. Instalar o agente leva ~2 minutos e já funciona no plano Free — até 20 servidores, sem cartão.',
    textBenefitsIntro: 'Assim que o agente conectar, você tem:',
    textInstall: 'Rode isto no seu servidor Linux (como root):',
    textCta: (url) => `Abra o painel: ${url}`,
    textOutro: 'Precisa de ajuda pra instalar? É só responder este e-mail.',
    textOptOut: (url) => `Não quer mais estes lembretes? Cancele aqui: ${url}`,
    textFooter: 'sCenter · scenter.cloud',
  },
  en: {
    subject: 'Start monitoring your first server (free)',
    greeting: (n) => `Hi, ${n} 👋`,
    introHtml:
      "We noticed your <strong>sCenter</strong> account isn't monitoring any server yet. Installing the agent takes ~2 minutes and works on the <strong>Free plan</strong> — up to 20 servers, no credit card.",
    benefitsIntroHtml: 'As soon as the agent connects, you get:',
    benefits: [
      'Real-time CPU, RAM, disk and load monitoring',
      'Automatic alerts on thresholds you define',
      'CVEs matched against installed packages + security hardening',
      'A consolidated view of your backups',
    ],
    installHint: 'Run this on your Linux server (as root):',
    ctaLabel: 'Open the dashboard →',
    outro: 'Need a hand installing? Just reply to this email.',
    optOutHtml: (url) =>
      `Don't want these reminders anymore? <a href="${url}" style="color:inherit;text-decoration:underline;">Unsubscribe</a>.`,
    tag: 'invite',
    textIntro:
      "We noticed your sCenter account isn't monitoring any server yet. Installing the agent takes ~2 minutes and works on the Free plan — up to 20 servers, no credit card.",
    textBenefitsIntro: 'As soon as the agent connects, you get:',
    textInstall: 'Run this on your Linux server (as root):',
    textCta: (url) => `Open the dashboard: ${url}`,
    textOutro: 'Need a hand installing? Just reply to this email.',
    textOptOut: (url) => `Don't want these reminders? Unsubscribe here: ${url}`,
    textFooter: 'sCenter · scenter.cloud',
  },
  es: {
    subject: 'Empezá a monitorear tu primer servidor (gratis)',
    greeting: (n) => `Hola, ${n} 👋`,
    introHtml:
      'Vimos que tu cuenta en <strong>sCenter</strong> todavía no está monitoreando ningún servidor. Instalar el agente lleva ~2 minutos y ya funciona en el <strong>plan Free</strong> — hasta 20 servidores, sin tarjeta de crédito.',
    benefitsIntroHtml: 'Apenas el agente se conecte, vas a tener:',
    benefits: [
      'Monitoreo de CPU, RAM, disco y carga en tiempo real',
      'Alertas automáticas por thresholds que vos definís',
      'CVEs cruzadas con los paquetes instalados + hardening de seguridad',
      'Vista consolidada de tus backups',
    ],
    installHint: 'Ejecutá esto en tu servidor Linux (como root):',
    ctaLabel: 'Abrir el panel →',
    outro: '¿Necesitás ayuda para instalar? Respondé este email.',
    optOutHtml: (url) =>
      `¿No querés más estos recordatorios? <a href="${url}" style="color:inherit;text-decoration:underline;">Cancelar</a>.`,
    tag: 'invitación',
    textIntro:
      'Vimos que tu cuenta en sCenter todavía no está monitoreando ningún servidor. Instalar el agente lleva ~2 minutos y ya funciona en el plan Free — hasta 20 servidores, sin tarjeta.',
    textBenefitsIntro: 'Apenas el agente se conecte, vas a tener:',
    textInstall: 'Ejecutá esto en tu servidor Linux (como root):',
    textCta: (url) => `Abrí el panel: ${url}`,
    textOutro: '¿Necesitás ayuda para instalar? Respondé este email.',
    textOptOut: (url) => `¿No querés más estos recordatorios? Cancelá acá: ${url}`,
    textFooter: 'sCenter · scenter.cloud',
  },
};

export function deployInviteStrings(locale: EmailLocale): DeployInviteEmailStrings {
  return DEPLOY_INVITE[locale] ?? DEPLOY_INVITE[DEFAULT_EMAIL_LOCALE];
}

/** Carrega `UserPreferences` parsing o JSON do banco — null-safe. */
export function parseUserPreferences(json: string | null | undefined): UserPreferences | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as UserPreferences;
  } catch {
    return null;
  }
}
