// landingHtml — renderiza o HTML final da landing a partir do template (index.html
// servido pelo nginx) + textos atuais (override ?? default). Injeta:
//   1. class="dark" no <html> (tema correto antes do JS)
//   2. <title>, meta description, og/twitter title+description
//   3. #ssr-hero — bloco VISÍVEL do hero (headline=LCP), pintado antes do JS
//   4. <script>window.__LANDING_BOOT__</script> — overrides p/ o front mesclar
//      sincronamente no i18n (sem fetch, sem flash, e o render do React bate
//      com o #ssr-hero)
//   5. atualiza o <h1> do <noscript> (crawler sem-JS vê headline editada)
//
// NÃO é SSR do React (sem hydration). O #ssr-hero é um bloco separado que o
// front remove no mount — evita a fragilidade de hydration mismatch.

import type { LandingLocale } from '@/lib/landingContent';
import type { SiteMode } from '@/lib/siteMode';

// URLs públicas da instalação. O compose define PUBLIC_API_URL/PUBLIC_APP_URL
// com o domínio do usuário; sem env, vale a origem da própria requisição
// (domínio único: landing, app e API na mesma origem).
const ENV_API_URL = (process.env.PUBLIC_API_URL || '').replace(/\/$/, '');
const ENV_APP_URL = (process.env.PUBLIC_APP_URL || '').replace(/\/$/, '');

// Marcador do domínio no index.html e no hero pré-pintado. O HTML renderizado
// fica em cache SEM o domínio; `applyPublicUrls` troca o marcador a cada
// requisição (o Host não entra na chave do cache).
const DOMAIN_PLACEHOLDER = 'https://your-domain.com';

const HERO_INSTALL_CMD = `curl -fsSL ${DOMAIN_PLACEHOLDER}/agent/install.sh | sudo bash`;

// URLs de CTA (iguais às do bloco <noscript>): relativas quando landing e
// app dividem a origem, absolutas quando PUBLIC_APP_URL aponta pra outro host.
const APP_SIGNUP = `${ENV_APP_URL}/signup`;
const APP_LOGIN = `${ENV_APP_URL}/login`;

// Modo apresentação: no lugar de conta e agent, o repositório do projeto.
const REPO_URL = 'https://github.com/silastammerik/scenter';
const CLONE_CMD = `git clone ${REPO_URL}.git`;

/** Guia de instalação no idioma (espelha `installGuideUrl` do frontend). */
function installGuideUrl(locale: string): string {
  if (locale.startsWith('pt')) return `${REPO_URL}/blob/main/docs/pt-BR/README.md`;
  if (locale.startsWith('es')) return `${REPO_URL}/blob/main/docs/es/README.md`;
  return `${REPO_URL}#readme`;
}

