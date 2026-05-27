/**
 * Indicador visual para o painel detectado no servidor (cPanel/Plesk/
 * DirectAdmin). Renderiza um "pill" com cor de marca e o nome do
 * produto em texto — não é uma reprodução do logotipo oficial, apenas
 * um indicador textual estilizado pra dar destaque visual na aba.
 *
 * Usado na barra de tabs do ServerDetail (aba unificada do painel).
 */

type PanelKind = 'cpanel' | 'plesk' | 'directadmin';

const STYLES: Record<
  PanelKind,
  { bg: string; fg: string; name: string }
> = {
  cpanel: {
    bg: 'bg-[#ff6c2c]',
    fg: 'text-white',
    name: 'cPanel',
  },
  plesk: {
    bg: 'bg-[#52bbe6]',
    fg: 'text-[#0b2447]',
    name: 'Plesk',
  },
  directadmin: {
    bg: 'bg-[#1f3a93]',
    fg: 'text-white',
    name: 'DirectAdmin',
  },
};

export function PanelLogo({ kind }: { kind: PanelKind }) {
  const s = STYLES[kind];
  return (
    <span
      className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-[11.5px] font-semibold tracking-tight ${s.bg} ${s.fg}`}
      aria-label={s.name}
    >
      {s.name}
    </span>
  );
}
