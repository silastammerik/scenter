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
// + HelpTopicNotFound + HelpAllSections + HelpIndex + HelpNotFound
// + HelpSection + Callout + HelpFilterContext + CHANGELOG.
//
// i18n: o chrome (categorias, títulos de seção, busca, keywords) fica no
// namespace `help`; o texto dos artigos e do changelog em `help-articles`.

import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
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
  const catLabel = t(`categories.${cat.slug}.label`);
  const catDesc = t(`categories.${cat.slug}.description`);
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
                {t(`sections.${sid}`, { defaultValue: sid })}
              </h2>
              <I.ChevronR
                size={12}
                className="text-zinc-500 group-hover:text-zinc-300 transition-colors"
              />
            </div>
            <p className="text-[12px] text-zinc-500 line-clamp-2">
              {t(`keywords.${sid}`, { defaultValue: '' }).split(' ').slice(0, 10).join(', ') || '—'}
            </p>
          </button>
        ))}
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
  const catLabel = t(`categories.${category.slug}.label`);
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
  const catLabel = t(`categories.${cat.slug}.label`);
  const topicLabel = t(`sections.${topic}`, { defaultValue: topic });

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
                {t(`sections.${prev}`, { defaultValue: prev })}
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
                {t(`sections.${next}`, { defaultValue: next })}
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

/** Link externo usado dentro dos artigos (o texto vem da tradução). */
const extLink = (href: string) => (
  <a href={href} target="_blank" rel="noreferrer" className="underline hover:text-zinc-300" />
);

/**
 * Tags aceitas dentro dos textos de `help-articles.json` (ex.:
 * `<strong>…</strong>`, `<mono>…</mono>`, `<nvd>…</nvd>`). As traduções só
 * carregam o nome da tag — classes e URLs ficam aqui.
 */
const ARTICLE_TAGS = {
  strong: <strong />,
  em: <em />,
  kbd: <kbd />,
  mono: <span className="font-mono" />,
  amber: <span className="font-mono text-amber-300" />,
  rose: <span className="font-mono text-rose-300" />,
  orange: <span className="font-mono text-orange-300" />,
  emerald: <span className="font-mono text-emerald-300" />,
  zinc: <span className="font-mono text-zinc-400" />,
  mitre: extLink('https://www.cve.org/'),
  nvd: extLink('https://nvd.nist.gov/'),
  nvdkey: extLink('https://nvd.nist.gov/developers/request-an-api-key'),
  cisa: extLink('https://www.cisa.gov/known-exploited-vulnerabilities-catalog'),
  usn: extLink('https://ubuntu.com/security/notices'),
  rhsa: extLink('https://access.redhat.com/security/security-updates'),
  dsa: extLink('https://www.debian.org/security/'),
};

/** Texto de artigo (namespace `help-articles`) com as tags de `ARTICLE_TAGS`. */
function A({ k }: { k: string }) {
  const { t } = useTranslation('help-articles');
  return <Trans t={t} ns="help-articles" i18nKey={k} components={ARTICLE_TAGS} shouldUnescape />;
}

/**
 * Conteúdo bruto de TODAS as seções da página de ajuda. Cada `<HelpSection>`
 * faz self-filter via contexto — só renderiza se `id === activeTopic`.
 * Mantém o JSX em um lugar só pra editar sem duplicar.
 */
