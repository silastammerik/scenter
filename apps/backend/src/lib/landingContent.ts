// landingContent — overrides editáveis pelo admin sobre os textos da
// landing page. Os locales/*.json do frontend continuam sendo a fonte
// default (versionada no git). Quando há override em DB pra
// (locale, key), o frontend usa o override; senão cai pro JSON.
//
// Catálogo de chaves controlado aqui — `KNOWN_LANDING_KEYS` é a única
// fonte de verdade do que o admin pode editar. Adicionar/remover chave =
// editar essa constante.

import { currentLocale, isSupportedLocale, listLocales, tr } from '@/lib/i18n';
import { prisma } from '@/lib/prisma';

/** Código de um idioma disponível (pasta em `apps/frontend/src/locales/`). */
export type LandingLocale = string;

/** Idiomas em que a landing pode ser editada: todos os disponíveis. */
export function landingLocales(): LandingLocale[] {
  return listLocales();
}

export type LandingKeyGroup = 'hero' | 'seo';

export interface LandingKeyDef {
  /** Key i18n no namespace `landing` (ex: "hero.headline_l1"). */
  key: string;
  /** Label human-friendly mostrado no editor. */
  label: string;
  /** Agrupamento na UI. */
  group: LandingKeyGroup;
  /** Quando true, render input multilinha (textarea). */
  multiline: boolean;
  /** Descrição/ajuda mostrada como hint embaixo do campo. */
  hint?: string;
  /** Max chars sugerido (SEO title ~60, description ~160). */
  maxChars?: number;
}

/**
 * Catálogo das chaves editáveis. Ordem aqui = ordem na UI.
 *
 * Princípios:
 * - Hero: tudo que aparece above-the-fold (badge, headline em 3 partes,
 *   subline, CTAs, módulos label).
 * - SEO: title + description que vão pro <title>/og:title/twitter:title.
 *
 * Quando adicionar nova key, garantir que existe no
 * apps/frontend/src/locales/{pt-BR,en,es}/landing.json — senão fica sem
 * default e o admin vê valor vazio.
 */
export const KNOWN_LANDING_KEYS: LandingKeyDef[] = [
  // ── Hero ────────────────────────────────────────────────────────────
  {
    key: 'hero.badge_new',
    label: 'Badge — etiqueta',
    group: 'hero',
    multiline: false,
    hint: 'Tag pequena à esquerda do badge (ex: "novo")',
    maxChars: 20,
  },
  {
    key: 'hero.badge_text',
    label: 'Badge — texto principal',
    group: 'hero',
    multiline: false,
    hint: 'Texto que qualifica o ICP no badge (ex: "Para SysAdmins...")',
    maxChars: 80,
  },
  {
    key: 'hero.headline_l1',
    label: 'Headline — parte 1 (branca)',
    group: 'hero',
    multiline: false,
    hint: 'Primeira parte da headline, sem destaque',
    maxChars: 40,
  },
  {
    key: 'hero.headline_l2_prefix',
    label: 'Headline — palavra em destaque (azul)',
    group: 'hero',
    multiline: false,
    hint: 'Palavra ou frase que recebe a cor de destaque',
    maxChars: 30,
  },
  {
    key: 'hero.headline_l2_suffix',
    label: 'Headline — parte 3 (branca)',
    group: 'hero',
    multiline: false,
    hint: 'Última parte da headline (geralmente termina com ponto)',
    maxChars: 40,
  },
  {
    key: 'hero.subline',
    label: 'Subline (parágrafo abaixo da headline)',
    group: 'hero',
    multiline: true,
    hint: 'Promessa concreta + provas. 1-2 frases.',
    maxChars: 320,
  },
  {
    key: 'hero.cta_create',
    label: 'CTA — botão primário (criar conta)',
    group: 'hero',
    multiline: false,
    maxChars: 40,
  },
  {
    key: 'hero.cta_signin',
    label: 'CTA — botão secundário (entrar)',
    group: 'hero',
    multiline: false,
    maxChars: 20,
  },
  {
    key: 'hero.modules_label',
    label: 'Label dos módulos opcionais',
    group: 'hero',
    multiline: false,
    hint: 'Texto pequeno acima dos logos cPanel/Plesk/DirectAdmin',
    maxChars: 40,
  },
  {
    key: 'hero.install_cmd_label',
    label: 'Label do curl install',
    group: 'hero',
    multiline: false,
    hint: 'Texto pequeno acima do bloco do comando curl',
    maxChars: 60,
  },

  // ── SEO ─────────────────────────────────────────────────────────────
  {
    key: 'seo.title',
    label: 'Title (aba do navegador + SERP)',
    group: 'seo',
    multiline: false,
    hint: 'O Google trunca em ~60 chars. Comece com o keyword principal.',
    maxChars: 70,
  },
  {
    key: 'seo.description',
    label: 'Description (meta description + SERP)',
    group: 'seo',
    multiline: true,
    hint: 'O Google trunca em ~155-160 chars. Inclua CTA e benefício.',
    maxChars: 200,
  },
];

