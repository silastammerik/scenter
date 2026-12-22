/**
 * Template branded reutilizável pros emails do sCenter — DUAL-THEME.
 *
 * Por que dual-theme? Email não permite detectar a preferência do user
 * server-side de jeito confiável. O que funciona é o `prefers-color-scheme`
 * CSS media query, que os principais clients honram (Apple Mail, iOS
 * Mail, Outlook desktop, Gmail mobile recente). Estratégia:
 *
 *   1. Default = DARK (inline styles). Funciona até em clients que
 *      strip o <style> (alguns Outlook web antigos).
 *   2. `<style>` no <head> com `@media (prefers-color-scheme: light)`
 *      sobrescreve com !important quando o cliente está em light.
 *   3. As classes (`e-bg-outer`, `e-text-pri`, etc.) são usadas em
 *      todos os elementos coloridos pra o media query alcançar.
 *
 * Quem ganha quando user preferiu dark no app mas o sistema dele tá
 * em light? O SISTEMA — porque a renderização final do email é feita
 * pelo client dele, que olha pro OS, não pro nosso DB. Match com o
 * comportamento do macOS Mail / iOS / Gmail.
 *
 * Cores configuráveis: `accent` (brandAccent do SystemSettings).
 * Resto é hard-coded (paleta zinc do Tailwind, casa com o app).
 */

import { intlTag, SOURCE_LOCALE, tr } from '@/lib/i18n';
import { publicAppUrl } from '@/lib/publicUrl';

/** Escape mínimo pra HTML — só os 5 chars que importam. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface EmailPalette {
  bgOuter: string;
  bgCard: string;
  bgInset: string;
  bgFooter: string;
  border: string;
  textPri: string;
  textSec: string;
  textMute: string;
}

const DARK: EmailPalette = {
  bgOuter: '#0a0a0b',
  bgCard: '#111114',
  bgInset: '#0a0a0b',
  bgFooter: '#0d0d10',
  border: '#27272a',
  textPri: '#e4e4e7',
  textSec: '#a1a1aa',
  textMute: '#71717a',
};

const LIGHT: EmailPalette = {
  bgOuter: '#f4f4f5',
  bgCard: '#ffffff',
  bgInset: '#fafafa',
  bgFooter: '#fafafa',
  border: '#e4e4e7',
  textPri: '#18181b',
  textSec: '#52525b',
  textMute: '#a1a1aa',
};

export interface EmailTheme {
  /** Brand accent (links/destaque). Mesmo nos dois modos. */
  accent: string;
  /** Default palette (DARK) — usada em estilos inline. */
  dark: EmailPalette;
  /** Light overrides — aplicados via @media query. */
  light: EmailPalette;
}

export function makeTheme(accent: string): EmailTheme {
  return {
    accent: accent || '#f97316',
    dark: DARK,
    light: LIGHT,
  };
}

interface BrandedEmailOpts {
  title: string;
  /** Tag no canto direito do header. Default "MENSAGEM" (traduzido). */
  tag?: string;
  /** Conteúdo HTML do corpo (use os helpers `emailParagraph` etc.). */
  bodyHtml: string;
  theme?: EmailTheme;
  /** UUID único do envio — impresso no footer pra correlação com log. */
  uuid?: string;
  /** Timestamp do envio (default = agora, formatado em SP). */
  sentAt?: Date;
  /** Idioma do destinatário — traduz rodapé/tag default e formata a data. Default pt-BR. */
  locale?: string;
}

