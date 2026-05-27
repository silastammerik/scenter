/**
 * Logo oficial do painel (cPanel, Plesk, DirectAdmin) — pill ADAPTATIVO
 * por tema, sem reprocessar imagens.
 *
 * Light mode (default):
 *   - Container: pill branco com borda sutil.
 *   - cpanel/plesk: PNGs com alpha mostram cores naturais (laranja/azul).
 *   - directadmin: JPG com fundo branco — o fundo se funde com o pill
 *     branco, só o logo escuro fica visível.
 *
 * Dark mode (html.dark):
 *   - Container: pill preto com borda sutil branca.
 *   - cpanel/plesk: filter `brightness(0) invert(1)` força silhueta branca
 *     preservando transparência.
 *   - directadmin: filter `invert(1) grayscale(1)` — fundo branco do JPG
 *     vira preto (match com pill preto), logo escuro vira branco visível.
 *
 * Os 2 estilos do container ficam num className duplicado (light primeiro,
 * dark via `html.dark` override — mesmo padrão do resto do app). Os
 * filtros são aplicados via classe customizada com selector `.dark` no
 * CSS pra evitar JS de detecção de tema.
 *
 * Trademark: uso nominativo legítimo ("somos compatíveis com X").
 */

type PanelKind = 'cpanel' | 'plesk' | 'directadmin';

const LOGOS: Record<PanelKind, { src: string; alt: string }> = {
  cpanel: { src: '/logos/cpanel.png', alt: 'cPanel' },
  plesk: { src: '/logos/plesk.png', alt: 'Plesk' },
  directadmin: { src: '/logos/directadmin.jpg', alt: 'DirectAdmin' },
};

export function PanelBrandLogo({
  kind,
  height = 24,
}: {
  kind: PanelKind;
  /** Altura visual do logo em px. Default 24. */
  height?: number;
}) {
  const logo = LOGOS[kind];
  // Classe de filtro CSS aplicada só em dark mode via `html.dark` (definido
  // no index.css). Tipo do logo determina o filter porque DA é JPG sem alpha
  // e precisa de tratamento diferente dos PNGs alpha do cpanel/plesk.
  const filterClass =
    kind === 'directadmin' ? 'panel-logo--invert-jpg' : 'panel-logo--invert-alpha';
  return (
    <span
      className="panel-logo-pill inline-flex items-center justify-center rounded-md px-3 py-2"
      style={{ minWidth: height * 3.5 }}
    >
      <img
        src={logo.src}
        alt={logo.alt}
        loading="lazy"
        decoding="async"
        className={filterClass}
        style={{ height, width: 'auto', maxWidth: '100%' }}
      />
    </span>
  );
}
