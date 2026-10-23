/**
 * i18n minimalista pros emails transacionais do sCenter — Fase 6 do plano
 * de internacionalização.
 *
 * Diferente do frontend (que usa i18next), aqui é tudo strings em TS:
 *
 *   • Só temos um punhado de textos (verificação, smtp-test, eventuais
 *     alertas/trial-ending no futuro). Não vale o overhead de carregar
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

export type EmailLocale = 'pt-BR' | 'en' | 'es';
export const DEFAULT_EMAIL_LOCALE: EmailLocale = 'pt-BR';
const SUPPORTED: readonly EmailLocale[] = ['pt-BR', 'en', 'es'] as const;

/** BCP-47 expandido pra `Intl.DateTimeFormat` (es-419 = Latam). */
export const BCP47_BY_LOCALE: Record<EmailLocale, string> = {
  'pt-BR': 'pt-BR',
  en: 'en-US',
  es: 'es-419',
};

/** Sufixo timezone visual no footer dos emails (pequena licença). */
export const TZ_LABEL_BY_LOCALE: Record<EmailLocale, string> = {
  'pt-BR': 'BRT',
  en: 'BRT',
  es: 'BRT',
};

/**
 * Parser tolerante do header `Accept-Language`. Pega o primeiro token
 * cujo prefixo bate com um dos nossos locales. Ignora q-values — pra um
 * cliente que manda `en-GB, pt-BR;q=0.9` priorizamos `en` (o que o user
 * quer ler).
 */
export function parseAcceptLanguage(header: string | undefined | null): EmailLocale | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const tag = part.trim().split(';')[0]?.trim().toLowerCase();
    if (!tag) continue;
    if (tag.startsWith('pt')) return 'pt-BR';
    if (tag.startsWith('en')) return 'en';
    if (tag.startsWith('es')) return 'es';
  }
  return null;
}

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
  if (fromPrefs && (SUPPORTED as readonly string[]).includes(fromPrefs)) {
    return fromPrefs as EmailLocale;
  }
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

// ── Dicionários ──────────────────────────────────────────────────────
//
// Cada email transacional tem seu próprio bloco. As keys são livres
// (só o TS guarda consistência entre locales via `EmailDict<...>`).

/** Strings da verificação de signup. */
export interface VerificationEmailStrings {
  subject: (codeDisplay: string) => string;
  greeting: (firstName: string) => string;
  introHtml: string; // pode conter <strong>
  captionExpires: (mins: number) => string;
  proPitchHtml: string; // pode conter <strong>
  notYou: string;
  tag: string;
  // Texto puro fallback
  textIntro: string;
  textExpires: (mins: number) => string;
  textProPitch: string;
  textNotYou: string;
  textFooter: string;
}