/** Formata Date como "16/05/2026 14:32:08 BRT" pro footer (no formato do idioma). */
function formatFooterTimestamp(d: Date, locale: string): string {
  const fmt = new Intl.DateTimeFormat(intlTag(locale), {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return `${fmt.format(d)} BRT`;
}

/**
 * Renderiza o email completo com dual-theme. Inline styles definem o
 * DARK; o `<style>` na head sobrescreve quando OS=light via classes.
 *
 * Compat:
 *   • Apple Mail / iOS Mail — full support de prefers-color-scheme.
 *   • Outlook macOS — full support.
 *   • Gmail (web + mobile) — suporte parcial mas funcional.
 *   • Outlook Windows desktop — pode ignorar e ficar dark (acceptable).
 *   • Outlook web antigo — strip do <style>, fica dark sempre (acceptable).
 */
export function renderBrandedEmail(opts: BrandedEmailOpts): string {
  const t = opts.theme ?? makeTheme('#f97316');
  const locale = opts.locale ?? SOURCE_LOCALE;
  const e = (key: string) => tr(locale, `backend-emails:template.${key}`);
  const tag = opts.tag ?? e('default_tag');
  const ts = formatFooterTimestamp(opts.sentAt ?? new Date(), locale);
  const sentLabel = escapeHtml(e('sent_label'));
  const D = t.dark;
  const L = t.light;

  // Link do rodapé: aponta pra própria instalação (PUBLIC_APP_URL). Sem URL
  // configurada, o rodapé fica só com a tagline.
  const appUrl = publicAppUrl();
  const footerLink = appUrl
    ? `                  <td align="right" style="font-size:11px;font-family:'SF Mono',Menlo,Consolas,monospace;">
                    <a href="${escapeHtml(appUrl)}" class="e-link" style="color:${D.textMute};text-decoration:none;">${escapeHtml(appUrl.replace(/^https?:\/\//, ''))}</a>
                  </td>`
    : '';

  const uuidLine = opts.uuid
    ? `<div class="e-meta" style="margin-top:8px;font-size:10px;color:${D.textMute};font-family:'SF Mono',Menlo,Consolas,monospace;letter-spacing:0.04em;line-height:1.5;word-break:break-all;">
        id: <span class="e-text-sec" style="color:${D.textSec};">${escapeHtml(opts.uuid)}</span>
        &nbsp;·&nbsp; ${sentLabel}: <span class="e-text-sec" style="color:${D.textSec};">${escapeHtml(ts)}</span>
      </div>`
    : `<div class="e-meta" style="margin-top:8px;font-size:10px;color:${D.textMute};font-family:'SF Mono',Menlo,Consolas,monospace;letter-spacing:0.04em;line-height:1.5;">
        ${sentLabel}: <span class="e-text-sec" style="color:${D.textSec};">${escapeHtml(ts)}</span>
      </div>`;

  // `!important` é necessário porque inline-style tem mais especificidade
  // que regra de classe. Sem isso o media query não sobrescreve.
  const lightOverrides = `
    @media (prefers-color-scheme: light) {
      body, .e-bg-outer { background: ${L.bgOuter} !important; color: ${L.textPri} !important; }
      .e-bg-card { background: ${L.bgCard} !important; border-color: ${L.border} !important; }
      .e-bg-inset { background: ${L.bgInset} !important; border-color: ${L.border} !important; }
      .e-bg-footer { background: ${L.bgFooter} !important; border-color: ${L.border} !important; }
      .e-border-top { border-top-color: ${L.border} !important; }
      .e-border-bottom { border-bottom-color: ${L.border} !important; }
      .e-text-pri { color: ${L.textPri} !important; }
      .e-text-sec { color: ${L.textSec} !important; }
      .e-text-mute, .e-meta { color: ${L.textMute} !important; }
      .e-link { color: ${L.textMute} !important; }
      .e-hex-fill { fill: ${t.accent}22 !important; }
    }
  `;

  return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(opts.title)}</title>
<style>${lightOverrides}</style>
</head>
<body class="e-bg-outer" style="margin:0;padding:0;background:${D.bgOuter};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${D.textPri};">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="e-bg-outer" style="background:${D.bgOuter};padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="520" class="e-bg-card" style="max-width:520px;width:100%;background:${D.bgCard};border:1px solid ${D.border};border-radius:12px;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td class="e-border-bottom" style="padding:24px 28px 18px 28px;border-bottom:1px solid ${D.border};">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td style="vertical-align:middle;">
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;">
                      <path d="M12 2L21 7v10l-9 5-9-5V7l9-5z" stroke="${t.accent}" stroke-width="1.6" class="e-hex-fill" fill="${t.accent}11"/>
                      <path d="M8 10l4 2 4-2M12 12v6" stroke="${t.accent}" stroke-width="1.4" stroke-linecap="round"/>
                    </svg>
                    <span class="e-text-pri" style="font-size:18px;font-weight:600;color:${D.textPri};margin-left:8px;letter-spacing:-0.02em;vertical-align:middle;">sCenter</span>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span class="e-text-mute" style="font-size:10px;font-family:'SF Mono',Menlo,Consolas,monospace;color:${D.textMute};letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(tag)}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:28px;">${opts.bodyHtml}</td>
          </tr>

          <!-- Footer -->
          <tr>
            <td class="e-bg-footer e-border-top" style="padding:18px 28px;border-top:1px solid ${D.border};background:${D.bgFooter};">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td class="e-text-mute" style="font-size:11px;color:${D.textMute};font-family:'SF Mono',Menlo,Consolas,monospace;letter-spacing:0.04em;">
                    ${escapeHtml(e('footer_tagline'))}
                  </td>
${footerLink}
                </tr>
              </table>
              ${uuidLine}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── Helpers de conteúdo ───────────────────────────────────────────────
//
// Cada helper aplica a classe `e-*` correspondente. O caller passa só
// o `theme` (pro accent + cor default dark inline) — light vem das
// classes via media query.

/** H1 do email. Usar 1x no topo do bodyHtml. */
export function emailHeading(text: string, t: EmailTheme): string {
  return `<h1 class="e-text-pri" style="margin:0 0 8px 0;font-size:20px;font-weight:600;color:${t.dark.textPri};letter-spacing:-0.01em;">${escapeHtml(text)}</h1>`;
}

/** Parágrafo de corpo (cor secondary, line-height confortável). */
export function emailParagraph(html: string, t: EmailTheme, opts?: { muted?: boolean }): string {
  if (opts?.muted) {
    return `<p class="e-text-mute" style="margin:0 0 14px 0;font-size:14px;line-height:1.55;color:${t.dark.textMute};">${html}</p>`;
  }
  return `<p class="e-text-sec" style="margin:0 0 14px 0;font-size:14px;line-height:1.55;color:${t.dark.textSec};">${html}</p>`;
}

/**
 * Caixa de destaque (border + bg inset). Usada pro código de verificação,
 * status de teste, etc.
 */
export function emailHighlightBox(innerHtml: string, t: EmailTheme): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 22px 0;">
    <tr>
      <td align="center" class="e-bg-inset" style="background:${t.dark.bgInset};border:1px solid ${t.dark.border};border-radius:10px;padding:22px 12px;">
        ${innerHtml}
      </td>
    </tr>
  </table>`;
}

/** Linha grande mono com cor accent — pra códigos, IDs, status. */
export function emailMonoBigLine(text: string, t: EmailTheme): string {
  return `<div style="font-family:'SF Mono',Menlo,Consolas,'Courier New',monospace;font-size:32px;font-weight:600;color:${t.accent};letter-spacing:0.18em;line-height:1;">${escapeHtml(text)}</div>`;
}

/** Linha pequena uppercase de legenda (abaixo do mono big line). */
export function emailCaption(text: string, t: EmailTheme): string {
  return `<div class="e-text-mute" style="margin-top:10px;font-size:11px;font-family:'SF Mono',Menlo,Consolas,monospace;color:${t.dark.textMute};letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(text)}</div>`;
}

/** <strong> com cor primária — pra realçar trechos dentro de parágrafos. */
export function emailStrong(text: string, t: EmailTheme): string {
  return `<strong class="e-text-pri" style="color:${t.dark.textPri};">${escapeHtml(text)}</strong>`;
}
