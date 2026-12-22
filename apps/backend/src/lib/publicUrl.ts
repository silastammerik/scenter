// URLs públicas da instalação, lidas do ambiente (sem domínio fixo no código).
//
//   PUBLIC_APP_URL  origem do frontend (ex.: https://monitor.empresa.com)
//   PUBLIC_API_URL  origem da API, quando fica em outro host
//
// Sem PUBLIC_APP_URL, cai na primeira origem de CORS_ORIGIN (que já é a
// origem do frontend). Devolve '' quando nada está configurado.

const trim = (v: string | undefined): string => (v ?? '').trim().replace(/\/$/, '');

/** Origem pública do frontend, sem barra final. '' se não configurada. */
export function publicAppUrl(): string {
  const explicit = trim(process.env.PUBLIC_APP_URL);
  if (explicit) return explicit;
  return trim((process.env.CORS_ORIGIN ?? '').split(',')[0]);
}

/** Origem pública da API, sem barra final. '' se não configurada. */
export function publicApiUrl(): string {
  return trim(process.env.PUBLIC_API_URL);
}