export interface LandingRenderInput {
  /** index.html cru (com os asset tags hasheados do build atual). */
  template: string;
  locale: LandingLocale;
  /** Resolve o texto final de uma key dotted: override(banco) ?? default(json). */
  get: (key: string) => string;
  /** Só os overrides do banco (pro boot script — o front já tem os defaults). */
  overrides: Record<string, string>;
  /** Cadastro aberto? Página só de apresentação? */
  site: SiteMode;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Bloco visível do hero — replica o topo do hero React (Variant B). */
function heroBlock(get: (k: string) => string, locale: string, site: SiteMode): string {
  const badgeNew = escapeHtml(get('hero.badge_new'));
  const badgeText = escapeHtml(get('hero.badge_text'));
  const l1 = escapeHtml(get('hero.headline_l1'));
  const l2p = escapeHtml(get('hero.headline_l2_prefix'));
  const l2s = escapeHtml(get('hero.headline_l2_suffix'));
  const subline = escapeHtml(get('hero.subline'));
  const ctaCreate = escapeHtml(get('hero.cta_create'));
  const ctaSignin = escapeHtml(get('hero.cta_signin'));
  const ctaGithub = escapeHtml(get('hero.cta_github'));
  const modulesLabel = escapeHtml(get('hero.modules_label'));

  const primary = 'text-zinc-950 font-medium border border-transparent shadow-sm" style="background:var(--accent)';
  const outline = 'border hairline bg-white/[.02]';
  const link = (href: string, label: string, look: string): string =>
    `<a href="${href}" class="ring-accent rounded-md inline-flex items-center justify-center gap-1.5 transition-colors h-10 text-[14px] px-4 ${look}">${label}</a>`;
  const access = site.showcase
    ? link(installGuideUrl(locale), escapeHtml(get('footer.install_guide')), primary)
    : [
        site.signupEnabled ? link(APP_SIGNUP, ctaCreate, primary) : '',
        link(APP_LOGIN, ctaSignin, site.signupEnabled ? outline : primary),
      ].join('');
  const command = site.showcase ? CLONE_CMD : HERO_INSTALL_CMD;

  // Classes espelham o Btn lg (primary/outline) e o markup do hero React, pra
  // o #ssr-hero ficar visualmente idêntico até o React montar e removê-lo.
  return `
<div id="ssr-hero" class="landing-display relative overflow-hidden">
  <!-- Reserva a altura do header sticky (h-11 + borda) pra o headline não
       descer quando o React montar a nav → evita CLS no swap. -->
  <div class="h-11 border-b hairline"></div>
  <div class="absolute -top-40 left-1/2 -translate-x-1/2 w-[1100px] h-[600px] blur-[140px] opacity-30 pointer-events-none" style="background:radial-gradient(closest-side, var(--accent), transparent 70%)"></div>
  <div class="relative max-w-6xl mx-auto px-6 pt-16 pb-6 text-center">
    <span class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border hairline text-[12px] text-zinc-400 mb-6 bg-white/[.02]">
      <span class="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider" style="background:var(--accent-soft);color:var(--accent)">${badgeNew}</span>
      <span>${badgeText}</span>
    </span>
    <h1 class="display leading-[.95] whitespace-nowrap mx-auto" style="font-size:clamp(18px, 4.8vw, 64px)">
      ${l1} <span style="color:var(--accent)">${l2p}</span> ${l2s}
    </h1>
    <p class="mt-5 text-zinc-400 text-[16px] md:text-[17px] max-w-2xl mx-auto leading-relaxed">${subline}</p>
    <div class="mt-6 flex flex-wrap justify-center items-center gap-3">
      ${access}
      ${link(REPO_URL, ctaGithub, outline)}
    </div>
    <div class="mt-5 flex justify-center">
      <div class="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-md border hairline font-mono text-[12px] text-zinc-300 bg-white/[.03] max-w-full">
        <span class="text-[color:var(--accent)] shrink-0 select-none">$</span>
        <code class="truncate whitespace-nowrap overflow-x-auto">${escapeHtml(command)}</code>
      </div>
    </div>
    <div class="mt-10 text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">${modulesLabel}</div>
  </div>
</div>`.trim();
}

/** Substitui o content de uma meta tag (name= ou property=), tolerando newlines. */
function replaceMeta(html: string, kind: 'name' | 'property', key: string, value: string): string {
  const re = new RegExp(`(<meta\\s+${kind}="${key}"\\s+content=")[^"]*(")`, 's');
  if (re.test(html)) return html.replace(re, `$1${value}$2`);
  // ordem invertida de atributos (content antes do name/property)
  const re2 = new RegExp(`(<meta\\s+content=")[^"]*("\\s+${kind}="${key}")`, 's');
  return html.replace(re2, `$1${value}$2`);
}

/**
 * Tira do <noscript> o que não vale no modo atual: o link de criar conta e,
 * no modo apresentação, também o de entrar e o comando do agent.
 */
export function applySiteMode(template: string, site: SiteMode): string {
  let html = template;
  if (!site.signupEnabled) {
    html = html
      .replace(/<a href="\/signup">[^<]*<\/a>\s*·\s*/g, '')
      .replace(/\s*·\s*<a href="\/signup">[^<]*<\/a>/g, '');
  }
  if (site.showcase) {
    html = html.replace(/<a href="\/login">[^<]*<\/a>/g, `<a href="${REPO_URL}">GitHub</a>`);
    html = html.replaceAll(HERO_INSTALL_CMD, CLONE_CMD);
    html = html.replaceAll('Instale o agent no seu servidor:', 'Instale no seu servidor:');
  }
  return html;
}

export function renderLandingHtml(input: LandingRenderInput): string {
  const { template, locale, get, overrides, site } = input;
  let html = applySiteMode(template, site);

  const title = get('seo.title');
  const desc = get('seo.description');
  const titleAttr = escapeHtml(title);
  const descAttr = escapeHtml(desc);

  // 1. <html> tema dark + lang correto
  html = html.replace(/<html\s+lang="[^"]*"\s*>/, `<html lang="${locale}" class="dark">`);

  // 2. <title> + metas
  if (title) html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${titleAttr}</title>`);
  if (desc) {
    html = replaceMeta(html, 'name', 'description', descAttr);
    html = replaceMeta(html, 'property', 'og:description', descAttr);
    html = replaceMeta(html, 'name', 'twitter:description', descAttr);
  }
  if (title) {
    html = replaceMeta(html, 'property', 'og:title', titleAttr);
    html = replaceMeta(html, 'name', 'twitter:title', titleAttr);
  }

  // 5. <noscript> — atualiza o 1º <h1> (headline) pro crawler sem-JS.
  const headlineFull = escapeHtml(
    [get('hero.headline_l1'), get('hero.headline_l2_prefix'), get('hero.headline_l2_suffix')]
      .filter(Boolean)
      .join(' '),
  );
  if (headlineFull) {
    html = html.replace(/<h1>[\s\S]*?<\/h1>/, `<h1>${headlineFull}</h1>`);
  }

  // 5b. <noscript> + footer — os links de /signup e /login são relativos
  //     no template; com PUBLIC_APP_URL definido viram absolutos.
  if (ENV_APP_URL) {
    html = html.replaceAll('href="/signup"', `href="${ENV_APP_URL}/signup"`);
    html = html.replaceAll('href="/login"', `href="${ENV_APP_URL}/login"`);
  }

  // 3. #ssr-hero antes do #root
  html = html.replace('<div id="root"></div>', `${heroBlock(get, locale, site)}\n    <div id="root"></div>`);

  // 4. boot script (overrides p/ o i18n mesclar sincronamente). Escapa </script>.
  const bootJson = JSON.stringify({ locale, overrides, site }).replace(/<\//g, '<\\/');
  const bootScript = `<script>window.__LANDING_BOOT__=${bootJson};</script>`;
  html = html.replace(/<script\s+type="module"/, `${bootScript}\n    <script type="module"`);

  return html;
}

/**
 * Aplica o domínio da instalação no HTML já renderizado: comando de install
 * do agent, canonical, og:url e og:image absolutos. `origin` é a origem
 * pública da requisição (ex.: https://monitor.empresa.com); vazio = não
 * injeta as tags de SEO que exigem URL absoluta.
 */
export function applyPublicUrls(html: string, origin: string): string {
  const apiUrl = ENV_API_URL || origin;
  if (apiUrl) html = html.replaceAll(DOMAIN_PLACEHOLDER, apiUrl);
  if (!origin) return html;
  const base = escapeHtml(origin);
  html = html.replaceAll('content="/og-image.png"', `content="${base}/og-image.png"`);
  const seo =
    `<link rel="canonical" href="${base}/" />\n` +
    `    <meta property="og:url" content="${base}/" />\n    `;
  return html.replace('<meta name="author"', `${seo}<meta name="author"`);
}
