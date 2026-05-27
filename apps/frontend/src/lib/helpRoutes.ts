/**
 * Catálogo de categorias da ajuda + helper pra mapear section id → category
 * slug. Vive fora do componente principal pra ser reutilizado pelo
 * `HelpLink` (componente leve que cria atalhos pra a doc) sem precisar
 * importar a tela inteira de Help.
 */

export interface HelpCategory {
  slug: string;
  label: string;
  description: string;
  sections: string[]; // ordem importa — renderiza nessa sequência no TOC
}

export const HELP_CATEGORIES: HelpCategory[] = [
  {
    slug: 'comecar',
    label: 'Começar',
    description: 'Primeiros passos: instalar agent, cadastrar servidor, novidades.',
    sections: ['comecando', 'novidades', 'atalhos'],
  },
  {
    slug: 'servidores',
    label: 'Servidores',
    description: 'Gerenciar servidores, agent e painéis (WHM/Plesk).',
    sections: ['servidores', 'agent', 'painel-whm'],
  },
  {
    slug: 'monitoramento',
    label: 'Monitoramento',
    description: 'Métricas, alertas, atividades, probes de conectividade.',
    sections: ['monitoramento', 'alertas', 'atividades', 'probes'],
  },
  {
    slug: 'operacao',
    label: 'Operação',
    description: 'Atualizações de pacote, upgrade do cPanel, terminal e jobs agendados.',
    sections: ['atualizacoes', 'cpanel-upgrade', 'terminal', 'agendado', 'proxy', 'backups'],
  },
  {
    slug: 'seguranca',
    label: 'Segurança',
    description:
      'Vulnerabilidades (CVE) em pacotes do sistema, hardening (configuração) e glossário (CVE, KEV, CVSS, advisory).',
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
    label: 'Troubleshooting',
    description: 'Cenários comuns de problemas e como destravar.',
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
