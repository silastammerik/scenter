/** Links públicos do projeto open source, usados na landing. */
const REPO_URL = 'https://github.com/silastammerik/scenter';

export const PROJECT_LINKS = {
  repo: REPO_URL,
  releases: `${REPO_URL}/releases`,
  issues: `${REPO_URL}/issues`,
  license: `${REPO_URL}/blob/main/LICENSE`,
  security: `${REPO_URL}/blob/main/SECURITY.md`,
  x: 'https://x.com/silastisilva',
} as const;

/** Primeiro passo pra instalar o sCenter (modo apresentação da landing). */
export const CLONE_COMMAND = `git clone ${REPO_URL}.git`;

/** Guia de instalação (README) no idioma de quem lê; inglês nos demais. */
export function installGuideUrl(lang: string): string {
  if (lang.startsWith('pt')) return `${REPO_URL}/blob/main/docs/pt-BR/README.md`;
  if (lang.startsWith('es')) return `${REPO_URL}/blob/main/docs/es/README.md`;
  return `${REPO_URL}#readme`;
}
