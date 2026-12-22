// HelpScreen — página de ajuda do sCenter.
//
// Documenta tudo que o sistema faz, organizado em categorias com TOC
// lateral fixo. Conteúdo embutido (sem fetch) porque é editorial que
// evolui junto com o código — versionar com o release evita
// "doc desatualizada vs feature nova".
//
// Busca: filtro client-side baseado em `keywords` declarados por seção.
// Navegação por anchor: `/help#cpanel-upgrade` rola pra seção certa,
// usado pelo componente <HelpLink anchor> em todo lugar da app.
//
// Extraído de pages/Dashboard.tsx no slice #15. Sem mudança de comportamento.
// Inclui: HelpScreen + HelpScreenContent + HelpCategoryPage + HelpTopicPage
// + HelpTopicNotFound + HelpTranslationBanner + HelpAllSections + HelpIndex
// + HelpNotFound + HelpSection + Callout + HelpFilterContext + SECTION_LABELS
// + HELP_SECTION_KEYWORDS + CHANGELOG.

import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import { Card } from '@/components/ui';
import { HELP_CATEGORIES, categoryOfSection, type HelpCategory } from '@/lib/helpRoutes';
import { HelpTicketsPanel } from '@/features/help/tickets/HelpTicketsPanel';

/**
 * Página de ajuda — documenta tudo que o sCenter faz, organizado em
 * seções com TOC lateral fixo. Conteúdo embutido (sem fetch) porque é
 * editorial que evolui junto com o código — versionar com o release
 * evita "doc desatualizada vs feature nova".
 *
 * Busca: filtro client-side baseado em `keywords` declarados por seção.
 * Navegação por anchor: `/help#cpanel-upgrade` rola pra seção certa,
 * usado pelo componente `<HelpLink anchor>` em todo lugar da app.
 */
const HelpFilterContext = createContext<{
  query: string;
  activeCategory: string | null;
  activeTopic: string | null;
}>({ query: '', activeCategory: null, activeTopic: null });

/** Labels human-friendly dos sections (espelha o que está no <HelpSection>). */
const SECTION_LABELS: Record<string, string> = {
  novidades: 'Novidades',
  comecando: 'Começando',
  servidores: 'Servidores',
  agent: 'Agent',
  'painel-whm': 'Painel WHM/Plesk',
  monitoramento: 'Monitoramento',
  alertas: 'Alertas',
  atividades: 'Atividades',
  vulnerabilidades: 'Vulnerabilidades (CVE)',
  'cve-glossario': 'O que é CVE',
  'kev-glossario': 'O que é CISA KEV',
  'advisory-glossario': 'O que é Advisory (USN/RHSA/DSA)',
  hardening: 'Hardening (audit)',
  'cve-feeds-admin': 'CVE Feeds (admin)',
  atualizacoes: 'Atualizações',
  'cpanel-upgrade': 'Upgrade cPanel',
  terminal: 'Terminal',
  agendado: 'Comandos agendados',
  proxy: 'Proxy outbound',
  probes: 'Probes de conectividade',
  atalhos: 'Atalhos & URLs',
  troubleshooting: 'Troubleshooting',
};

export function HelpScreen({
  category,
  topic,
}: {
  category: string | null;
  topic: string | null;
}) {
  // Sem categoria → índice (grade de categorias + busca global).
  if (!category) {
    return <HelpIndex />;
  }

  const cat = HELP_CATEGORIES.find((c) => c.slug === category);
  if (!cat) {
    return <HelpNotFound slug={category} />;
  }

  // Topic dado: renderiza UMA seção sozinha (página dedicada).
  // Topic undefined: renderiza a página da categoria com cards de seções.
  if (topic) {
    if (!cat.sections.includes(topic)) {
      return <HelpTopicNotFound category={cat} topic={topic} />;
    }
    return <HelpTopicPage category={cat} topic={topic} />;
  }
  return <HelpCategoryPage category={cat} />;
}

/**
 * Página de categoria — mostra CARDS das seções, não conteúdo inline.
 * Click num card vai pra `/help/<cat>/<section>`.
 */
