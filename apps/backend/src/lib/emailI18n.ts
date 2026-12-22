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
import { intlTag, isSupportedLocale, parseAcceptLanguage, SOURCE_LOCALE, tr } from '@/lib/i18n';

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

export function verificationStrings(locale: EmailLocale): VerificationEmailStrings {
  const e = (key: string, vars?: Record<string, string | number>) =>
    tr(locale, `backend-emails:verification.${key}`, vars);
  return {
    subject: (code) => e('subject', { code }),
    greeting: (name) => e('greeting', { name }),
    introHtml: e('intro_html'),
    captionExpires: (minutes) => e('caption_expires', { minutes }),
    proPitchHtml: e('pro_pitch_html'),
    notYou: e('not_you'),
    tag: e('tag'),
    textIntro: e('text_intro'),
    textExpires: (minutes) => e('text_expires', { minutes }),
    textProPitch: e('text_pro_pitch'),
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

/** Carrega `UserPreferences` parsing o JSON do banco — null-safe. */
export function parseUserPreferences(json: string | null | undefined): UserPreferences | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as UserPreferences;
  } catch {
    return null;
  }
}
