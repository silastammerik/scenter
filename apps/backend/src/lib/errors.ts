import { t } from '@/lib/i18n';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class ValidationError extends HttpError {
  constructor(message: string, details?: unknown) {
    super(400, message, details);
  }
}

export class NotFoundError extends HttpError {
  constructor(message: string) {
    super(404, message);
  }
}

export class ConflictError extends HttpError {
  constructor(message: string) {
    super(409, message);
  }
}

export class UpstreamError extends HttpError {
  constructor(message: string, details?: unknown) {
    super(502, message, details);
  }
}

/**
 * Traduz mensagens que são keys de tradução (`backend-api:grupo.chave`)
 * dentro de `details` — é assim que schemas Zod, definidos no load do
 * módulo (sem request), carregam mensagens traduzíveis. Roda no
 * errorHandler, dentro do request, então usa o idioma de quem chamou.
 * Qualquer string que não seja uma key conhecida passa intacta.
 */
const I18N_KEY = /^backend-[a-z]+:[\w.-]+$/;

export function localizeDetails<T>(details: T): T {
  if (typeof details === 'string') {
    return (I18N_KEY.test(details) ? t(details) : details) as T;
  }
  if (Array.isArray(details)) return details.map(localizeDetails) as T;
  if (details && typeof details === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(details)) out[k] = localizeDetails(v);
    return out as T;
  }
  return details;
}