const VERIFICATION: Record<EmailLocale, VerificationEmailStrings> = {
  'pt-BR': {
    subject: (c) => `Seu código sCenter: ${c}`,
    greeting: (n) => `Olá, ${n} 👋`,
    introHtml:
      'Pra concluir o cadastro no <strong>sCenter</strong>, digite o código abaixo na tela de verificação:',
    captionExpires: (m) => `expira em ${m} minutos`,
    proPitchHtml:
      'Após a confirmação, seu workspace ganha <strong>14 dias do plano Pro</strong> — até 20 servidores, alertas, segurança e backups inclusos. Sem cartão de crédito.',
    notYou:
      'Não foi você? Pode ignorar este email — nenhuma conta foi criada e o código expira sozinho.',
    tag: 'verificação',
    textIntro:
      'Pra concluir o cadastro no sCenter, digite o código abaixo na tela de verificação:',
    textExpires: (m) => `O código expira em ${m} minutos.`,
    textProPitch:
      'Após confirmar, seu workspace ganha 14 dias do plano Pro — até 20 servidores, alertas, segurança e backups. Sem cartão de crédito.',
    textNotYou:
      'Não foi você? Pode ignorar este email — nenhuma conta foi criada e o código expira sozinho.',
    textFooter: 'sCenter · scenter.cloud',
  },
  en: {
    subject: (c) => `Your sCenter code: ${c}`,
    greeting: (n) => `Hi, ${n} 👋`,
    introHtml:
      'To finish signing up for <strong>sCenter</strong>, enter the code below on the verification screen:',
    captionExpires: (m) => `expires in ${m} minutes`,
    proPitchHtml:
      'After confirmation, your workspace gets a <strong>14-day Pro trial</strong> — up to 20 servers, alerts, security and backups included. No credit card required.',
    notYou:
      "Didn't request this? You can ignore this email — no account was created and the code expires on its own.",
    tag: 'verification',
    textIntro:
      'To finish signing up for sCenter, enter the code below on the verification screen:',
    textExpires: (m) => `The code expires in ${m} minutes.`,
    textProPitch:
      'After confirmation, your workspace gets a 14-day Pro trial — up to 20 servers, alerts, security and backups. No credit card required.',
    textNotYou:
      "Didn't request this? You can ignore this email — no account was created and the code expires on its own.",
    textFooter: 'sCenter · scenter.cloud',
  },
  es: {
    subject: (c) => `Tu código sCenter: ${c}`,
    greeting: (n) => `Hola, ${n} 👋`,
    introHtml:
      'Para finalizar tu registro en <strong>sCenter</strong>, ingresa el código de abajo en la pantalla de verificación:',
    captionExpires: (m) => `expira en ${m} minutos`,
    proPitchHtml:
      'Después de confirmar, tu workspace gana <strong>14 días del plan Pro</strong> — hasta 20 servidores, alertas, seguridad y backups incluidos. Sin tarjeta de crédito.',
    notYou:
      '¿No fuiste vos? Podés ignorar este email — no se creó ninguna cuenta y el código expira solo.',
    tag: 'verificación',
    textIntro:
      'Para finalizar tu registro en sCenter, ingresá el código de abajo en la pantalla de verificación:',
    textExpires: (m) => `El código expira en ${m} minutos.`,
    textProPitch:
      'Después de confirmar, tu workspace gana 14 días del plan Pro — hasta 20 servidores, alertas, seguridad y backups. Sin tarjeta de crédito.',
    textNotYou:
      '¿No fuiste vos? Podés ignorar este email — no se creó ninguna cuenta y el código expira solo.',
    textFooter: 'sCenter · scenter.cloud',
  },
};

export function verificationStrings(locale: EmailLocale): VerificationEmailStrings {
  return VERIFICATION[locale] ?? VERIFICATION[DEFAULT_EMAIL_LOCALE];
}

/** Strings do email de teste SMTP (Administração → SMTP → Testar). */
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

const SMTP_TEST: Record<EmailLocale, SmtpTestEmailStrings> = {
  'pt-BR': {
    defaultSubject: 'Teste SMTP · sCenter',
    heading: 'Tudo certo! ✓',
    introHtml:
      'Se você está lendo isso, o SMTP do <strong>sCenter</strong> está configurado corretamente e os emails transacionais já saem desta caixa.',
    monoOk: 'SMTP OK',
    captionSentAt: (s) => `enviado em ${s}`,
    bodyLayout:
      'Esse é o mesmo layout usado em emails de verificação de cadastro, alertas e notificações.',
    bodyBrandAccentHint:
      'Se você trocar o brand accent em Administração → Aparência, a cor de destaque acompanha automaticamente.',
    tag: 'teste smtp',
  },
  en: {
    defaultSubject: 'SMTP Test · sCenter',
    heading: 'All good! ✓',
    introHtml:
      "If you're reading this, the <strong>sCenter</strong> SMTP is configured correctly and transactional emails are flowing from this mailbox.",
    monoOk: 'SMTP OK',
    captionSentAt: (s) => `sent at ${s}`,
    bodyLayout:
      'This is the same layout used for signup verification, alerts and notification emails.',
    bodyBrandAccentHint:
      'If you change the brand accent in Admin → Appearance, the highlight color follows automatically.',
    tag: 'smtp test',
  },
  es: {
    defaultSubject: 'Prueba SMTP · sCenter',
    heading: '¡Todo bien! ✓',
    introHtml:
      'Si estás leyendo esto, el SMTP de <strong>sCenter</strong> está configurado correctamente y los emails transaccionales ya salen de esta casilla.',
    monoOk: 'SMTP OK',
    captionSentAt: (s) => `enviado el ${s}`,
    bodyLayout:
      'Este es el mismo layout usado en emails de verificación de registro, alertas y notificaciones.',
    bodyBrandAccentHint:
      'Si cambiás el brand accent en Administración → Apariencia, el color de destaque acompaña automáticamente.',
    tag: 'prueba smtp',
  },
};

export function smtpTestStrings(locale: EmailLocale): SmtpTestEmailStrings {
  return SMTP_TEST[locale] ?? SMTP_TEST[DEFAULT_EMAIL_LOCALE];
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