function HelpCategoryPage({ category: cat }: { category: HelpCategory }) {
  const { t } = useTranslation('help');
  const navigate = (href: string) => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  const catLabel = t(`categories.${cat.slug}.label`, { defaultValue: cat.label });
  const catDesc = t(`categories.${cat.slug}.description`, { defaultValue: cat.description });
  return (
    <div className="p-5 max-w-5xl mx-auto w-full">
      <div className="mb-4">
        <div className="flex items-center gap-2 text-[12px] text-zinc-500 mb-2">
          <a
            href="/help"
            onClick={(e) => {
              e.preventDefault();
              navigate('/help');
            }}
            className="hover:text-zinc-200"
          >
            {t('breadcrumb.root')}
          </a>
          <I.ChevronR size={11} />
          <span className="text-zinc-300">{catLabel}</span>
        </div>
        <h1 className="text-[26px] font-medium tracking-tight">{catLabel}</h1>
        <p className="text-[13px] text-zinc-500 mt-1">{catDesc}</p>
      </div>

      <HelpTranslationBanner />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {cat.sections.map((sid) => (
          <button
            key={sid}
            type="button"
            onClick={() => navigate(`/help/${cat.slug}/${sid}`)}
            className="text-left p-4 rounded-lg border hairline bg-white/[.02] hover:bg-white/[.04] transition-colors group"
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <h2 className="text-[15px] font-medium text-zinc-100">
                {t(`sections.${sid}`, { defaultValue: SECTION_LABELS[sid] ?? sid })}
              </h2>
              <I.ChevronR
                size={12}
                className="text-zinc-500 group-hover:text-zinc-300 transition-colors"
              />
            </div>
            <p className="text-[12px] text-zinc-500 line-clamp-2">
              {HELP_SECTION_KEYWORDS[sid]?.split(' ').slice(0, 10).join(', ') || '—'}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Banner mostrado em páginas de help quando o idioma ativo não é pt-BR.
 * Avisa que o conteúdo do artigo ainda está em português enquanto a
 * tradução completa não rola. Não bloqueia leitura — é um info banner.
 *
 * Decisão: traduzir o CHROME (categorias, breadcrumbs, navegação, busca)
 * antes do conteúdo é melhor UX que esperar tudo perfeito — o user
 * navega no idioma dele e lê o artigo em pt se precisar.
 */
function HelpTranslationBanner() {
  const { t, i18n } = useTranslation('help');
  if (i18n.language === 'pt-BR') return null;
  return (
    <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/[.07] p-3">
      <div className="text-[12px] font-medium text-amber-200 mb-0.5">
        {t('translation_banner.title')}
      </div>
      <div className="text-[12px] text-amber-100/80 leading-relaxed">
        {t('translation_banner.body')}
      </div>
    </div>
  );
}

function HelpTopicNotFound({
  category,
  topic,
}: {
  category: HelpCategory;
  topic: string;
}) {
  const { t } = useTranslation('help');
  const catLabel = t(`categories.${category.slug}.label`, { defaultValue: category.label });
  return (
    <div className="p-5 max-w-3xl mx-auto w-full">
      <Card className="p-5 text-center">
        <div className="text-[14px] text-zinc-200">
          <span dangerouslySetInnerHTML={{ __html: t('topic_not_found.message_html', { topic }) }} />
          <a
            href={`/help/${category.slug}`}
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState({}, '', `/help/${category.slug}`);
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="text-[color:var(--accent)] hover:underline"
          >
            {catLabel}
          </a>
          .
        </div>
      </Card>
    </div>
  );
}

/**
 * Página de tópico (1 seção) — renderiza só o `<HelpSection>` daquele
 * id, com breadcrumb completo + navegação prev/next entre tópicos da
 * mesma categoria. O contexto define `activeTopic`, que faz todas as
 * outras seções retornarem null.
 */
function HelpTopicPage({
  category: cat,
  topic,
}: {
  category: HelpCategory;
  topic: string;
}) {
  const { t } = useTranslation('help');
  const idx = cat.sections.indexOf(topic);
  const prev = idx > 0 ? cat.sections[idx - 1] : null;
  const next = idx < cat.sections.length - 1 ? cat.sections[idx + 1] : null;
  const navigate = (href: string) => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  const catLabel = t(`categories.${cat.slug}.label`, { defaultValue: cat.label });
  const topicLabel = t(`sections.${topic}`, { defaultValue: SECTION_LABELS[topic] ?? topic });

  // Scroll pra topo no mount (URL trocou de tópico).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [topic]);

  return (
    <div className="p-5 max-w-4xl mx-auto w-full">
      <div className="mb-4">
        <div className="flex items-center gap-2 text-[12px] text-zinc-500 mb-2 flex-wrap">
          <a
            href="/help"
            onClick={(e) => {
              e.preventDefault();
              navigate('/help');
            }}
            className="hover:text-zinc-200"
          >
            {t('breadcrumb.root')}
          </a>
          <I.ChevronR size={11} />
          <a
            href={`/help/${cat.slug}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(`/help/${cat.slug}`);
            }}
            className="hover:text-zinc-200"
          >
            {catLabel}
          </a>
          <I.ChevronR size={11} />
          <span className="text-zinc-300">{topicLabel}</span>
        </div>
      </div>

      <HelpTranslationBanner />

      <HelpFilterContext.Provider
        value={{ query: '', activeCategory: cat.slug, activeTopic: topic }}
      >
        <article className="space-y-6">
          <HelpAllSections />
        </article>
      </HelpFilterContext.Provider>

      {/* Prev/Next */}
      <div className="mt-10 pt-5 border-t hairline grid grid-cols-2 gap-3">
        {prev ? (
          <button
            type="button"
            onClick={() => navigate(`/help/${cat.slug}/${prev}`)}
            className="text-left p-3 rounded-md border hairline hover:bg-white/[.025] transition-colors flex items-center gap-2"
          >
            <I.ChevronL size={14} className="text-zinc-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
                {t('topic_nav.prev')}
              </div>
              <div className="text-[13px] text-zinc-200 truncate">
                {t(`sections.${prev}`, { defaultValue: SECTION_LABELS[prev] ?? prev })}
              </div>
            </div>
          </button>
        ) : (
          <div />
        )}
        {next ? (
          <button
            type="button"
            onClick={() => navigate(`/help/${cat.slug}/${next}`)}
            className="text-left p-3 rounded-md border hairline hover:bg-white/[.025] transition-colors flex items-center gap-2 justify-end"
          >
            <div className="min-w-0 text-right">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-mono">
                {t('topic_nav.next')}
              </div>
              <div className="text-[13px] text-zinc-200 truncate">
                {t(`sections.${next}`, { defaultValue: SECTION_LABELS[next] ?? next })}
              </div>
            </div>
            <I.ChevronR size={14} className="text-zinc-500 shrink-0" />
          </button>
        ) : (
          <div />
        )}
      </div>
    </div>
  );
}

/**
 * Render-all wrapper — usado pelo `HelpTopicPage`. As seções abaixo
 * fazem self-filter via context: só a `activeTopic` retorna conteúdo,
 * todas as outras viram null. Mantém o JSX original em um único lugar.
 */
function HelpAllSections() {
  return <HelpScreenContent />;
}

/**
 * Conteúdo bruto de TODAS as seções da página de ajuda. Cada `<HelpSection>`
 * faz self-filter via contexto — só renderiza se `id === activeTopic`.
 * Mantém o JSX em um lugar só pra editar sem duplicar.
 */
function HelpScreenContent() {
  return (
    <>
          <HelpSection id="novidades" title="Novidades">
            <p>
              Histórico das mudanças recentes do sCenter. Itens mais recentes no topo. Pra ver o
              que mudou desde a última vez que você usou, role daqui pra baixo até reconhecer.
            </p>
            <div className="space-y-3">
              {CHANGELOG.map((entry) => (
                <div
                  key={entry.version}
                  className="rounded-md border hairline bg-white/[.02] p-3"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-zinc-100">
                        v{entry.version}
                      </span>
                      {entry.tag && (
                        <span
                          className={`text-[10.5px] uppercase tracking-wider px-1.5 py-0.5 rounded ring-1 ${
                            entry.tag === 'feature'
                              ? 'bg-emerald-500/10 ring-emerald-500/30 text-emerald-300'
                              : entry.tag === 'fix'
                                ? 'bg-amber-500/10 ring-amber-500/30 text-amber-300'
                                : 'bg-zinc-500/10 ring-zinc-500/30 text-zinc-300'
                          }`}
                        >
                          {entry.tag}
                        </span>
                      )}
                    </div>
                    <span className="text-[11.5px] font-mono text-zinc-500">{entry.date}</span>
                  </div>
                  <div className="text-[13px] text-zinc-200 mb-1">{entry.title}</div>
                  <ul className="list-disc list-inside text-[12.5px] text-zinc-400 space-y-0.5">
                    {entry.items.map((it, i) => (
                      <li key={i}>{it}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </HelpSection>

          <HelpSection id="comecando" title="Começando">
            <p>
              O sCenter monitora servidores Linux — com cPanel, Plesk, ou agent-only. O fluxo
              típico em 3 passos:
            </p>
            <ol className="list-decimal list-inside space-y-1.5 pl-2">
              <li>
                Adicione o servidor em <kbd>Servidores → Adicionar</kbd> informando label e
                hostname.
              </li>
              <li>
                Instale o agent rodando o comando bash exibido após o cadastro (1 linha, copy &
                paste). O agent é um shell script, sem dependências exóticas.
              </li>
              <li>
                Em ~60s o primeiro snapshot chega e o servidor aparece online no dashboard.
              </li>
            </ol>
            <Callout>
              Se o servidor for cPanel ou Plesk, você pode <strong>opcionalmente</strong> adicionar
              um API token do painel pra coletar dados extras (contas, certificados, DNS, etc.).
              Não é obrigatório — o agent já dá conta da maior parte.
            </Callout>
          </HelpSection>

          <HelpSection id="servidores" title="Servidores">
            <p>
              A lista principal de servidores (página inicial e <kbd>/servers</kbd>) mostra cada
              host com bolinha de status, OS/painel detectado, CPU%, RAM%, Disco%, e — se houver
              patch nova do cPanel publicada — um chip âmbar{' '}
              <span className="font-mono text-amber-300">→ versão.X.Y</span>.
            </p>
            <h3>Adicionar</h3>
            <p>
              Clique <strong>Adicionar servidor</strong> no topo. Campos:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>Label</strong> — nome amigável (aparece em tudo).
              </li>
              <li>
                <strong>Hostname</strong> — FQDN ou IP. Pra cPanel, use o hostname público.
              </li>
              <li>
                <strong>Grupo</strong> (opcional) — pra organizar por cliente/ambiente.
              </li>
              <li>
                Credenciais WHM (opcional, agent-first é OK).
              </li>
            </ul>
            <h3>Editar / Excluir</h3>
            <p>
              Botão <strong>Editar</strong> no header do server detail. Você pode mudar label,
              hostname, grupo, porta/usuário WHM e flag de TLS insecure. Trocar API token tem fluxo
              separado (<strong>Adicionar token</strong>) com validação de live ping. <strong>Excluir</strong>{' '}
              remove snapshots, tasks, alertas, atividades — cascade total.
            </p>
          </HelpSection>

          <HelpSection id="agent" title="Agent">
            <p>
              O agent é um script bash (<span className="font-mono">/opt/scenter/agent.sh</span>)
              executado via systemd. A cada ~60s ele coleta um snapshot do host e envia
              autenticado via token único.
            </p>
            <h3>Coleta inclui</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>CPU, RAM, swap, load average, disco, filesystems</li>
              <li>Interfaces de rede + ping latency</li>
              <li>Top processos (CPU e memória)</li>
              <li>Serviços systemd ativos</li>
              <li>Versão cPanel/Plesk e principais checks de segurança</li>
              <li>Pacotes pendentes de update (apt/dnf/zypper)</li>
              <li>Logins do root (via <span className="font-mono">last -F root</span>)</li>
              <li>Estado de reboot pendente (needrestart, dnf-utils, etc.)</li>
            </ul>
            <h3>Auto-update</h3>
            <p>
              O agent verifica a versão dele a cada tick contra o backend. Quando há versão nova,
              baixa, valida assinatura básica (shebang + AGENT_VERSION), substitui e reinicia.
              Você nunca precisa SSH no servidor pra atualizar o agent — toda atualização do
              sCenter chega sozinha em ~60s.
            </p>
            <h3>Reinstalar</h3>
            <p>
              Botão <strong>Reinstalar</strong> no header do server. Útil se o systemd unit
              quebrou, mudou de hostname, ou só pra ter certeza do estado. O comando rola o mesmo
              <span className="font-mono"> install.sh</span> via curl|bash.
            </p>
          </HelpSection>

          <HelpSection id="painel-whm" title="Painel WHM/Plesk">
            <p>
              Pra servidores cPanel ou Plesk você pode gravar um API token. Isso habilita:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Listar contas/domínios diretamente do WHM (aba <strong>Contas</strong>)</li>
              <li>Versões PHP instaladas + handler em uso (aba <strong>PHP</strong>)</li>
              <li>Certificados SSL com expiração (aba <strong>SSL</strong>)</li>
              <li>IPs adicionais</li>
              <li>Plesk SSO Login (gera link assinado de uso único)</li>
            </ul>
            <p>
              <strong>cPanel</strong>: WHM → Home → Development → Manage API Tokens. <strong>Plesk</strong>:
              passa <span className="font-mono">cli</span> ou usa key gerado pelo admin do Plesk.
            </p>
            <p>
              O sCenter <strong>valida o token na hora</strong> com um probe <span className="font-mono">version</span>
              antes de gravar. Se a credencial falhar, você vê a mensagem na mesma janela —
              nenhum dado quebrado entra no banco.
            </p>
          </HelpSection>

          <HelpSection id="monitoramento" title="Monitoramento">
            <p>
              Cada servidor tem aba <strong>Gráficos</strong> com séries históricas das métricas
              principais (CPU, RAM, load, disco, ping, conexões). Default janela 3h, ajustável.
              Lacunas no gráfico = agent estava offline ou WHM API timed out — não é interpolação
              mentirosa, mostra honestamente os gaps.
            </p>
            <p>
              A página <strong>Home</strong> consolida visão de todos os servidores: contagem
              total, alertas ativos por severidade, lista resumida com utilização agora, e o
              feed <strong>Atividade Recente</strong>.
            </p>
          </HelpSection>

          <HelpSection id="alertas" title="Alertas">
            <p>
              O sCenter roda um <strong>threshold engine</strong> em cima de cada snapshot que
              chega. Regras embutidas (com severidades):
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>load_high</strong> (warn/crit): load 5min &gt; 1× cores → warn; &gt; 2×
                → crit.
              </li>
              <li>
                <strong>ram_high</strong> (warn/crit): RAM% &gt; 85% / 95%.
              </li>
              <li>
                <strong>disk_high</strong> (warn) e <strong>disk_critical</strong> (crit):
                qualquer FS &gt; 80% / 90%.
              </li>
              <li>
                <strong>agent_offline</strong> (warn/crit): sem heartbeat &gt; 5 / 15 min.
              </li>
              <li>
                <strong>security_*</strong>: checks do audit (shadow perms, fail2ban, ssh,
                firewall, etc.).
              </li>
              <li>
                <strong>updates_pending</strong>: pacotes com CVE crítico pendente.
              </li>
              <li>
                <strong>cpanel_outdated</strong>: nova patch publicada no mesmo tier do cPanel.
              </li>
              <li>
                <strong>reboot_required</strong>: needrestart/dnf-needs-restarting aponta reboot.
              </li>
            </ul>
            <p>
              Alertas se resolvem sozinhos quando o problema some no próximo snapshot. Cada
              transição abre/fecha uma entrada no feed de Atividade.
            </p>
          </HelpSection>

          <HelpSection id="atividades" title="Atividades">
            <p>
              Feed cronológico append-only de eventos relevantes: novos logins do root, alertas
              abertos/resolvidos, agent online/offline, 1ª coleta, reboot necessário, nova versão
              do cPanel. Cada atividade tem página própria (URL permanente) com renderização
              específica por tipo:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>load_high</strong> → top processos por CPU + load avg do momento.
              </li>
              <li>
                <strong>ram_high</strong> → top processos por memória + uso atual.
              </li>
              <li>
                <strong>disk_*</strong> → tabela de filesystems.
              </li>
              <li>
                <strong>agent_offline</strong> → diagnóstico + comando pra debug local.
              </li>
              <li>
                <strong>security_*</strong> → embute o checklist do servidor.
              </li>
              <li>
                <strong>root_login</strong> → detalhes da sessão + IP + comando pra revogar.
              </li>
              <li>
                <strong>cpanel_update_available</strong> → versão atual → nova + botão "Aplicar
                upgrade pelo sCenter".
              </li>
            </ul>
            <p>
              <strong>Retenção</strong>: configurável (dias e/ou número máximo de linhas). Job de
              purge roda 1×/h.
            </p>
          </HelpSection>

          <HelpSection id="vulnerabilidades" title="Vulnerabilidades (CVE)">
            <p>
              Página <strong>Vulnerabilidades</strong> (na sidebar) mostra CVEs ativas
              nos pacotes instalados dos seus servidores, agrupadas por servidor e
              ordenadas por severidade. É o "moment of magic" do sCenter: você loga e
              vê <em>exatamente</em> o que precisa patchear pra evitar o próximo ataque.
            </p>
            <h3>Como o sCenter detecta cada vulnerabilidade</h3>
            <ol className="list-decimal list-inside pl-2 space-y-1">
              <li>
                Agent reporta a cada ~1h os <strong>pacotes pendentes de update</strong>{' '}
                (output do <span className="font-mono">apt list --upgradable</span> /{' '}
                <span className="font-mono">dnf check-update</span>).
              </li>
              <li>
                sCenter cruza esse pacote contra <strong>advisories oficiais da distro</strong>{' '}
                (Ubuntu USN, RedHat RHSA, Debian DSA) — cada advisory diz "fix de
                CVE-X é a versão Y do pacote Z".
              </li>
              <li>
                Se a versão instalada for <strong>menor</strong> que a versão fixada AND a
                fixada estiver disponível no repo (apt/dnf consegue aplicar) → finding aberto.
              </li>
              <li>
                Cruza com <strong>CISA KEV</strong>: se o CVE está sendo explorado no
                mundo real, finding ganha selo <span className="font-mono text-rose-300">🚨 KEV</span>{' '}
                e sobe pro topo da fila.
              </li>
              <li>
                Quando o pacote é atualizado e some da lista de pendências, o finding
                vira <span className="font-mono">resolved</span> automaticamente.
              </li>
            </ol>
            <h3>Cores e prioridade</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <span className="font-mono text-rose-300">🚨 KEV</span> — vermelho intenso.
                <strong> Patche hoje.</strong> Tem ataque ativo no mundo real (CISA confirma).
              </li>
              <li>
                <span className="font-mono text-rose-300">⨯ critical</span> — CVSS ≥ 9.0,
                RCE remoto ou bypass crítico. Janela curta antes de virar KEV.
              </li>
              <li>
                <span className="font-mono text-orange-300">▲ high</span> — CVSS 7.0–8.9. Patche
                na próxima janela de manutenção.
              </li>
              <li>
                <span className="font-mono text-amber-300">medium</span> — CVSS 4.0–6.9. Patche
                no próximo ciclo.
              </li>
            </ul>
            <h3>Como corrigir</h3>
            <p>
              Click no finding abre o drawer com comando exato pra colar no terminal — ex:{' '}
              <span className="font-mono">apt-get install --only-upgrade openssh-server</span>.
              Você pode rodar via aba <strong>Terminal</strong> do servidor (sCenter executa
              via agent), ou aplicar TODOS os updates de segurança de uma vez via
              <strong> Atualizações → aplicar security updates</strong>.
            </p>
            <p>
              Findings de kernel exigem <strong>reboot</strong> após o update. O sCenter
              detecta isso e mostra o aviso <span className="font-mono">reboot pendente</span>{' '}
              no detalhe do servidor.
            </p>
          </HelpSection>

          <HelpSection id="cve-glossario" title="O que é CVE">
            <p>
              <strong>CVE</strong> (Common Vulnerabilities and Exposures) é o identificador
              público padrão pra uma vulnerabilidade de segurança em software. Cada CVE tem
              ID no formato <span className="font-mono">CVE-YYYY-NNNN</span> e é mantido pela{' '}
              <a
                href="https://www.cve.org/"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                MITRE
              </a>{' '}
              + enriquecido pelo{' '}
              <a
                href="https://nvd.nist.gov/"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                NVD
              </a>{' '}
              (NIST).
            </p>
            <h3>O que vem num CVE</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>Descrição técnica</strong> da falha (ex: "buffer overflow no parser X
                permite RCE remoto autenticado").
              </li>
              <li>
                <strong>CVSS v3.1</strong>: score 0.0–10.0 que mede gravidade (vetor de ataque,
                complexidade, privilégios, impacto). O sCenter usa esse score pra derivar
                severity: <span className="font-mono">critical</span> (≥9), <span className="font-mono">high</span> (≥7),
                <span className="font-mono"> medium</span> (≥4), <span className="font-mono">low</span> (&gt;0).
              </li>
              <li>
                <strong>CPE</strong>: lista de pacotes/versões afetadas (formato{' '}
                <span className="font-mono">cpe:2.3:a:vendor:product:version:...</span>).
              </li>
              <li>
                <strong>References</strong>: links pra advisories, exploits públicos, patches.
              </li>
            </ul>
            <h3>Por que CVE sozinho não basta</h3>
            <p>
              O CVE descreve a falha em abstrato. Ele NÃO diz "no Ubuntu 22.04 esse bug foi
              fixado no pacote <span className="font-mono">openssh-server 8.9p1-3ubuntu0.10</span>".
              Por isso o sCenter cruza CVE com <strong>advisories de distro</strong> (USN/RHSA/DSA)
              — eles trazem o "fix verde claro" pra cada release da distro.
            </p>
          </HelpSection>

          <HelpSection id="kev-glossario" title="O que é CISA KEV">
            <p>
              <strong>KEV</strong> = Known Exploited Vulnerabilities. É um catálogo mantido
              pela{' '}
              <a
                href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-zinc-300"
              >
                CISA
              </a>{' '}
              (US Cybersecurity Agency) listando CVEs que estão sendo{' '}
              <strong>exploradas ATIVAMENTE</strong> em ataques no mundo real — não em PoC,
              não em teoria, mas em incidentes confirmados.
            </p>
            <h3>Por que isso importa muito</h3>
            <p>
              Um CVE crítico com CVSS 9.8 pode passar meses ou anos sem nunca ser explorado.
              Um CVE médio com CVSS 6.0 pode ser o vetor usado em um surto de ransomware na
              semana seguinte ao disclosure. O catálogo KEV cruza essas duas realidades —
              é a lista do que está <strong>matando empresas agora</strong>.
            </p>
            <h3>Como o sCenter trata</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                Sincroniza o catálogo KEV inteiro a cada hora (~1.500 entradas, todas as
                CVEs ativamente exploradas desde 2021).
              </li>
              <li>
                Quando um finding bate em CVE do KEV, ganha <strong>override de severity</strong>
                — sempre vira <span className="font-mono text-rose-300">critical</span> no display,
                mesmo se o CVSS for menor.
              </li>
              <li>
                O selo <span className="font-mono text-rose-300">🚨 KEV</span> aparece em todos
                os lugares: KPI da home, lista de findings, drawer de detalhe.
              </li>
            </ul>
            <p>
              <strong>Regra prática:</strong> KEV pendente = patche hoje. Não amanhã.
            </p>
          </HelpSection>

          <HelpSection id="advisory-glossario" title="O que é Advisory (USN/RHSA/DSA)">
            <p>
              Distro security advisory é o documento oficial da distribuição (Ubuntu, RedHat,
              Debian, etc.) dizendo <em>"esses CVEs foram patcheados, aqui está o fix"</em>.
              É a fonte que cruza "vulnerabilidade abstrata" com "pacote concreto do seu
              sistema".
            </p>
            <h3>Os três que o sCenter ingere hoje</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>USN</strong> — Ubuntu Security Notice. Formato{' '}
                <span className="font-mono">USN-XXXX-Y</span>. Cobre Ubuntu (jammy 22.04,
                noble 24.04, etc.). Fonte:{' '}
                <a
                  href="https://ubuntu.com/security/notices"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  ubuntu.com/security/notices
                </a>
                .
              </li>
              <li>
                <strong>RHSA</strong> — RedHat Security Advisory. Formato{' '}
                <span className="font-mono">RHSA-YYYY:NNNN</span>. Cobre RHEL, Rocky Linux,
                AlmaLinux, CentOS Stream, Oracle Linux (todos compartilham o mesmo errata
                stream). Fonte:{' '}
                <a
                  href="https://access.redhat.com/security/security-updates"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  access.redhat.com/security
                </a>
                .
              </li>
              <li>
                <strong>DSA</strong> — Debian Security Advisory. Formato{' '}
                <span className="font-mono">DSA-XXXX-Y</span>. Cobre Debian estável
                (bookworm, bullseye). Fonte:{' '}
                <a
                  href="https://www.debian.org/security/"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  debian.org/security
                </a>
                .
              </li>
            </ul>
            <h3>O que cada advisory carrega</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>CVEs cobertos</strong> — uma advisory geralmente patcheia vários
                CVEs do mesmo pacote de uma vez.
              </li>
              <li>
                <strong>Versão fixada por release</strong> — ex: "bookworm: openssh 8.4p1-5+deb12u3,
                bullseye: 8.4p1-5+deb11u3". Cada release tem sua versão própria com o backport.
              </li>
              <li>
                <strong>Severity do vendor</strong> — RedHat classifica como{' '}
                <span className="font-mono">Critical/Important/Moderate/Low</span>. Ubuntu não
                tem severity própria (deriva do CVE). Debian também não.
              </li>
            </ul>
            <h3>Por que mais de uma fonte é necessário</h3>
            <p>
              O matcher do sCenter NÃO usaria advisories se confiasse só no NVD: o NVD diz
              "OpenSSH 8.9 tem CVE-X", mas não sabe que o Ubuntu 22.04 já backportou o fix
              no pacote <span className="font-mono">8.9p1-3ubuntu0.10</span>. Sem advisory,
              alertaríamos esse server como vulnerável quando ele já está patcheado —
              falso-positivo em escala. Com advisory, sabemos exatamente a versão segura
              pra cada release.
            </p>
          </HelpSection>

          <HelpSection id="cve-feeds-admin" title="CVE Feeds (admin)">
            <p>
              Página <strong>Administração → CVE Feeds</strong> controla a sincronização das
              fontes de vulnerabilidade. Só admin global vê.
            </p>
            <h3>Fontes</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>NVD</strong> (NIST) — catálogo central de CVEs com CVSS e descrição.
                Rate limit: 5 req/30s sem API key, 50 req/30s com key. Pegue a chave grátis
                em{' '}
                <a
                  href="https://nvd.nist.gov/developers/request-an-api-key"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-zinc-300"
                >
                  nvd.nist.gov/developers
                </a>
                .
              </li>
              <li>
                <strong>CISA KEV</strong> — catálogo de exploração ativa. Sem auth.
                Sincronização inteira a cada hora (~2MB, &lt;10s).
              </li>
              <li>
                <strong>Ubuntu USN</strong> — sem auth, paginado newest-first.
              </li>
              <li>
                <strong>RedHat Errata</strong> — sem auth, endpoint hydra com filtro por data.
              </li>
              <li>
                <strong>Debian DSA</strong> — parser do arquivo canonical no salsa GitLab.
              </li>
            </ul>
            <h3>Configuração</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <strong>API Key NVD</strong> — opcional mas recomendada (backfill 365d sem
                key leva ~25min, com key ~5min). Salva criptografada no banco, nunca
                devolvida pela API.
              </li>
              <li>
                <strong>Sync automático</strong> — kill switch global. Útil em dev/staging.
              </li>
              <li>
                <strong>Intervalo</strong> — frequência do loop (default 60 min, recomendado).
              </li>
              <li>
                <strong>Backfill inicial</strong> — quantos dias puxar no primeiro run
                (default 365).
              </li>
              <li>
                <strong>Sincronizar agora</strong> — dispara um sync manual em background +
                roda matcher em todos os servidores depois.
              </li>
            </ul>
            <h3>Auditoria</h3>
            <p>
              Cada execução é logada em <span className="font-mono">CveIngestLog</span> com{' '}
              <em>items fetched / inserted / updated / lastModEndDate / error</em>. A tabela
              "Últimos syncs" mostra os 12 mais recentes — pra debug rápido quando um feed
              começa a falhar.
            </p>
          </HelpSection>

          <HelpSection id="hardening" title="Hardening (audit de configuração)">
            <p>
              <strong>Hardening</strong> é diferente de CVE: aqui o problema não é bug em
              pacote, é <strong>configuração insegura</strong> do servidor (ex: SSH com login
              por senha, /etc/shadow com permissão errada, fail2ban faltando, root via SSH
              permitido). Não tem feed externo — o sCenter define o checklist e o agent
              roda local.
            </p>
            <p>
              O agent roda esse audit a cada ~10 minutos e marca cada check como{' '}
              <span className="font-mono text-emerald-300">ok</span>,{' '}
              <span className="font-mono text-amber-300">aviso</span>,{' '}
              <span className="font-mono text-rose-300">vulnerável</span> ou{' '}
              <span className="font-mono text-zinc-400">n/d</span>. Visão consolidada na aba{' '}
              <strong>Hardening</strong> (sidebar global) e detalhe por servidor na sub-aba{' '}
              <strong>Segurança</strong>.
            </p>
            <h3>Fixes automáticos (safeAutomate)</h3>
            <p>
              Checks marcados como seguros pra automação ganham botão{' '}
              <strong>Aplicar fix</strong>. Tools disponíveis:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <span className="font-mono">sec_fix_shadow_perms</span> — chmod 640
                /etc/shadow.
              </li>
              <li>
                <span className="font-mono">sec_fix_sudoers_perms</span> — chmod 440
                /etc/sudoers (valida com visudo -c antes).
              </li>
              <li>
                <span className="font-mono">sec_install_fail2ban</span> — instala + enable + start
                via gerenciador da distro.
              </li>
              <li>
                <span className="font-mono">sec_install_unattended_upgrades</span> — apt-only
                (Debian/Ubuntu).
              </li>
            </ul>
            <h3>Checks NÃO automatizados (risco de lockout)</h3>
            <p>
              SSH root login, SSH password auth, SSH port, firewall enable, UID 0 extras — esses
              ficam só com botão <strong>Ver comando</strong> que mostra o snippet pra OS detectado
              (apt/dnf/zypper). Você roda manualmente em janela de manutenção.
            </p>
          </HelpSection>

          <HelpSection id="atualizacoes" title="Atualizações de pacote">
            <p>
              Aba <strong>Atualizações</strong> no server detail. Lista pacotes pendentes com filtro,
              destaque pra CVEs críticos, e botão <strong>Aplicar atualizações</strong> (com
              confirmação dupla — digite o nome do server pra confirmar).
            </p>
            <p>
              O comando real depende da distro: <span className="font-mono">apt-get -y upgrade</span>,
              <span className="font-mono"> dnf -y upgrade</span>,{' '}
              <span className="font-mono">zypper --non-interactive update</span>. Timeout duro
              30min. Stream live no terminal modal.
            </p>
          </HelpSection>

          <HelpSection id="cpanel-upgrade" title="Upgrade cPanel (upcp)">
            <p>
              Quando aparece o badge âmbar{' '}
              <span className="font-mono text-amber-300">→ 11.X.Y.Z</span> na coluna OS/Painel:
              o cPanel publicou uma patch nova no <strong>mesmo tier</strong> que você está. Pra
              aplicar:
            </p>
            <ol className="list-decimal list-inside pl-2 space-y-1.5">
              <li>
                Abre o server detail → botão laranja <strong>Atualizar cPanel</strong> no header.
              </li>
              <li>
                Modal de confirmação (15-60 min, reinicia serviços, recomendar janela de
                manutenção).
              </li>
              <li>
                <strong>Sim, aplicar agora</strong> → terminal abre mostrando{' '}
                <span className="font-mono">/scripts/upcp --force</span> ao vivo.
              </li>
              <li>
                Pode fechar a janela — <strong>roda em background</strong>. Volta no header e
                clica em <strong>Acompanhar upgrade · há Xmin</strong> pra reabrir.
              </li>
            </ol>
            <h3>Tier (MAJOR.MINOR) é crítico</h3>
            <p>
              cPanel versiona <span className="font-mono">11.MAJOR.MINOR.PATCH</span>. O par{' '}
              <span className="font-mono">MAJOR.MINOR</span> identifica o tier (LTS, STABLE,
              RELEASE, CURRENT). <span className="font-mono">upcp</span> só anda dentro do tier
              configurado em <span className="font-mono">cpupdate.conf</span>. Por isso o sCenter
              agrupa por tier — só sugere updates que o upcp consegue aplicar. Pra mudar de tier
              (ex.: 132.0 → 132.1), vá em <strong>WHM → Update Preferences</strong>.
            </p>
            <h3>Sobrevive a restart do agent</h3>
            <p>
              O upcp é tocado com <span className="font-mono">setsid nohup</span> — sessão própria,
              sobrevive se o agent morrer no meio. Tem PID file e log fixos (
              <span className="font-mono">/var/run/scenter-cpanel-upgrade.pid</span>,{' '}
              <span className="font-mono">/var/log/scenter-cpanel-upgrade.log</span>). Se você
              disparar de novo enquanto está rodando, ele entra em modo <strong>reattach</strong>:
              streama o log existente sem respawnar.
            </p>
            <h3>Travou?</h3>
            <p>
              Se o upcp pendurar (típico em{' '}
              <span className="font-mono">find_outdated_services --auto</span>), use a aba{' '}
              <strong>Terminal</strong> pra diagnosticar:
            </p>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`ps -eo pid,stat,etime,cmd | grep -E 'upcp|find_outdated' | grep -v grep
pkill -9 -f find_outdated_services
tail -50 /var/cpanel/logs/cpupdate.*.log`}
            </pre>
            <p>
              Depois clique em <strong>cancelar task</strong> no rodapé do terminal modal pra
              destravar o sCenter. Watchdog auto-expira tasks &quot;claimed&quot; &gt; 90 min.
            </p>
          </HelpSection>

          <HelpSection id="terminal" title="Terminal">
            <p>
              Aba <strong>Terminal</strong> no server detail (só aparece quando tem agent
              instalado). Permite rodar comandos bash custom via tool{' '}
              <span className="font-mono">run_shell</span>. Não é um shell interativo: cada
              execução é uma task isolada (sem stdin, sem PTY, sem ANSI colors).
            </p>
            <h3>Uso</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Textarea pro comando, atalho <kbd>Ctrl/⌘+Enter</kbd> pra executar.</li>
              <li>Timeout configurável 1-7200s (default 300).</li>
              <li>
                Output streamado ao vivo, auto-scroll inteligente (não atrapalha se você rolou pra
                cima ler).
              </li>
              <li>Histórico em memória da sessão (últimos 20) — click reabre o log.</li>
            </ul>
            <h3>Limitações conscientes</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                Sem stdin: <span className="font-mono">apt install</span> sem{' '}
                <span className="font-mono">-y</span> trava até timeout. Sempre use flags
                non-interactive.
              </li>
              <li>
                Sem PTY: <span className="font-mono">top</span>/<span className="font-mono">htop</span>{' '}
                não funcionam. Use <span className="font-mono">ps</span>,{' '}
                <span className="font-mono">vmstat</span>, etc.
              </li>
              <li>
                Sem state entre comandos:{' '}
                <span className="font-mono">cd /var && ls</span> precisa estar na mesma linha.
              </li>
            </ul>
          </HelpSection>

          <HelpSection id="agendado" title="Comandos agendados">
            <p>
              Na mesma aba Terminal, section <strong>Agendamentos</strong>. Cria comandos
              recorrentes gerenciados pelo sCenter (sem mexer no crontab do servidor). Útil pra
              healthchecks, limpeza periódica, rotation de logs, snapshots de status, etc.
            </p>
            <p>
              Cron 5-field UTC. Presets clicáveis (5min, 15min, hourly, daily 03:00/06:00 UTC,
              weekly). Cada agendamento mostra última execução, próximo disparo, uptime visual
              (verde/vermelho/cinza pausado), botões <strong>Executar / Pausar / Editar / Excluir</strong>.
            </p>
            <Callout tone="info">
              Cron é em UTC. Pra rodar diário às 06:00 BRT (UTC−3), use{' '}
              <span className="font-mono">0 9 * * *</span>.
            </Callout>
          </HelpSection>

          <HelpSection id="proxy" title="Proxy outbound">
            <p>
              Configure um proxy HTTP ou SOCKS5 (ex.: webshare.io) pra fazer probes saindo de um
              IP diferente do seu. Útil pra:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Confirmar se o servidor responde "de fora" (do ponto de vista público).</li>
              <li>Não queimar o IP da sua VPS em alvos com rate-limit.</li>
              <li>
                Testar firewall específico (se ping via proxy passa mas a coleta direta falha →
                IP allowlist no servidor).
              </li>
            </ul>
            <h3>HTTP vs SOCKS5</h3>
            <p>
              HTTP (CONNECT): simples, funciona pra qualquer HTTPS. SOCKS5: roteia DNS pelo proxy
              também (mais anônimo) e suporta protocolos não-HTTP. Pra ping HTTPS, ambos servem —
              use o que o webshare entregou.
            </p>
            <h3>Botão Testar</h3>
            <p>
              Antes de salvar você pode testar com os valores do form. O probe usa{' '}
              <span className="font-mono">api.ipify.org</span> e devolve o <strong>IP visto</strong>{' '}
              — se for diferente do IP da sua VPS, o tráfego passou pelo proxy ✓.
            </p>
            <Callout tone="warn">
              Senha tratada como secret. Quando salva, a API só devolve <span className="font-mono">hasPassword: boolean</span>.
              Pra trocar, redigite. Pra limpar, botão dedicado.
            </Callout>
          </HelpSection>

          <HelpSection id="backups" title="Backups">
            <p>
              A tela de Backups consolida a matriz <strong>conta × dia</strong> dos jobs de backup
              do cPanel (e, futuramente, de outros painéis). Cada célula mostra o estado do backup
              daquela conta no dia correspondente: <strong>verde</strong> = backup íntegro,{' '}
              <strong>amarelo</strong> = backup com aviso (parcial / atraso), <strong>vermelho</strong>{' '}
              = falha, <strong>cinza</strong> = ainda não rodou ou conta nova.
            </p>
            <h3>De onde vêm os dados</h3>
            <p>
              O agent lê o estado do <span className="font-mono">/usr/local/cpanel/whostmgr/docroot/cgi/backup/</span>{' '}
              e o resultado dos jobs do WHM (Backup Configuration → Daily/Weekly/Monthly). Para
              painéis sem integração nativa, o estado fica como "aguardando integração" — você
              continua vendo o servidor e a lista de contas, mas a matriz só popula quando o painel
              suportado estiver presente.
            </p>
            <h3>Filtros</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Por servidor (multi-select)</li>
              <li>Por janela de tempo (7 / 14 / 30 dias)</li>
              <li>Só com problemas (esconde verdes)</li>
            </ul>
            <Callout tone="warn">
              Backup é o último plano B. Mesmo com tudo verde, faça <strong>restore-teste</strong>{' '}
              periodicamente em conta sandbox — backup que nunca foi restaurado não conta como
              backup.
            </Callout>
          </HelpSection>

          <HelpSection id="probes" title="Probes de conectividade">
            <p>
              Aba <strong>Conectividade</strong> no server detail. Cria probes HTTP agendados que
              saem do backend pelo proxy, gravando time-series de latência. Cada probe tem:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>Target URL (preset chips: 443 / WHM 2087 / Plesk 8443 / cPanel 2083).</li>
              <li>Cron (mesmo formato dos comandos agendados).</li>
              <li>Timeout 1-60s.</li>
              <li>Gráfico de latência com janela 1h / 3h / 12h / 24h / 7d.</li>
              <li>Uptime % calculado em cima da janela escolhida.</li>
              <li>Botão <strong>Pingar agora</strong> que fura a fila.</li>
            </ul>
            <p>
              <strong>Retenção</strong> 30 dias por probe. Erros viram pontos no banco (gap no
              gráfico + mensagem inline) — sem invisibilidade silenciosa.
            </p>
          </HelpSection>

          <HelpSection id="atalhos" title="Atalhos & URLs">
            <h3>Atalhos de teclado</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <kbd>Ctrl/⌘+K</kbd> — alterna entre Landing e Dashboard.
              </li>
              <li>
                <kbd>Ctrl/⌘+Enter</kbd> — executa comando no Terminal tab.
              </li>
              <li>
                <kbd>Esc</kbd> — fecha modais.
              </li>
            </ul>
            <h3>URLs permanentes</h3>
            <p>
              Toda navegação reflete na URL (History API), então você pode favoritar/compartilhar
              links diretos:
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1 font-mono text-[12.5px]">
              <li>/ — home</li>
              <li>/servers</li>
              <li>/servers/&lt;cuid&gt; — server detail</li>
              <li>/servers/&lt;cuid&gt;/terminal — abre direto na aba</li>
              <li>/activities/&lt;cuid&gt; — atividade específica</li>
              <li>/security · /monitoring · /alerts · /backups · /settings · /help</li>
            </ul>
          </HelpSection>

          <HelpSection id="troubleshooting" title="Troubleshooting">
            <h3>Agent offline mas o servidor está ligado</h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                SSH no servidor →{' '}
                <span className="font-mono">systemctl status scenter-agent</span>
              </li>
              <li>
                Veja o log:{' '}
                <span className="font-mono">journalctl -u scenter-agent -n 100</span>
              </li>
              <li>
                Conectividade outbound:{' '}
                <span className="font-mono">curl -v https://app.scenter.cloud/api/health</span>
              </li>
              <li>
                Token quebrou? Botão <strong>Reinstalar</strong> regenera o agent com novo token.
              </li>
            </ul>

            <h3>Task "claimed" pra sempre</h3>
            <p>
              Acontece quando o agent é reiniciado no meio (típico durante{' '}
              <span className="font-mono">upcp</span> ou{' '}
              <span className="font-mono">apt upgrade</span> com restart de serviços). Use o botão{' '}
              <strong>cancelar task</strong> no terminal modal ou aguarde o watchdog (auto-expira
              tasks &gt; 90 min).
            </p>

            <h3>Ping via proxy devolve HTTP 407</h3>
            <p>
              Auth do proxy falhou — credencial incorreta no webshare ou senha não enviada.
              Confira no painel do webshare e redigite no campo Password antes de Salvar.
            </p>

            <h3>Badge "atualizar para" do cPanel não some após upgrade</h3>
            <p>
              Confira se a versão alvo realmente corresponde ao seu tier (MAJOR.MINOR igual à
              instalada). Se não corresponder, o sCenter sugeriu errado — reporta o bug. Caso
              contrário, espere ~60s pro próximo snapshot do agent reportar a nova versão.
            </p>

            <h3>"Payload inválido" ao aplicar fix de segurança</h3>
            <p>
              Quase sempre desincronização frontend/backend após deploy. Force reload com{' '}
              <kbd>Ctrl+Shift+R</kbd>.
            </p>
          </HelpSection>
    </>
  );
}

/**
 * Keywords pra busca por seção. Edite aqui pra ajustar match — termos que
 * o usuário pode digitar mas não aparecem literalmente no título.
 */
const HELP_SECTION_KEYWORDS: Record<string, string> = {
  novidades: 'changelog versão release update mudanças histórico v0',
  comecando: 'começar começar fluxo onboarding install setup primeiro passo',
  servidores: 'lista hosts adicionar excluir editar label hostname',
  agent: 'install.sh systemd token bash snapshot heartbeat agente coleta',
  'painel-whm': 'whmapi cpanel plesk token api credencial directadmin',
  monitoramento: 'metricas gráfico cpu ram disco load chart history',
  alertas: 'threshold rule warning critical severidade engine notificação',
  atividades: 'feed eventos histórico root login activity timeline atividade recente',
  vulnerabilidades: 'cve vulnerabilidade nvd kev critical alta media pacote findings ransomware patch',
  'cve-glossario': 'cve glossário definição o que é common vulnerabilities exposures mitre nvd cvss',
  'kev-glossario': 'kev cisa known exploited vulnerability catálogo exploração ativa zero-day',
  'advisory-glossario': 'advisory usn rhsa dsa ubuntu redhat debian aviso seguranca patch fix',
  hardening: 'hardening audit fail2ban shadow sudoers chmod fix vulnerável checklist configuração',
  'cve-feeds-admin': 'admin nvd api key cisa kev backfill sync sources catálogo importar',
  atualizacoes: 'apt dnf zypper packages cve patch update pacotes upgrade',
  'cpanel-upgrade': 'upcp tier lts stable release current major minor patch travou cpanel',
  terminal: 'shell bash run_shell comando manual exec exec',
  agendado: 'cron scheduled jobs recurring tasks recorrente periodico tarefa',
  proxy: 'webshare socks5 http authentication tunel autenticação outbound',
  probes: 'ping http latencia uptime probe time-series gráfico latência conectividade',
  atalhos: 'shortcut keyboard hotkey url permanente link favorito permalink',
  troubleshooting: 'problema erro debug fix diagnóstico travou pendurado offline help',
};

/**
 * Changelog visual da página de Ajuda. Adicione entradas no TOPO conforme
 * shipping. Mantenha conciso — links pras seções relevantes acoplam doc.
 */
interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  tag?: 'feature' | 'fix' | 'chore';
  items: string[];
}

const CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.9.0',
    date: '2026-05-18',
    title: 'CVE pipeline + página de Vulnerabilidades',
    tag: 'feature',
    items: [
      'Nova página /vulnerabilities — CVEs em pacotes do sistema, agrupadas por servidor + ordenadas por severidade',
      'Selo 🚨 CISA KEV em vermelho intenso quando a vulnerabilidade está sendo explorada no mundo real',
      'Drawer de detalhe com link pro NVD, advisory oficial (USN/RHSA/DSA) e comando shell pronto pra colar',
      'Ingest automático de feeds: NVD + CISA KEV + Ubuntu USN + RedHat Errata + Debian DSA (loop horário)',
      'Matcher cruza pacotes pendentes do agent com advisories da distro (Ubuntu, RHEL, Debian) — fix verde claro',
      'Admin → CVE Feeds: API key do NVD, kill switch, sync manual, log de ingestões',
      'KPI "CVEs pendentes" na home substitui card "Certs em 30 dias" mockado',
      'Novas seções de Ajuda: glossário (CVE / KEV / Advisory) + Vulnerabilidades + CVE Feeds',
      'Sidebar separa "Vulnerabilidades" (CVE em pacotes) de "Hardening" (audit de configuração)',
    ],
  },
  {
    version: '0.8.0',
    date: '2026-05-14',
    title: 'Suporte & Ajuda + busca + changelog',
    tag: 'feature',
    items: [
      'Nova página /help com 17 seções cobrindo todas as features',
      'Busca client-side por palavra-chave (keywords curados por seção)',
      'Ícone (?) contextual nos cabeçalhos das principais features',
      'TOC lateral fixo + URL permanente com anchor (/help#cpanel-upgrade)',
    ],
  },
  {
    version: '0.7.9',
    date: '2026-05-14',
    title: 'Probes via proxy + upgrade cPanel robusto',
    tag: 'feature',
    items: [
      'Nova aba "Conectividade" — probes HTTP agendados via proxy com gráfico de latência (até 7d)',
      'Configuração de proxy outbound (webshare HTTP/SOCKS5)',
      'Botão "Ping via proxy" no header do servidor + endpoint /servers/:id/proxy-probe',
      'cpanel_upgrade roda detached (setsid+nohup) — sobrevive a restart do agent',
      'Reattach automático: clicar "Atualizar cPanel" durante upcp em curso reusa a sessão',
      'Watchdog auto-expira tasks "claimed" > 90 min (limpa zumbis)',
      'Botão "cancelar task" no terminal modal pra destravar manualmente',
    ],
  },
  {
    version: '0.7.8',
    date: '2026-05-14',
    title: 'Terminal + comandos agendados',
    tag: 'feature',
    items: [
      'Aba "Terminal" no server detail — run_shell custom via agent',
      'Histórico de comandos da sessão (últimos 20)',
      'Section "Agendamentos" pra cron gerenciado pelo sCenter (sem mexer no crontab do servidor)',
      'Presets de cron clicáveis (5min, 15min, hourly, daily, weekly)',
    ],
  },
  {
    version: '0.7.7',
    date: '2026-05-14',
    title: 'Atualizar cPanel pelo sCenter',
    tag: 'feature',
    items: [
      'Botão "Atualizar cPanel" no header quando há patch nova disponível',
      'Tool cpanel_upgrade (/scripts/upcp --force) com stream live de log',
      'Atividade dedicada cpanel_update_available no feed',
      'Edição de metadados do servidor (label, hostname, grupo, port, user)',
    ],
  },
  {
    version: '0.7.6',
    date: '2026-05-13',
    title: 'Fixes automáticos de segurança',
    tag: 'feature',
    items: [
      'sec_fix_shadow_perms, sec_fix_sudoers_perms, sec_install_fail2ban, sec_install_unattended_upgrades',
      'Comandos manuais customizados por OS (apt/dnf/zypper/alpine)',
      'Status "vulnerável" em vez de "falha" (semântica mais clara)',
    ],
  },
  {
    version: '0.7.0',
    date: '2026-05-12',
    title: 'Multi-tenant + Postgres + cuid',
    tag: 'chore',
    items: [
      'Migração SQLite → Postgres 17 com workspaceId em todos os modelos',
      'IDs públicos viraram cuid (URLs permanentes)',
      'Brand accent + favicon dinâmico configurável',
      'E-mail por SMTP, mail.baby ou Amazon SES',
    ],
  },
];

/**
 * Índice de Ajuda — grade de cards de categoria + busca global que
 * navega direto pra section certa quando match único.
 */
function HelpIndex() {
  const { t } = useTranslation('help');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  // Busca global: lista todas as sections que matcham, com chip de
  // categoria + link direto. Quando 1 só resultado, sugere ENTER pra ir.
  //
  // Recalcula labels com base no `t` ativo — depende da linguagem, então
  // entra como dep do useMemo.
  const allSections = useMemo(() => {
    const out: Array<{ id: string; label: string; categorySlug: string; categoryLabel: string }> =
      [];
    for (const cat of HELP_CATEGORIES) {
      for (const sid of cat.sections) {
        out.push({
          id: sid,
          label: t(`sections.${sid}`, { defaultValue: SECTION_LABELS[sid] ?? sid }),
          categorySlug: cat.slug,
          categoryLabel: t(`categories.${cat.slug}.label`, { defaultValue: cat.label }),
        });
      }
    }
    return out;
  }, [t]);

  const matches = useMemo(() => {
    if (!q) return [] as typeof allSections;
    return allSections.filter((s) => {
      const kw = (HELP_SECTION_KEYWORDS[s.id] ?? '').toLowerCase();
      return (
        s.id.includes(q) || s.label.toLowerCase().includes(q) || kw.includes(q)
      );
    });
  }, [q, allSections]);

  const navigate = (href: string) => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  return (
    <div className="p-5 max-w-5xl mx-auto w-full">
      <div className="mb-4">
        <h1 className="text-[26px] font-medium tracking-tight">{t('index.title')}</h1>
        <p className="text-[13px] text-zinc-500 mt-1">{t('index.subtitle')}</p>
      </div>

      <div className="mb-6 relative">
        <I.Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches.length > 0) {
              const m = matches[0]!;
              navigate(`/help/${m.categorySlug}#${m.id}`);
            }
          }}
          placeholder={t('index.search_placeholder')}
          spellCheck={false}
          className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 pl-9 pr-9 py-2 text-[13px] outline-none focus:ring-1 focus:ring-amber-500/40"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 grid place-items-center rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[.05]"
            aria-label={t('index.search_clear')}
          >
            <I.X size={12} />
          </button>
        )}
      </div>

      {q ? (
        <div className="space-y-1.5">
          <div className="text-[11.5px] text-zinc-500 font-mono mb-2">
            {t('index.search_results', { count: matches.length })}
            {matches.length > 0 && (
              <span className="ml-2 text-zinc-600">{t('index.search_enter_hint')}</span>
            )}
          </div>
          {matches.length === 0 ? (
            <Card className="p-4 text-[12.5px] text-zinc-500">
              {t('index.search_empty', { query })}
            </Card>
          ) : (
            matches.map((m) => (
              <button
                key={`${m.categorySlug}-${m.id}`}
                type="button"
                onClick={() => navigate(`/help/${m.categorySlug}#${m.id}`)}
                className="w-full text-left px-3 py-2 rounded-md border hairline hover:bg-white/[.025] flex items-center gap-3"
              >
                <span className="text-[10.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-400">
                  {m.categoryLabel}
                </span>
                <span className="text-[13px] text-zinc-100 truncate flex-1">{m.label}</span>
                <I.ChevronR size={11} className="text-zinc-500" />
              </button>
            ))
          )}
        </div>
      ) : (
        <>
        <HelpTicketsPanel />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {HELP_CATEGORIES.map((cat) => (
            <button
              key={cat.slug}
              type="button"
              onClick={() => navigate(`/help/${cat.slug}`)}
              className="text-left p-4 rounded-lg border hairline bg-white/[.02] hover:bg-white/[.04] transition-colors"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <h2 className="text-[15px] font-medium text-zinc-100">
                  {t(`categories.${cat.slug}.label`, { defaultValue: cat.label })}
                </h2>
                <I.ChevronR size={12} className="text-zinc-500" />
              </div>
              <p className="text-[12.5px] text-zinc-400 leading-relaxed mb-2.5">
                {t(`categories.${cat.slug}.description`, { defaultValue: cat.description })}
              </p>
              <div className="flex flex-wrap gap-1">
                {cat.sections.map((sid) => (
                  <span
                    key={sid}
                    className="text-[11px] px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-400 ring-1 ring-white/[.04]"
                  >
                    {t(`sections.${sid}`, { defaultValue: SECTION_LABELS[sid] ?? sid })}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
        </>
      )}
    </div>
  );
}

function HelpNotFound({ slug }: { slug: string }) {
  const { t } = useTranslation('help');
  return (
    <div className="p-5 max-w-3xl mx-auto w-full">
      <Card className="p-5 text-center">
        <div
          className="text-[14px] text-zinc-200"
          dangerouslySetInnerHTML={{ __html: t('category_not_found.message_html', { slug }) }}
        />
        <p className="text-[12.5px] text-zinc-500 mt-1">
          {t('category_not_found.valid_categories')}{' '}
          {HELP_CATEGORIES.map((c, i) => (
            <Fragment key={c.slug}>
              {i > 0 && ', '}
              <a
                href={`/help/${c.slug}`}
                onClick={(e) => {
                  e.preventDefault();
                  window.history.pushState({}, '', `/help/${c.slug}`);
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }}
                className="text-[color:var(--accent)] hover:underline"
              >
                {t(`categories.${c.slug}.label`, { defaultValue: c.label })}
              </a>
            </Fragment>
          ))}
          .
        </p>
      </Card>
    </div>
  );
}

function HelpSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const { query, activeCategory } = useContext(HelpFilterContext);
  // Filtro de categoria — só renderiza se a section pertence à categoria
  // ativa. Quando `activeCategory=null` (índice), retorna null também
  // (índice não usa HelpSection inline, usa HelpIndex).
  if (activeCategory) {
    const cat = categoryOfSection(id);
    if (cat !== activeCategory) return null;
  } else {
    return null;
  }
  if (query) {
    const kw = (HELP_SECTION_KEYWORDS[id] ?? '').toLowerCase();
    const haystack = `${id} ${title} ${kw}`.toLowerCase();
    if (!haystack.includes(query)) return null;
  }
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="text-[18px] font-medium tracking-tight mb-3 pb-2 border-b hairline flex items-center gap-2">
        <a href={`#${id}`} className="text-zinc-500 hover:text-zinc-300" aria-hidden>
          #
        </a>
        {title}
      </h2>
      <div className="space-y-3 text-[13.5px] text-zinc-300 leading-relaxed help-prose">
        {children}
      </div>
    </section>
  );
}

function Callout({
  children,
  tone = 'info',
}: {
  children: ReactNode;
  tone?: 'info' | 'warn';
}) {
  const cls =
    tone === 'warn'
      ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
      : 'border-zinc-500/30 bg-white/[.03] text-zinc-300';
  return (
    <div className={`rounded-md border p-3 text-[12.5px] ${cls}`}>{children}</div>
  );
}
