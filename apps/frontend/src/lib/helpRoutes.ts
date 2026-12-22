/**
 * Catálogo de categorias da ajuda + helper pra mapear section id → category
 * slug. Vive fora do componente principal pra ser reutilizado pelo
 * `HelpLink` (componente leve que cria atalhos pra a doc) sem precisar
 * importar a tela inteira de Help.
 */

export interface HelpCategory {
  /** Label e descrição vêm de `help:categories.<slug>.{label,description}`. */
  slug: string;
  sections: string[]; // ordem importa — renderiza nessa sequência no TOC
}

export const HELP_CATEGORIES: HelpCategory[] = [
  {
    slug: 'comecar',
    sections: ['comecando', 'novidades', 'atalhos'],
  },
  {
    slug: 'servidores',
    sections: ['servidores', 'agent', 'painel-whm'],
  },
  {
    slug: 'monitoramento',
    sections: ['monitoramento', 'alertas', 'atividades', 'probes'],
  },
  {
    slug: 'operacao',
    sections: ['atualizacoes', 'cpanel-upgrade', 'terminal', 'agendado', 'proxy', 'backups'],
  },
  {
    slug: 'seguranca',
    sections: [
      'vulnerabilidades',
      'cve-glossario',
      'kev-glossario',
      'advisory-glossario',
      'hardening',
      'cve-feeds-admin',
    ],
  },
  {
    slug: 'troubleshooting',
    sections: ['troubleshooting'],
  },
];

/** Mapeia section id → slug da categoria. Retorna null se não mapeado. */
export function categoryOfSection(sectionId: string): string | null {
  for (const c of HELP_CATEGORIES) {
    if (c.sections.includes(sectionId)) return c.slug;
  }
  return null;
}
