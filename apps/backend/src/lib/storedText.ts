/**
 * Texto gravado no banco e lido por pessoas de idiomas diferentes (alertas e
 * feed de atividades).
 *
 * Quem cria passa a CHAVE + variáveis (`TextRef`), não a frase pronta. No
 * banco ficam as duas coisas: a frase em pt-BR (`title`/`message`/`detail`,
 * fallback e leitura direta no banco) e as refs em `textJson`, resolvidas no
 * idioma de quem lê. Linhas antigas, sem `textJson`, aparecem como foram salvas.
 */
import { SOURCE_LOCALE, currentLocale, tr } from '@/lib/i18n';

export interface TextRef {
  /** Ex.: `backend-events:alert.disk_high.message`. */
  key: string;
  /** Uma variável pode ser outra ref ("há 5 min" dentro da mensagem). */
  vars?: Record<string, string | number | TextRef>;
}

/** Texto literal (dado sem idioma, ex.: "91% (/)") ou ref traduzível. */
export type StorableText = string | TextRef;

export function ref(key: string, vars?: TextRef['vars']): TextRef {
  return { key: `backend-events:${key}`, ...(vars ? { vars } : {}) };
}

export function renderText(locale: string, text: StorableText): string {
  if (typeof text === 'string') return text;
  const vars: Record<string, string | number> = {};
  for (const [name, v] of Object.entries(text.vars ?? {})) {
    vars[name] = typeof v === 'object' ? renderText(locale, v) : v;
  }
  return tr(locale, text.key, vars);
}

/** Frase em pt-BR, pra gravar na coluna de texto. */
export function sourceText(text: StorableText): string {
  return renderText(SOURCE_LOCALE, text);
}

/** Serializa só os campos traduzíveis; `null` quando não há nenhum. */
export function packTexts(fields: Record<string, StorableText | null | undefined>): string | null {
  const refs = Object.entries(fields).filter(([, v]) => v != null && typeof v === 'object');
  return refs.length > 0 ? JSON.stringify(Object.fromEntries(refs)) : null;
}

function isTextRef(v: unknown): v is TextRef {
  return typeof v === 'object' && v !== null && typeof (v as TextRef).key === 'string';
}

export function unpackTexts(json: string | null | undefined): Record<string, TextRef> {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => isTextRef(v)));
  } catch {
    return {};
  }
}

/** Campo no idioma do request; sem ref, o texto gravado. */
export function readText<T extends string | null>(
  json: string | null | undefined,
  field: string,
  stored: T,
): string | T {
  const found = unpackTexts(json)[field];
  return found ? renderText(currentLocale(), found) : stored;
}