function HelpScreenContent() {
  const { t } = useTranslation('help-articles');
  return (
    <>
          <HelpSection id="novidades">
            <p>
              <A k="novidades.intro" />
            </p>
            <div className="space-y-3">
              {CHANGELOG.map((entry) => {
                const base = `changelog.v${entry.version.replace(/\./g, '_')}`;
                return (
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
                  <div className="text-[13px] text-zinc-200 mb-1">{t(`${base}.title`)}</div>
                  <ul className="list-disc list-inside text-[12.5px] text-zinc-400 space-y-0.5">
                    {Array.from({ length: entry.items }, (_, i) => (
                      <li key={i}>{t(`${base}.item_${i + 1}`)}</li>
                    ))}
                  </ul>
                </div>
                );
              })}
            </div>
          </HelpSection>

          <HelpSection id="comecando">
            <p>
              <A k="comecando.intro" />
            </p>
            <ol className="list-decimal list-inside space-y-1.5 pl-2">
              <li>
                <A k="comecando.step_add" />
              </li>
              <li>
                <A k="comecando.step_install" />
              </li>
              <li>
                <A k="comecando.step_snapshot" />
              </li>
            </ol>
            <Callout>
              <A k="comecando.callout" />
            </Callout>
          </HelpSection>

          <HelpSection id="servidores">
            <p>
              <A k="servidores.intro" />
            </p>
            <h3>
              <A k="servidores.add.title" />
            </h3>
            <p>
              <A k="servidores.add.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="servidores.add.label" />
              </li>
              <li>
                <A k="servidores.add.hostname" />
              </li>
              <li>
                <A k="servidores.add.group" />
              </li>
              <li>
                <A k="servidores.add.whm" />
              </li>
            </ul>
            <h3>
              <A k="servidores.edit.title" />
            </h3>
            <p>
              <A k="servidores.edit.body" />
            </p>
          </HelpSection>

          <HelpSection id="agent">
            <p>
              <A k="agent.intro" />
            </p>
            <h3>
              <A k="agent.collect.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="agent.collect.cpu" />
              </li>
              <li>
                <A k="agent.collect.network" />
              </li>
              <li>
                <A k="agent.collect.processes" />
              </li>
              <li>
                <A k="agent.collect.services" />
              </li>
              <li>
                <A k="agent.collect.panel" />
              </li>
              <li>
                <A k="agent.collect.packages" />
              </li>
              <li>
                <A k="agent.collect.logins" />
              </li>
              <li>
                <A k="agent.collect.reboot" />
              </li>
            </ul>
            <h3>
              <A k="agent.auto_update.title" />
            </h3>
            <p>
              <A k="agent.auto_update.body" />
            </p>
            <h3>
              <A k="agent.reinstall.title" />
            </h3>
            <p>
              <A k="agent.reinstall.body" />
            </p>
            <h3>
              <A k="agent.windows.title" />
            </h3>
            <p>
              <A k="agent.windows.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="agent.windows.install" />
              </li>
              <li>
                <A k="agent.windows.collect" />
              </li>
              <li>
                <A k="agent.windows.limits" />
              </li>
              <li>
                <A k="agent.windows.uninstall" />
              </li>
            </ul>
          </HelpSection>

          <HelpSection id="painel-whm">
            <p>
              <A k="painel-whm.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="painel-whm.accounts" />
              </li>
              <li>
                <A k="painel-whm.php" />
              </li>
              <li>
                <A k="painel-whm.ssl" />
              </li>
              <li>
                <A k="painel-whm.ips" />
              </li>
              <li>
                <A k="painel-whm.sso" />
              </li>
            </ul>
            <p>
              <A k="painel-whm.where" />
            </p>
            <p>
              <A k="painel-whm.validation" />
            </p>
          </HelpSection>

          <HelpSection id="monitoramento">
            <p>
              <A k="monitoramento.charts" />
            </p>
            <p>
              <A k="monitoramento.home" />
            </p>
          </HelpSection>

          <HelpSection id="alertas">
            <p>
              <A k="alertas.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="alertas.load_high" />
              </li>
              <li>
                <A k="alertas.ram_high" />
              </li>
              <li>
                <A k="alertas.disk" />
              </li>
              <li>
                <A k="alertas.agent_offline" />
              </li>
              <li>
                <A k="alertas.security" />
              </li>
              <li>
                <A k="alertas.updates_pending" />
              </li>
              <li>
                <A k="alertas.cpanel_outdated" />
              </li>
              <li>
                <A k="alertas.reboot_required" />
              </li>
            </ul>
            <p>
              <A k="alertas.outro" />
            </p>
          </HelpSection>

          <HelpSection id="atividades">
            <p>
              <A k="atividades.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="atividades.load_high" />
              </li>
              <li>
                <A k="atividades.ram_high" />
              </li>
              <li>
                <A k="atividades.disk" />
              </li>
              <li>
                <A k="atividades.agent_offline" />
              </li>
              <li>
                <A k="atividades.security" />
              </li>
              <li>
                <A k="atividades.root_login" />
              </li>
              <li>
                <A k="atividades.cpanel_update" />
              </li>
            </ul>
            <p>
              <A k="atividades.retention" />
            </p>
          </HelpSection>

          <HelpSection id="vulnerabilidades">
            <p>
              <A k="vulnerabilidades.intro" />
            </p>
            <h3>
              <A k="vulnerabilidades.detect.title" />
            </h3>
            <ol className="list-decimal list-inside pl-2 space-y-1">
              <li>
                <A k="vulnerabilidades.detect.report" />
              </li>
              <li>
                <A k="vulnerabilidades.detect.advisories" />
              </li>
              <li>
                <A k="vulnerabilidades.detect.compare" />
              </li>
              <li>
                <A k="vulnerabilidades.detect.kev" />
              </li>
              <li>
                <A k="vulnerabilidades.detect.resolved" />
              </li>
            </ol>
            <h3>
              <A k="vulnerabilidades.priority.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="vulnerabilidades.priority.kev" />
              </li>
              <li>
                <A k="vulnerabilidades.priority.critical" />
              </li>
              <li>
                <A k="vulnerabilidades.priority.high" />
              </li>
              <li>
                <A k="vulnerabilidades.priority.medium" />
              </li>
            </ul>
            <h3>
              <A k="vulnerabilidades.fix.title" />
            </h3>
            <p>
              <A k="vulnerabilidades.fix.body" />
            </p>
            <p>
              <A k="vulnerabilidades.fix.kernel" />
            </p>
          </HelpSection>

          <HelpSection id="cve-glossario">
            <p>
              <A k="cve-glossario.intro" />
            </p>
            <h3>
              <A k="cve-glossario.contents.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="cve-glossario.contents.description" />
              </li>
              <li>
                <A k="cve-glossario.contents.cvss" />
              </li>
              <li>
                <A k="cve-glossario.contents.cpe" />
              </li>
              <li>
                <A k="cve-glossario.contents.references" />
              </li>
            </ul>
            <h3>
              <A k="cve-glossario.not_enough.title" />
            </h3>
            <p>
              <A k="cve-glossario.not_enough.body" />
            </p>
          </HelpSection>

          <HelpSection id="kev-glossario">
            <p>
              <A k="kev-glossario.intro" />
            </p>
            <h3>
              <A k="kev-glossario.why.title" />
            </h3>
            <p>
              <A k="kev-glossario.why.body" />
            </p>
            <h3>
              <A k="kev-glossario.handling.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="kev-glossario.handling.sync" />
              </li>
              <li>
                <A k="kev-glossario.handling.override" />
              </li>
              <li>
                <A k="kev-glossario.handling.badge" />
              </li>
            </ul>
            <p>
              <A k="kev-glossario.rule" />
            </p>
          </HelpSection>

          <HelpSection id="advisory-glossario">
            <p>
              <A k="advisory-glossario.intro" />
            </p>
            <h3>
              <A k="advisory-glossario.sources.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="advisory-glossario.sources.usn" />
              </li>
              <li>
                <A k="advisory-glossario.sources.rhsa" />
              </li>
              <li>
                <A k="advisory-glossario.sources.dsa" />
              </li>
            </ul>
            <h3>
              <A k="advisory-glossario.contents.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="advisory-glossario.contents.cves" />
              </li>
              <li>
                <A k="advisory-glossario.contents.fixed_version" />
              </li>
              <li>
                <A k="advisory-glossario.contents.vendor_severity" />
              </li>
            </ul>
            <h3>
              <A k="advisory-glossario.why.title" />
            </h3>
            <p>
              <A k="advisory-glossario.why.body" />
            </p>
          </HelpSection>

          <HelpSection id="cve-feeds-admin">
            <p>
              <A k="cve-feeds-admin.intro" />
            </p>
            <h3>
              <A k="cve-feeds-admin.sources.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="cve-feeds-admin.sources.nvd" />
              </li>
              <li>
                <A k="cve-feeds-admin.sources.kev" />
              </li>
              <li>
                <A k="cve-feeds-admin.sources.usn" />
              </li>
              <li>
                <A k="cve-feeds-admin.sources.redhat" />
              </li>
              <li>
                <A k="cve-feeds-admin.sources.dsa" />
              </li>
            </ul>
            <h3>
              <A k="cve-feeds-admin.config.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="cve-feeds-admin.config.api_key" />
              </li>
              <li>
                <A k="cve-feeds-admin.config.auto_sync" />
              </li>
              <li>
                <A k="cve-feeds-admin.config.interval" />
              </li>
              <li>
                <A k="cve-feeds-admin.config.backfill" />
              </li>
              <li>
                <A k="cve-feeds-admin.config.sync_now" />
              </li>
            </ul>
            <h3>
              <A k="cve-feeds-admin.audit.title" />
            </h3>
            <p>
              <A k="cve-feeds-admin.audit.body" />
            </p>
          </HelpSection>

          <HelpSection id="hardening">
            <p>
              <A k="hardening.intro" />
            </p>
            <p>
              <A k="hardening.statuses" />
            </p>
            <h3>
              <A k="hardening.auto_fixes.title" />
            </h3>
            <p>
              <A k="hardening.auto_fixes.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="hardening.auto_fixes.shadow" />
              </li>
              <li>
                <A k="hardening.auto_fixes.sudoers" />
              </li>
              <li>
                <A k="hardening.auto_fixes.fail2ban" />
              </li>
              <li>
                <A k="hardening.auto_fixes.unattended" />
              </li>
            </ul>
            <h3>
              <A k="hardening.manual.title" />
            </h3>
            <p>
              <A k="hardening.manual.body" />
            </p>
          </HelpSection>

          <HelpSection id="atualizacoes">
            <p>
              <A k="atualizacoes.intro" />
            </p>
            <p>
              <A k="atualizacoes.command" />
            </p>
          </HelpSection>

          <HelpSection id="cpanel-upgrade">
            <p>
              <A k="cpanel-upgrade.intro" />
            </p>
            <ol className="list-decimal list-inside pl-2 space-y-1.5">
              <li>
                <A k="cpanel-upgrade.step_open" />
              </li>
              <li>
                <A k="cpanel-upgrade.step_confirm" />
              </li>
              <li>
                <A k="cpanel-upgrade.step_apply" />
              </li>
              <li>
                <A k="cpanel-upgrade.step_background" />
              </li>
            </ol>
            <h3>
              <A k="cpanel-upgrade.tier.title" />
            </h3>
            <p>
              <A k="cpanel-upgrade.tier.body" />
            </p>
            <h3>
              <A k="cpanel-upgrade.survives.title" />
            </h3>
            <p>
              <A k="cpanel-upgrade.survives.body" />
            </p>
            <h3>
              <A k="cpanel-upgrade.stuck.title" />
            </h3>
            <p>
              <A k="cpanel-upgrade.stuck.diagnose" />
            </p>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`ps -eo pid,stat,etime,cmd | grep -E 'upcp|find_outdated' | grep -v grep
pkill -9 -f find_outdated_services
tail -50 /var/cpanel/logs/cpupdate.*.log`}
            </pre>
            <p>
              <A k="cpanel-upgrade.stuck.cancel" />
            </p>
          </HelpSection>

          <HelpSection id="terminal">
            <p>
              <A k="terminal.intro" />
            </p>
            <h3>
              <A k="terminal.usage.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="terminal.usage.textarea" />
              </li>
              <li>
                <A k="terminal.usage.timeout" />
              </li>
              <li>
                <A k="terminal.usage.output" />
              </li>
              <li>
                <A k="terminal.usage.history" />
              </li>
            </ul>
            <h3>
              <A k="terminal.limits.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="terminal.limits.stdin" />
              </li>
              <li>
                <A k="terminal.limits.pty" />
              </li>
              <li>
                <A k="terminal.limits.state" />
              </li>
            </ul>
          </HelpSection>

          <HelpSection id="agendado">
            <p>
              <A k="agendado.intro" />
            </p>
            <p>
              <A k="agendado.cron" />
            </p>
            <Callout tone="info">
              <A k="agendado.callout" />
            </Callout>
          </HelpSection>

          <HelpSection id="proxy">
            <p>
              <A k="proxy.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="proxy.use_outside" />
              </li>
              <li>
                <A k="proxy.use_rate_limit" />
              </li>
              <li>
                <A k="proxy.use_firewall" />
              </li>
            </ul>
            <h3>
              <A k="proxy.http_vs_socks.title" />
            </h3>
            <p>
              <A k="proxy.http_vs_socks.body" />
            </p>
            <h3>
              <A k="proxy.test.title" />
            </h3>
            <p>
              <A k="proxy.test.body" />
            </p>
            <Callout tone="warn">
              <A k="proxy.callout" />
            </Callout>
          </HelpSection>

          <HelpSection id="backups">
            <p>
              <A k="backups.intro" />
            </p>
            <h3>
              <A k="backups.source.title" />
            </h3>
            <p>
              <A k="backups.source.body" />
            </p>
            <h3>
              <A k="backups.filters.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="backups.filters.server" />
              </li>
              <li>
                <A k="backups.filters.window" />
              </li>
              <li>
                <A k="backups.filters.problems" />
              </li>
            </ul>
            <Callout tone="warn">
              <A k="backups.callout" />
            </Callout>
          </HelpSection>

          <HelpSection id="probes">
            <p>
              <A k="probes.intro" />
            </p>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="probes.target" />
              </li>
              <li>
                <A k="probes.cron" />
              </li>
              <li>
                <A k="probes.timeout" />
              </li>
              <li>
                <A k="probes.chart" />
              </li>
              <li>
                <A k="probes.uptime" />
              </li>
              <li>
                <A k="probes.ping_now" />
              </li>
            </ul>
            <p>
              <A k="probes.retention" />
            </p>
          </HelpSection>

          <HelpSection id="atalhos">
            <h3>
              <A k="atalhos.keyboard.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="atalhos.keyboard.toggle" />
              </li>
              <li>
                <A k="atalhos.keyboard.run" />
              </li>
              <li>
                <A k="atalhos.keyboard.esc" />
              </li>
            </ul>
            <h3>
              <A k="atalhos.urls.title" />
            </h3>
            <p>
              <A k="atalhos.urls.intro" />
            </p>
            {/* `t` puro (sem <Trans>): os textos têm `<cuid>` literal, que não é tag. */}
            <ul className="list-disc list-inside pl-2 space-y-1 font-mono text-[12.5px]">
              <li>{t('atalhos.urls.home')}</li>
              <li>{t('atalhos.urls.servers')}</li>
              <li>{t('atalhos.urls.server_detail')}</li>
              <li>{t('atalhos.urls.server_tab')}</li>
              <li>{t('atalhos.urls.activity')}</li>
              <li>{t('atalhos.urls.others')}</li>
            </ul>
          </HelpSection>

          <HelpSection id="troubleshooting">
            <h3>
              <A k="troubleshooting.agent_offline.title" />
            </h3>
            <ul className="list-disc list-inside pl-2 space-y-1">
              <li>
                <A k="troubleshooting.agent_offline.status" />
              </li>
              <li>
                <A k="troubleshooting.agent_offline.log" />
              </li>
              <li>
                <A k="troubleshooting.agent_offline.outbound" />
              </li>
              <li>
                <A k="troubleshooting.agent_offline.token" />
              </li>
            </ul>

            <h3>
              <A k="troubleshooting.claimed.title" />
            </h3>
            <p>
              <A k="troubleshooting.claimed.body" />
            </p>

            <h3>
              <A k="troubleshooting.proxy_407.title" />
            </h3>
            <p>
              <A k="troubleshooting.proxy_407.body" />
            </p>

            <h3>
              <A k="troubleshooting.cpanel_badge.title" />
            </h3>
            <p>
              <A k="troubleshooting.cpanel_badge.body" />
            </p>

            <h3>
              <A k="troubleshooting.invalid_payload.title" />
            </h3>
            <p>
              <A k="troubleshooting.invalid_payload.body" />
            </p>
          </HelpSection>
    </>
  );
}

