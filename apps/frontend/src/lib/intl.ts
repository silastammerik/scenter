/**
 * Formatação de datas e números no idioma ATIVO do app.
 *
 * Use estes helpers em vez de `toLocaleString('pt-BR', …)` (fixa o idioma) ou
 * `toLocaleString()` sem argumento (usa o idioma do navegador, que pode ser
 * diferente do idioma escolhido no sCenter).
 */
import i18n from '@/i18n';
import { DEFAULT_LOCALE, intlTag } from '@/lib/locale';

/** Tag BCP-47 do idioma ativo, pronta pra `Intl.*` e `toLocale*String`. */
export function activeIntlTag(): string {
  return intlTag(i18n.language || DEFAULT_LOCALE);
}

type DateInput = Date | string | number;
const toDate = (d: DateInput) => (d instanceof Date ? d : new Date(d));

/** Data + hora (ex: 22/12/2026 08:44). */
export function fmtDateTime(d: DateInput, opts?: Intl.DateTimeFormatOptions): string {
  return toDate(d).toLocaleString(activeIntlTag(), opts);
}

/** Só a data. */
export function fmtDate(d: DateInput, opts?: Intl.DateTimeFormatOptions): string {
  return toDate(d).toLocaleDateString(activeIntlTag(), opts);
}

/** Só a hora. */
export function fmtTime(d: DateInput, opts?: Intl.DateTimeFormatOptions): string {
  return toDate(d).toLocaleTimeString(activeIntlTag(), opts);
}

/** Número com separadores do idioma ativo. */
export function fmtNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  return n.toLocaleString(activeIntlTag(), opts);
}

/** Valor monetário (o valor já deve estar na unidade da moeda, não em centavos). */
export function fmtCurrency(n: number, currency: string, opts?: Intl.NumberFormatOptions): string {
  return n.toLocaleString(activeIntlTag(), { style: 'currency', currency, ...opts });
}