/**
 * Catálogo com label/hint no idioma pedido (default: o do request atual) —
 * é o que o editor do admin mostra. Textos em `backend-core.json` →
 * `landing_keys.*`; o catálogo acima é a origem pt-BR e o fallback.
 */
export function localizedLandingKeys(locale: string = currentLocale()): LandingKeyDef[] {
  const pick = (key: string, fallback: string) => {
    const out = tr(locale, key);
    return out === key ? fallback : out;
  };
  return KNOWN_LANDING_KEYS.map((d) => {
    const base = `backend-core:landing_keys.${d.key.replace(/\./g, '_')}`;
    return {
      ...d,
      label: pick(`${base}.label`, d.label),
      ...(d.hint ? { hint: pick(`${base}.hint`, d.hint) } : {}),
    };
  });
}

/** Lookup rápido: key → def. */
const KEY_DEFS_INDEX = new Map(KNOWN_LANDING_KEYS.map((d) => [d.key, d] as const));

export function getLandingKeyDef(key: string): LandingKeyDef | undefined {
  return KEY_DEFS_INDEX.get(key);
}

export function isKnownLandingKey(key: string): boolean {
  return KEY_DEFS_INDEX.has(key);
}

export function isLandingLocale(s: string): s is LandingLocale {
  return isSupportedLocale(s);
}

// ── Persistência ────────────────────────────────────────────────────

export interface LandingOverrideRow {
  locale: string;
  key: string;
  value: string;
  updatedAt: Date;
  updatedById: number | null;
}

/** Retorna todos os overrides agrupados por locale. Pra admin (visão completa). */
export async function getAllLandingOverrides(): Promise<Record<string, Record<string, string>>> {
  const rows = await prisma.landingContentOverride.findMany({
    select: { locale: true, key: true, value: true },
  });
  const grouped: Record<string, Record<string, string>> = {};
  for (const r of rows) {
    if (!grouped[r.locale]) grouped[r.locale] = {};
    grouped[r.locale]![r.key] = r.value;
  }
  return grouped;
}

/** Retorna os overrides de um locale específico. Pra rota pública da Landing. */
export async function getLandingOverridesForLocale(
  locale: string,
): Promise<Record<string, string>> {
  const rows = await prisma.landingContentOverride.findMany({
    where: { locale },
    select: { key: true, value: true },
  });
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

/**
 * Upsert de um override. Quando `value` é null ou vazio depois de trim,
 * remove o override (volta pro default). Retorna o estado final.
 */
export async function setLandingOverride(input: {
  locale: string;
  key: string;
  value: string;
  updatedById: number;
}): Promise<{ deleted: boolean }> {
  const trimmed = input.value.trim();
  if (!trimmed) {
    await prisma.landingContentOverride
      .delete({ where: { locale_key: { locale: input.locale, key: input.key } } })
      .catch(() => undefined);
    return { deleted: true };
  }
  await prisma.landingContentOverride.upsert({
    where: { locale_key: { locale: input.locale, key: input.key } },
    create: {
      locale: input.locale,
      key: input.key,
      value: trimmed,
      updatedById: input.updatedById,
    },
    update: {
      value: trimmed,
      updatedById: input.updatedById,
    },
  });
  return { deleted: false };
}

/** Remove explicitamente um override (vira default). */
export async function deleteLandingOverride(locale: string, key: string): Promise<void> {
  await prisma.landingContentOverride
    .delete({ where: { locale_key: { locale, key } } })
    .catch(() => undefined);
}
