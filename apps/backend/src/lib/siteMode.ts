/**
 * Modo do site, definido por variáveis de ambiente (lidas a cada chamada).
 *
 *   SIGNUP_ENABLED=false → ninguém cria conta sozinho; quem já tem conta
 *                          continua entrando.
 *   SHOWCASE_SITE=true   → a página inicial vira só apresentação do projeto:
 *                          sem entrar, sem criar conta e com os links do
 *                          repositório. Também desliga o cadastro.
 */
export interface SiteMode {
  signupEnabled: boolean;
  showcase: boolean;
}

function flag(name: string): string {
  return (process.env[name] ?? '').trim().toLowerCase();
}

export function getSiteMode(): SiteMode {
  const showcase = ['true', '1', 'yes', 'on'].includes(flag('SHOWCASE_SITE'));
  const signupOff = ['false', '0', 'no', 'off'].includes(flag('SIGNUP_ENABLED'));
  return { signupEnabled: !showcase && !signupOff, showcase };
}
