/**
 * `fetch` educado pras APIs públicas de vulnerabilidade.
 *
 *   • User-Agent descritivo: nome do projeto + URL do repositório. Nada
 *     de dado pessoal, hostname, IP ou identificador de servidor.
 *   • Timeout por tentativa (AbortSignal).
 *   • Retry com backoff exponencial em 429, 5xx e erro de rede,
 *     respeitando `Retry-After` quando o servidor manda.
 *
 * Devolve a última `Response` mesmo quando não é 2xx: quem chama decide
 * a mensagem de erro (cada API descreve o erro de um jeito).
 */

export const VULN_USER_AGENT = 'sCenter (+https://github.com/silastammerik/scenter)';

export interface PoliteFetchOptions {
  /** Timeout de cada tentativa. Default 30s. */
  timeoutMs?: number;
  /** Quantas vezes repetir depois da 1ª tentativa. Default 3. */
  retries?: number;
  /** Base do backoff exponencial. Default 1s. */
  baseDelayMs?: number;
  /** Teto de espera entre tentativas (também limita o Retry-After). Default 60s. */
  maxDelayMs?: number;
}

let sleepImpl: (ms: number) => Promise<void> = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Só pra testes: troca o `sleep` pra não esperar de verdade. */
export function setSleepForTests(fn: ((ms: number) => Promise<void>) | null): void {
  sleepImpl = fn ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
}

export function politeSleep(ms: number): Promise<void> {
  return sleepImpl(ms);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** `Retry-After` em segundos ou data HTTP → milissegundos. null se ausente/inválido. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  if (Number.isFinite(at)) return Math.max(0, at - now);
  return null;
}

export async function politeFetch(
  url: string,
  init: RequestInit = {},
  opts: PoliteFetchOptions = {},
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const retries = opts.retries ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 1000;
  const maxDelayMs = opts.maxDelayMs ?? 60_000;

  const headers = new Headers(init.headers);
  headers.set('User-Agent', VULN_USER_AGENT);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      lastError = err;
    }
    if (res && !isRetryableStatus(res.status)) return res;
    if (attempt === retries) {
      if (res) return res;
      break;
    }
    const backoff = baseDelayMs * 2 ** attempt;
    const retryAfter = res ? parseRetryAfter(res.headers.get('retry-after')) : null;
    // Descarta o corpo da resposta que não vamos usar (libera o socket).
    if (res) await res.arrayBuffer().catch(() => undefined);
    await sleepImpl(Math.min(maxDelayMs, Math.max(backoff, retryAfter ?? 0)));
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`falha de rede em ${new URL(url).host}: ${reason}`);
}
