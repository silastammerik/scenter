/**
 * Controles do canto superior direito das telas públicas pré-auth sem topbar
 * própria (Login, Signup). Idioma + tema — os mesmos da landing/dashboard, que
 * essas telas não herdavam por serem cards centrados sem header. Sem isso, quem
 * abre /login ou /signup direto fica preso no locale detectado do navegador,
 * sem nenhum controle pra trocar.
 */
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ThemeToggle, type Theme } from '@/components/ui';

export function AuthTopControls({
  theme,
  setTheme,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
}) {
  return (
    <div className="fixed top-4 right-4 z-50 flex items-center gap-2">
      <LanguageSwitcher />
      <ThemeToggle theme={theme} setTheme={setTheme} />
    </div>
  );
}