/**
 * Changelog visual da página de Ajuda. Adicione entradas no TOPO conforme
 * shipping. Mantenha conciso — links pras seções relevantes acoplam doc.
 *
 * Os textos ficam em `locales/<idioma>/help-articles.json`, em
 * `changelog.v<versão com _>` (`title` + `item_1`…`item_N`); aqui só os
 * metadados. `items` é a quantidade de `item_N` da entrada.
 */
interface ChangelogEntry {
  version: string;
  date: string;
  tag?: 'feature' | 'fix' | 'chore';
  items: number;
}

const CHANGELOG: ChangelogEntry[] = [
  { version: '0.9.0', date: '2026-05-18', tag: 'feature', items: 9 },
  { version: '0.8.0', date: '2026-05-14', tag: 'feature', items: 4 },
  { version: '0.7.9', date: '2026-05-14', tag: 'feature', items: 7 },
  { version: '0.7.8', date: '2026-05-14', tag: 'feature', items: 4 },
  { version: '0.7.7', date: '2026-05-14', tag: 'feature', items: 4 },
  { version: '0.7.6', date: '2026-05-13', tag: 'feature', items: 3 },
  { version: '0.7.0', date: '2026-05-12', tag: 'chore', items: 4 },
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
    const out: Array<{
      id: string;
      label: string;
      keywords: string;
      categorySlug: string;
      categoryLabel: string;
    }> = [];
    for (const cat of HELP_CATEGORIES) {
      for (const sid of cat.sections) {
        out.push({
          id: sid,
          label: t(`sections.${sid}`, { defaultValue: sid }),
          keywords: t(`keywords.${sid}`, { defaultValue: '' }).toLowerCase(),
          categorySlug: cat.slug,
          categoryLabel: t(`categories.${cat.slug}.label`),
        });
      }
    }
    return out;
  }, [t]);

  const matches = useMemo(() => {
    if (!q) return [] as typeof allSections;
    return allSections.filter((s) => {
      return (
        s.id.includes(q) || s.label.toLowerCase().includes(q) || s.keywords.includes(q)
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
                  {t(`categories.${cat.slug}.label`)}
                </h2>
                <I.ChevronR size={12} className="text-zinc-500" />
              </div>
              <p className="text-[12.5px] text-zinc-400 leading-relaxed mb-2.5">
                {t(`categories.${cat.slug}.description`)}
              </p>
              <div className="flex flex-wrap gap-1">
                {cat.sections.map((sid) => (
                  <span
                    key={sid}
                    className="text-[11px] px-1.5 py-0.5 rounded bg-white/[.04] text-zinc-400 ring-1 ring-white/[.04]"
                  >
                    {t(`sections.${sid}`, { defaultValue: sid })}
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
                {t(`categories.${c.slug}.label`)}
              </a>
            </Fragment>
          ))}
          .
        </p>
      </Card>
    </div>
  );
}

function HelpSection({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useTranslation('help-articles');
  const { query, activeCategory } = useContext(HelpFilterContext);
  const title = t(`${id}.title`);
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
    const kw = t(`help:keywords.${id}`, { defaultValue: '' }).toLowerCase();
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
