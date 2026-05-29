import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { I } from '@/components/icons';
import {
  Badge,
  Btn,
  HexMark,
  MiniArea,
  Sparkline,
  StatusDot,
  ThemeToggle,
  Wordmark,
  type Theme,
} from '@/components/ui';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { PanelBrandLogo } from '@/components/PanelBrandLogo';
import { useSeoHead, jsonLd } from '@/lib/seo';
import { api } from '@/lib/api';

/**
 * Converte `{"hero.headline_l1": "Foo", "seo.title": "Bar"}` em
 * `{hero: {headline_l1: "Foo"}, seo: {title: "Bar"}}` pra alimentar
 * `i18n.addResourceBundle` que espera estrutura aninhada.
 */
function unflattenKeys(flat: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(flat)) {
    const parts = path.split('.');
    let cur: Record<string, unknown> = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i]!;
      if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {};
      cur = cur[k] as Record<string, unknown>;
    }
    cur[parts[parts.length - 1]!] = value;
  }
  return out;
}

// ── Animated mini dashboard for hero ───────────────────────────────
export function HeroDashboard() {
  const { t } = useTranslation('landing');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((tk) => tk + 1), 1500);
    return () => clearInterval(id);
  }, []);

  const cpu = 18 + ((tick * 7) % 40);
  const ram = 42 + ((tick * 3) % 25);
  // okCount removido junto com o card "Saudáveis" — substituído pelo card CVEs.
  const totalBackup = 21 + (tick % 5 === 0 ? 1 : 0);

  const baseLine = useMemo(
    () => Array.from({ length: 36 }, (_, i) => 50 + Math.sin(i / 4) * 14 + (i % 5 === 0 ? 6 : 0)),
    [],
  );
  const liveLine = baseLine.map((v, i) => v + Math.sin((i + tick) / 3) * 8);

  const navItems = t('hero_demo.nav', { returnObjects: true }) as string[];
  const activityItems = t('hero_demo.activity_items', { returnObjects: true }) as Array<
    [string, 'ok' | 'warn' | 'crit' | 'info', string]
  >;

  const rows: Array<{ h: string; cpu: number; ram: number; st: 'ok' | 'warn' | 'crit'; bk: string }> = [
    { h: 'srv-prod-01.padaria…', cpu, ram, st: 'ok', bk: t('hero_demo.table_backup_minutes', { minutes: 38 }) },
    { h: 'srv-prod-02.farmac…', cpu: 31 + (tick % 9), ram: 58, st: 'ok', bk: t('hero_demo.table_backup_hours', { hours: 1 }) },
    { h: 'srv-mail-01.comerc…', cpu: 12, ram: 38, st: 'warn', bk: t('hero_demo.table_backup_hours', { hours: 2 }) },
    { h: 'srv-prod-14.oficin…', cpu: 86, ram: 91, st: 'crit', bk: t('hero_demo.table_backup_failed') },
    { h: 'srv-web-03.estudio…', cpu: 24, ram: 44, st: 'ok', bk: t('hero_demo.table_backup_hours', { hours: 1 }) },
  ];

  return (
    <div className="relative w-full" aria-hidden="true">
      <div
        className="absolute inset-x-0 -bottom-12 h-44 blur-[80px] opacity-50 pointer-events-none"
        style={{ background: 'radial-gradient(60% 100% at 50% 100%, var(--accent-soft), transparent)' }}
      />
      <div className="relative rounded-xl border hairline overflow-hidden surface-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]">
        <div className="flex items-center gap-2 px-3 h-9 border-b hairline bg-white/[.02]">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-zinc-700/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-zinc-700/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-zinc-700/80" />
          </div>
          <div className="flex-1 mx-3 text-center text-[11px] font-mono text-zinc-400">
            {t('hero_demo.tab_url')}
          </div>
          <Badge tone="ok">
            <StatusDot size={6} /> {t('hero_demo.status_all_ok')}
          </Badge>
        </div>

        <div className="grid grid-cols-12 gap-3 p-3 bg-zinc-950/40">
          <div className="col-span-2 space-y-1">
            {navItems.map((l, i) => (
              <div
                key={l}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-md text-[11px] ${
                  i === 0 ? 'text-[color:var(--accent)]' : 'text-zinc-400'
                }`}
                style={i === 0 ? { background: 'var(--accent-soft)' } : {}}
              >
                <span className="w-1 h-1 rounded-full bg-current opacity-60" />
                {l}
              </div>
            ))}
          </div>

          <div className="col-span-7 space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <KpiTile
                label={t('hero_demo.kpi_servers')}
                value="23"
                delta={t('hero_demo.kpi_delta_month')}
                line={liveLine.slice(0, 16)}
              />
              <KpiTile
                label={t('hero_demo.kpi_cves')}
                value={t('hero_demo.kpi_cves_value')}
                tone="crit"
                line={liveLine.slice(8, 24)}
              />
              <KpiTile
                label={t('hero_demo.kpi_backups')}
                value={`${totalBackup}/23`}
                tone={totalBackup === 23 ? 'ok' : 'warn'}
                line={liveLine.slice(16, 32)}
              />
            </div>

            <div className="rounded-md border hairline overflow-hidden">
              <div className="grid grid-cols-[1fr_60px_60px_70px_50px] text-[10px] uppercase tracking-wider text-zinc-500 px-2 py-1.5 border-b hairline bg-white/[.02]">
                <span>{t('hero_demo.table_server')}</span>
                <span>{t('hero_demo.table_cpu')}</span>
                <span>{t('hero_demo.table_ram')}</span>
                <span>{t('hero_demo.table_backup')}</span>
                <span>•</span>
              </div>
              {rows.map((r) => (
                <div
                  key={r.h}
                  className="grid grid-cols-[1fr_60px_60px_70px_50px] items-center px-2 py-1.5 text-[11px] font-mono border-t hairline first:border-t-0"
                >
                  <span className="truncate text-zinc-300">{r.h}</span>
                  <span className="tabnum text-zinc-400">{r.cpu}%</span>
                  <span className="tabnum text-zinc-400">{r.ram}%</span>
                  <span className={`tabnum ${r.bk === t('hero_demo.table_backup_failed') ? 'text-rose-400' : 'text-zinc-400'}`}>
                    {r.bk}
                  </span>
                  <span className="flex justify-end">
                    <StatusDot kind={r.st} size={6} />
                  </span>
                </div>
              ))}
            </div>

            <div className="rounded-md border hairline p-3">
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-[11px] uppercase tracking-wider text-zinc-500">
                  {t('hero_demo.backup_status_title')}
                </span>
                <span className="text-[11px] font-mono text-emerald-400">
                  {t('hero_demo.backup_success_rate')}
                </span>
              </div>
              <div className="text-[color:var(--accent)]">
                <MiniArea data={liveLine} w={500} h={50} />
              </div>
            </div>
          </div>

          <div className="col-span-3 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2 px-1">
              {t('hero_demo.activity')}
            </div>
            {activityItems.map((r, i) => (
              <div key={r[2]} className="flex gap-2 px-1 py-1 rounded">
                <StatusDot kind={r[1]} pulse={i < 2} size={6} />
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] text-zinc-300 truncate">{r[2]}</div>
                  <div className="text-[10px] font-mono text-zinc-500">{r[0]}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiTile({
  label,
  value,
  line,
  delta,
  tone,
}: {
  label: string;
  value: string;
  line: number[];
  delta?: string;
  tone?: 'ok' | 'warn' | 'crit';
}) {
  const lineCol =
    tone === 'ok'
      ? '#10b981'
      : tone === 'warn'
        ? '#f59e0b'
        : tone === 'crit'
          ? '#f43f5e'
          : 'var(--accent)';
  // tone='crit' colore o número em rose pra puxar o olho — diferencial
  // do produto (CVEs cruzadas com NVD+KEV) merece destaque visual.
  const valueColorCls = tone === 'crit' ? 'text-rose-300' : 'text-zinc-100';
  return (
    <div className="rounded-md border hairline p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="flex items-end justify-between gap-2 mt-0.5">
        <div className={`text-[18px] font-semibold tabnum ${valueColorCls}`}>{value}</div>
        {delta && <div className="text-[10px] font-mono text-zinc-500 mb-0.5">{delta}</div>}
      </div>
      <div className="mt-1 -mx-1 opacity-90" style={{ color: lineCol }}>
        <Sparkline data={line} w={140} h={20} stroke="currentColor" area />
      </div>
    </div>
  );
}

function TrustStrip() {
  // Lista de logos é dado de marca, não copy — mesma em todos os idiomas.
  // Mantemos só o que realmente é suportado / integrado hoje.
  const items = [
    'cPanel/WHM',
    'Plesk Obsidian',
    'DirectAdmin',
    'AlmaLinux',
    'Ubuntu',
    'Debian',
    'CloudLinux',
    'AWS',
    'Hetzner',
    'Magalu Cloud',
    'Backblaze B2',
    'Cloudflare R2',
    'AbacatePay',
    'Let’s Encrypt',
  ];
  const row = [...items, ...items];
  return (
    <div className="relative overflow-hidden border-y hairline py-4">
      <div className="absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[#09090b] to-transparent z-10 pointer-events-none light:from-[#fafafa]" />
      <div className="absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-[#09090b] to-transparent z-10 pointer-events-none light:from-[#fafafa]" />
      <div className="flex gap-10 marquee-track w-max">
        {row.map((it, i) => (
          <span
            key={`${it}-${i}`}
            className="text-[12px] font-mono uppercase tracking-wider text-zinc-500 whitespace-nowrap"
          >
            {it}
          </span>
        ))}
      </div>
    </div>
  );
}

function ProblemSection() {
  const { t } = useTranslation('landing');
  const tabs = t('problem.tabs', { returnObjects: true }) as Array<{
    id: string;
    label: string;
    body: string;
  }>;
  const bullets = t('problem.bullets', { returnObjects: true }) as Array<[string, string]>;
  const [tabId, setTabId] = useState<string>(tabs[0]?.id ?? 'paineis');
  const current = tabs.find((x) => x.id === tabId) ?? tabs[0];
  return (
    <section className="max-w-6xl mx-auto px-6 py-24">
      <div className="grid lg:grid-cols-2 gap-12 items-center">
        <div>
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-4">
            {t('problem.eyebrow')}
          </div>
          <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
            {t('problem.headline_l1_prefix')} <span className="display-em">{t('problem.headline_l1_em')}</span>
            <br />
            {t('problem.headline_l2_prefix')} <span className="display-em">{t('problem.headline_l2_em1')}</span>{' '}
            {t('problem.headline_l2_mid')} <span className="display-em">{t('problem.headline_l2_em2')}</span>{' '}
            {t('problem.headline_l2_suffix')}
          </h2>
          <p className="mt-6 text-zinc-400 text-[15px] leading-relaxed max-w-md">
            {t('problem.body_prefix')} <span className="text-zinc-200">{t('problem.body_suffix')}</span>
          </p>
          <div className="mt-8 grid grid-cols-2 gap-4 max-w-md">
            {bullets.map(([k, v]) => (
              <div key={k} className="border-l hairline pl-3">
                <div className="font-mono text-[13px] text-zinc-200">{k}</div>
                <div className="text-[12px] text-zinc-500">{v}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border hairline overflow-hidden surface-1">
          <div
            role="tablist"
            aria-label={t('problem.eyebrow')}
            className="flex items-center gap-1 px-3 h-9 border-b hairline bg-white/[.02]"
          >
            {tabs.map((x) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                id={`problem-tab-${x.id}`}
                aria-selected={tabId === x.id}
                aria-controls={`problem-panel-${x.id}`}
                tabIndex={tabId === x.id ? 0 : -1}
                onClick={() => setTabId(x.id)}
                className={`px-2.5 h-7 rounded text-[11.5px] font-mono transition-colors focus-visible:outline-2 focus-visible:outline-[color:var(--accent)] focus-visible:outline-offset-1 ${
                  tabId === x.id ? 'bg-white/[.06] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {x.label}
              </button>
            ))}
          </div>
          <pre
            id={`problem-panel-${current?.id ?? ''}`}
            role="tabpanel"
            aria-labelledby={`problem-tab-${current?.id ?? ''}`}
            className="px-5 py-6 font-mono text-[13px] leading-relaxed text-zinc-300 whitespace-pre-wrap min-h-[260px]"
          >
            {current?.body}
            <span aria-hidden="true" className="inline-block w-1.5 h-3.5 align-text-bottom ml-0.5 -mb-0.5 bg-[color:var(--accent)] animate-pulse" />
          </pre>
          <div className="px-5 py-3 border-t hairline text-[11px] font-mono text-zinc-500 flex justify-between">
            <span>{t('problem.terminal_path')}</span>
            <span className="text-rose-400">{t('problem.terminal_status')}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function HowSection() {
  const { t } = useTranslation('landing');
  const steps = t('how.steps', { returnObjects: true }) as Array<{
    title: string;
    body: string;
    cmd: string;
  }>;
  return (
    <section id="como-funciona" className="max-w-6xl mx-auto px-6 py-24">
      <div className="flex items-end justify-between mb-12">
        <div>
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            {t('how.eyebrow')}
          </div>
          <h2 className="display text-5xl lg:text-6xl">
            {t('how.headline_l1')}
            <br />
            {t('how.headline_l2')}
          </h2>
        </div>
        <div className="hidden lg:block text-[13px] text-zinc-500 max-w-xs leading-relaxed">
          {t('how.aside')}
        </div>
      </div>

      <div className="grid lg:grid-cols-4 gap-px bg-white/[.06] dark:bg-white/[.06] border hairline rounded-lg overflow-hidden">
        {steps.map((s, idx) => (
          <div key={s.title} className="surface-1 p-6 lg:p-7 flex flex-col gap-4 min-h-[340px]">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-[color:var(--accent)] tracking-widest">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <span className="w-7 h-7 grid place-items-center rounded-md border hairline">
                <I.ArrowR size={13} />
              </span>
            </div>
            <h3 className="display text-[26px] leading-[1.15]">{s.title}</h3>
            <p className="text-[13.5px] text-zinc-400 leading-relaxed flex-1">{s.body}</p>
            <div className="rounded border hairline px-2.5 py-2 font-mono text-[11px] text-zinc-300 bg-white/[.02] truncate">
              {s.cmd}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ── Security section (NEW) — 3 pillars + audit checklist mock ────────
function SecuritySection() {
  const { t } = useTranslation('landing');
  const pillars = t('security.pillars', { returnObjects: true }) as Array<{
    title: string;
    body: string;
    metric: string;
  }>;
  const checks = t('security.audit_checks', { returnObjects: true }) as Array<
    ['ok' | 'warn' | 'crit', string]
  >;
  return (
    <section id="security" className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-24">
        <div className="grid lg:grid-cols-12 gap-12 items-start">
          <div className="lg:col-span-5">
            <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
              {t('security.eyebrow')}
            </div>
            <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
              {t('security.headline_l1')}
              <br />
              <span className="display-em">{t('security.headline_l2')}</span>
            </h2>
            <p className="mt-6 text-zinc-400 text-[15px] leading-relaxed">
              {t('security.subline')}
            </p>

            <figure
              className="mt-8 rounded-lg border hairline overflow-hidden surface-1"
              aria-label={t('security.audit_label')}
            >
              <div className="flex items-center justify-between px-3 h-9 border-b hairline bg-white/[.02]">
                <span className="font-mono text-[11px] text-zinc-400">{t('security.audit_label')}</span>
                <span className="font-mono text-[11px] text-[color:var(--accent)]">{t('security.audit_score')}</span>
              </div>
              <ul className="divide-y divide-white/[.04]">
                {checks.map(([sev, label]) => {
                  // Texto invisível pra SR — sem ele, "ok"/"warn"/"crit"
                  // não é comunicado (StatusDot é puramente visual).
                  const srPrefix =
                    sev === 'crit' ? 'crítico:'
                      : sev === 'warn' ? 'aviso:'
                      : 'ok:';
                  return (
                    <li key={label} className="flex items-center gap-3 px-3 py-2 text-[12.5px] font-mono">
                      <StatusDot kind={sev} size={7} />
                      <span className="sr-only">{srPrefix} </span>
                      <span className={
                        sev === 'crit' ? 'text-rose-300'
                          : sev === 'warn' ? 'text-amber-300'
                          : 'text-zinc-300'
                      }>
                        {label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </figure>
          </div>

          <div className="lg:col-span-7 space-y-3">
            {pillars.map((p, i) => (
              <div key={p.title} className="rounded-lg border hairline p-5 surface-1">
                <div className="flex items-start gap-4">
                  <span className="font-mono text-[11px] text-[color:var(--accent)] tracking-widest mt-1">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div className="flex-1">
                    <h3 className="text-[17px] font-medium text-zinc-100 mb-1.5">{p.title}</h3>
                    <p className="text-[13.5px] text-zinc-400 leading-relaxed">{p.body}</p>
                    <div className="mt-3 inline-flex items-center gap-2 px-2 py-1 rounded border hairline font-mono text-[11px] text-zinc-300 bg-white/[.02]">
                      <span className="text-[color:var(--accent)]">›</span> {p.metric}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function FeaturesSection() {
  const { t } = useTranslation('landing');
  const items = t('features.items', { returnObjects: true }) as Array<{
    title: string;
    body: string;
  }>;
  // Ícones em ordem fixa pareada com `items` no JSON. Mudou ordem? Atualize aqui.
  // Grupos: DETECTAR (0-2) · PROTEGER (3-5) · RESPONDER (6-8)
  const icons = [
    <I.Activity size={18} />,  // Monitoramento de recursos
    <I.External size={18} />,  // Probes multi-protocol
    <I.Zap size={18} />,       // Eventos em tempo real (SSE)
    <I.Shield size={18} />,    // Monitor de CVEs
    <I.Lock size={18} />,      // Hardening aplicável
    <I.CloudUp size={18} />,   // Backups consolidados
    <I.Bell size={18} />,      // Alertas configuráveis
    <I.Sparkles size={18} />,  // Notificações no navegador
    <I.Terminal size={18} />,  // Comandos agendados
  ];
  return (
    <section id="features" className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-24">
        <div className="mb-14 max-w-2xl">
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            {t('features.eyebrow')}
          </div>
          <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
            {t('features.headline_prefix')} <span className="display-em">{t('features.headline_em')}</span>{' '}
            {t('features.headline_suffix')}
          </h2>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px bg-white/[.05] dark:bg-white/[.06] border hairline rounded-lg overflow-hidden">
          {items.map((f, i) => (
            <div key={f.title} className="surface-1 p-6 hover:bg-white/[.02] transition-colors group">
              <div
                className="w-9 h-9 rounded-md grid place-items-center mb-4"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {icons[i]}
              </div>
              <h3 className="text-[15px] font-medium text-zinc-100 mb-1.5">{f.title}</h3>
              <p className="text-[13.5px] text-zinc-400 leading-relaxed">{f.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Showcase section — 3 mini-mockups das features-chave em ação ──────
//
// Decisão de design: mockups em SVG/Tailwind (não screenshots reais)
// porque (1) ficam sempre atualizados quando a UI muda, (2) animam,
// (3) zero asset pra hospedar/cachear, (4) renderizam idênticos em
// dark/light, (5) não exige re-captura em 3 idiomas.
//
// Estilo: mesmo "card com browser bar" do HeroVisual — coerência visual.
// Layout: 3 blocos alternados (texto esquerda/direita) pra criar ritmo
// visual e quebrar a parede de texto entre Features e Pricing.
function ShowcaseSection() {
  const { t } = useTranslation('landing');
  const blocks = t('showcase.blocks', { returnObjects: true }) as Array<{
    eyebrow: string;
    title: string;
    body: string;
    mockup: 'monitoring' | 'alerts' | 'vulnerabilities';
  }>;
  return (
    <section className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-24 space-y-24">
        <div className="max-w-2xl">
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            {t('showcase.eyebrow')}
          </div>
          <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
            {t('showcase.headline_l1')}{' '}
            <span className="display-em">{t('showcase.headline_em')}</span>{' '}
            {t('showcase.headline_l2')}
          </h2>
        </div>
        {blocks.map((b, i) => (
          <div
            key={b.title}
            className={`grid lg:grid-cols-2 gap-10 lg:gap-16 items-center ${
              i % 2 === 1 ? 'lg:[&>:first-child]:order-2' : ''
            }`}
          >
            <div>
              <div className="text-[11px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
                {b.eyebrow}
              </div>
              <h3 className="text-[28px] lg:text-[32px] font-medium tracking-tight text-zinc-100 mb-3 leading-tight">
                {b.title}
              </h3>
              <p className="text-[14.5px] text-zinc-400 leading-relaxed max-w-md">{b.body}</p>
            </div>
            <div aria-hidden="true">
              {b.mockup === 'monitoring' && <MockupMonitoring />}
              {b.mockup === 'alerts' && <MockupAlerts />}
              {b.mockup === 'vulnerabilities' && <MockupVulns />}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Mockup: tela /monitoring → aba Recursos. Tabela de 4 servidores com
 * CPU/RAM/disco/network e sparklines. Anima 1 valor pra parecer "live".
 */
function MockupMonitoring() {
  const { t } = useTranslation('landing');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 2500);
    return () => clearInterval(id);
  }, []);
  const liveCpu = 28 + (tick % 12);
  const baseSpark = (offset: number) =>
    Array.from({ length: 16 }, (_, i) => 30 + Math.sin((i + offset + tick) / 2.2) * 14);
  const rows = [
    { h: 'srv-prod-01', cpu: liveCpu, ram: 64, disk: 71, ok: true, color: 'emerald' },
    { h: 'srv-prod-02', cpu: 42, ram: 58, disk: 53, ok: true, color: 'emerald' },
    { h: 'srv-prod-14', cpu: 88, ram: 91, disk: 92, ok: false, color: 'rose' },
    { h: 'srv-mail-01', cpu: 14, ram: 38, disk: 22, ok: true, color: 'emerald' },
  ];
  return (
    <MockupFrame label={t('showcase.frame_monitoring')}>
      <div className="grid grid-cols-[1fr_60px_60px_60px_70px] text-[10px] uppercase tracking-wider text-zinc-500 px-3 py-1.5 border-b hairline bg-white/[.02]">
        <span>Servidor</span>
        <span>CPU</span>
        <span>RAM</span>
        <span>Disco</span>
        <span>Tráfego</span>
      </div>
      {rows.map((r, i) => {
        const sparkColor = r.color === 'rose' ? '#f43f5e' : '#10b981';
        return (
          <div
            key={r.h}
            className="grid grid-cols-[1fr_60px_60px_60px_70px] items-center px-3 py-2 text-[11px] font-mono border-t hairline first:border-t-0"
          >
            <span className="flex items-center gap-2 truncate text-zinc-300">
              <StatusDot kind={r.ok ? 'ok' : 'crit'} size={6} />
              {r.h}
            </span>
            <UtilPill pct={r.cpu} />
            <UtilPill pct={r.ram} />
            <UtilPill pct={r.disk} />
            <span style={{ color: sparkColor }}>
              <Sparkline data={baseSpark(i * 3)} w={62} h={16} stroke="currentColor" area />
            </span>
          </div>
        );
      })}
    </MockupFrame>
  );
}

/**
 * Mockup: tela /alerts. Lista de 4 alertas com severity dots, badges,
 * "+24h" pra críticos antigos.
 */
function MockupAlerts() {
  const { t } = useTranslation('landing');
  const alerts = [
    { sev: 'crit' as const, title: 'Disco quase cheio', srv: 'srv-prod-14', age: '6d', stale: true },
    { sev: 'crit' as const, title: 'Agent offline', srv: 'srv-mail-02', age: '12m', stale: false },
    { sev: 'warn' as const, title: 'RAM em uso elevado', srv: 'srv-prod-09', age: '2h', stale: false },
    { sev: 'warn' as const, title: 'Atualizações de segurança pendentes', srv: 'srv-web-03', age: '1d', stale: true },
  ];
  return (
    <MockupFrame label={t('showcase.frame_alerts')}>
      <div className="divide-y divide-white/[.05]">
        {alerts.map((a) => (
          <div key={a.title} className="px-3 py-2.5 flex items-start gap-2.5">
            <StatusDot kind={a.sev === 'crit' ? 'crit' : 'warn'} size={7} pulse={a.stale && a.sev === 'crit'} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`text-[12.5px] font-medium ${a.sev === 'crit' ? 'text-rose-200' : 'text-amber-200'}`}
                >
                  {a.title}
                </span>
                {a.stale && (
                  <span className="text-[9.5px] font-mono uppercase tracking-wider text-rose-400">
                    +24h
                  </span>
                )}
              </div>
              <div className="text-[10.5px] font-mono text-zinc-500 mt-0.5">
                {a.srv} · {t('showcase.alerts_open_for', { age: a.age })}
              </div>
            </div>
            <span
              className={`text-[9.5px] font-mono uppercase tracking-wider shrink-0 ${
                a.sev === 'crit' ? 'text-rose-300' : 'text-amber-300'
              }`}
            >
              {a.sev === 'crit' ? t('showcase.alerts_status_crit') : t('showcase.alerts_status_warn')}
            </span>
          </div>
        ))}
      </div>
    </MockupFrame>
  );
}

/**
 * Mockup: tela /vulnerabilities. CVEs cruzadas com inventário, badge KEV,
 * versões instalada/fixa lado-a-lado.
 */
function MockupVulns() {
  const { t } = useTranslation('landing');
  const cves = [
    { id: 'CVE-2024-1086', sev: 'crit', kev: true, pkg: 'linux-kernel', from: '5.15.0', to: '5.15.0-91' },
    { id: 'CVE-2024-3094', sev: 'crit', kev: true, pkg: 'xz-utils', from: '5.6.0', to: '5.6.1' },
    { id: 'CVE-2024-9264', sev: 'high', kev: false, pkg: 'grafana', from: '11.0.0', to: '11.2.2' },
    { id: 'CVE-2024-21626', sev: 'high', kev: false, pkg: 'runc', from: '1.1.5', to: '1.1.12' },
  ];
  return (
    <MockupFrame label={t('showcase.frame_vulns')}>
      <div className="divide-y divide-white/[.05]">
        {cves.map((c) => (
          <div key={c.id} className="px-3 py-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11.5px] font-mono text-zinc-200">{c.id}</span>
              <span
                className={`text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                  c.sev === 'crit'
                    ? 'text-rose-300 border-rose-500/40 bg-rose-500/[.06]'
                    : 'text-amber-300 border-amber-500/40 bg-amber-500/[.06]'
                }`}
              >
                {c.sev === 'crit' ? t('showcase.vulns_sev_crit') : t('showcase.vulns_sev_high')}
              </span>
              {c.kev && (
                <span className="text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/40">
                  KEV
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-zinc-400 mt-1">
              <span className="text-zinc-300">{c.pkg}</span>{' '}
              <span className="text-rose-300">{c.from}</span>
              <span className="text-zinc-500"> → </span>
              <span className="text-emerald-300">{c.to}</span>
            </div>
          </div>
        ))}
      </div>
    </MockupFrame>
  );
}

/** Browser frame compartilhado dos mockups — barra com dots + label. */
function MockupFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="relative">
      <div
        className="absolute inset-x-0 -bottom-8 h-32 blur-[60px] opacity-40 pointer-events-none"
        style={{ background: 'radial-gradient(60% 100% at 50% 100%, var(--accent-soft), transparent)' }}
      />
      <div className="relative rounded-xl border hairline overflow-hidden surface-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.5)]">
        <div className="flex items-center gap-2 px-3 h-8 border-b hairline bg-white/[.02]">
          <div className="flex gap-1.5">
            <span className="w-2 h-2 rounded-full bg-zinc-700/80" />
            <span className="w-2 h-2 rounded-full bg-zinc-700/80" />
            <span className="w-2 h-2 rounded-full bg-zinc-700/80" />
          </div>
          <div className="flex-1 mx-3 text-center text-[10.5px] font-mono text-zinc-400 truncate">
            {label}
          </div>
        </div>
        <div className="bg-zinc-950/40">{children}</div>
      </div>
    </div>
  );
}

/** Pill de utilização — número monoespaçado + barrinha colorida. */
function UtilPill({ pct }: { pct: number }) {
  const color = pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500';
  const textColor = pct >= 90 ? 'text-rose-300' : pct >= 70 ? 'text-amber-300' : 'text-zinc-400';
  return (
    <div className="flex flex-col gap-0.5">
      <span className={`tabnum text-[10.5px] ${textColor}`}>{pct}%</span>
      <div className="h-0.5 rounded-full bg-white/[.06] overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// ── Pricing section (NEW) — three plan cards ─────────────────────────
interface PlanCopy {
  code: string;
  name: string;
  price_cents: number | null;
  price_label: string;
  highlight: string;
  badge?: string;
  features: string[];
  cta: string;
}

function PricingSection({ onSignup }: { onSignup: () => void }) {
  const { t } = useTranslation('landing');
  const plans = t('pricing.plans', { returnObjects: true }) as PlanCopy[];
  return (
    <section id="precos" className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-24">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            {t('pricing.eyebrow')}
          </div>
          <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
            {t('pricing.headline_l1')}
            <br />
            <span className="display-em">{t('pricing.headline_l2')}</span>
          </h2>
          <p className="mt-5 text-zinc-400 text-[15px] leading-relaxed">{t('pricing.subline')}</p>
          <div className="mt-4 text-[11.5px] font-mono text-zinc-500">{t('pricing.currency_label')}</div>
        </div>

        <div className="grid md:grid-cols-3 gap-3">
          {plans.map((p) => {
            const highlighted = p.code === 'pro';
            return (
              <div
                key={p.code}
                className={`rounded-xl border p-6 surface-1 flex flex-col ${
                  highlighted
                    ? 'border-[color:var(--accent)]/40 shadow-[0_0_0_1px_var(--accent-soft)] relative'
                    : 'hairline'
                }`}
              >
                {p.badge && (
                  <span
                    className="absolute -top-3 left-1/2 -translate-x-1/2 inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-mono uppercase tracking-wider"
                    style={{ background: 'var(--accent)', color: 'var(--accent-foreground)' }}
                  >
                    {p.badge}
                  </span>
                )}

                <h3 className="text-[22px] font-medium text-zinc-100">{p.name}</h3>
                <div className="text-[11px] text-zinc-500 font-mono uppercase tracking-wider mt-0.5">
                  {p.highlight}
                </div>

                <div className="mt-5 flex items-baseline gap-1.5">
                  {p.price_cents == null ? (
                    <span className="text-[28px] font-semibold tabnum text-zinc-100">{p.price_label}</span>
                  ) : p.price_cents === 0 ? (
                    <span className="text-[28px] font-semibold tabnum text-zinc-100">{p.price_label}</span>
                  ) : (
                    <>
                      <span className="text-[36px] font-semibold tabnum text-zinc-100">
                        R$ {(p.price_cents / 100).toFixed(2).replace('.', ',')}
                      </span>
                      <span className="text-[13px] text-zinc-500 font-mono">{p.price_label}</span>
                    </>
                  )}
                </div>

                <ul className="mt-5 space-y-1.5 text-[13px] flex-1">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-baseline gap-2 text-zinc-300">
                      <span className="text-emerald-400 shrink-0">✓</span>
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-6">
                  <Btn
                    variant={highlighted ? 'primary' : 'outline'}
                    size="md"
                    onClick={onSignup}
                    className="w-full justify-center"
                  >
                    {p.cta} <I.ArrowR size={13} />
                  </Btn>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ── Stack section (NEW) — small tech credentials grid ────────────────
function StackSection() {
  const { t } = useTranslation('landing');
  const items = t('stack.items', { returnObjects: true }) as Array<{ k: string; v: string }>;
  return (
    <section className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-24 grid lg:grid-cols-12 gap-12">
        <div className="lg:col-span-4">
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            {t('stack.eyebrow')}
          </div>
          <h2 className="display text-4xl lg:text-5xl leading-[1.05]">
            {t('stack.headline_l1')}
            <br />
            <span className="display-em">{t('stack.headline_l2')}</span>
          </h2>
          <p className="mt-5 text-zinc-400 text-[14px] leading-relaxed">{t('stack.subline')}</p>
        </div>

        <div className="lg:col-span-8 grid sm:grid-cols-2 gap-px bg-white/[.05] border hairline rounded-lg overflow-hidden">
          {items.map((it) => (
            <div key={it.k} className="surface-1 p-5">
              <div className="text-[11px] uppercase tracking-wider text-[color:var(--accent)] font-mono mb-1.5">
                {it.k}
              </div>
              <div className="text-[13px] text-zinc-300 leading-relaxed">{it.v}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CtaSection({ onEnter, onSignup }: { onEnter: () => void; onSignup: () => void }) {
  const { t } = useTranslation('landing');
  const installCmd = 'curl -fsSL https://api.scenter.cloud/agent/install.sh | sudo bash';
  return (
    <section className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-28 relative overflow-hidden">
        <div
          className="absolute -top-32 left-1/2 -translate-x-1/2 w-[800px] h-[400px] blur-[120px] opacity-30 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(closest-side, var(--accent), transparent)' }}
        />
        <div className="relative max-w-3xl mx-auto text-center">
          <div className="inline-flex mb-8">
            <HexMark size={56} />
          </div>
          <h2 className="display text-5xl lg:text-7xl leading-[.95]">
            {t('cta.headline_l1')}
            <br />
            <span style={{ color: 'var(--accent)' }}>{t('cta.headline_l2')}</span>
          </h2>
          <p className="mt-6 text-zinc-400 text-[16px] max-w-xl mx-auto">{t('cta.subline')}</p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Btn variant="primary" size="lg" onClick={onSignup}>
              {t('cta.create')} <I.ArrowR size={14} />
            </Btn>
            <Btn variant="outline" size="lg" onClick={onEnter}>
              <I.ArrowR size={14} /> {t('cta.signin')}
            </Btn>
          </div>
          <div className="mt-8 inline-flex items-center gap-3 px-3 py-2 rounded-md border hairline font-mono text-[11.5px] text-zinc-400 bg-white/[.02] max-w-full overflow-x-auto">
            <span className="text-[color:var(--accent)] shrink-0">$</span>
            <span className="truncate">{installCmd}</span>
            <button
              type="button"
              className="opacity-70 hover:opacity-100 ml-2 shrink-0"
              aria-label={t('cta.copy_aria') ?? 'Copy'}
              onClick={() => {
                void navigator.clipboard.writeText(installCmd);
              }}
            >
              <I.Copy size={12} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  const { t } = useTranslation('landing');
  const cols = t('footer.cols', { returnObjects: true }) as Array<{ h: string; items: string[] }>;
  return (
    <footer className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-12 grid grid-cols-2 md:grid-cols-5 gap-8">
        <div className="col-span-2">
          <Wordmark size="md" />
          <p className="mt-3 text-[13px] text-zinc-500 max-w-xs">{t('footer.tagline')}</p>
          <div className="mt-4 text-[11px] font-mono text-zinc-600">
            {t('footer.version_label', { version: __APP_VERSION__ })}
          </div>
        </div>
        {cols.map((c) => (
          <div key={c.h}>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-3">{c.h}</div>
            <ul className="space-y-2 text-[13px] text-zinc-300">
              {c.items.map((i) => (
                <li key={i}>
                  <a className="hover:text-[color:var(--accent)]" href="#">
                    {i}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t hairline">
        <div className="max-w-6xl mx-auto px-6 py-4 flex justify-between text-[11px] font-mono text-zinc-500">
          <span>{t('footer.legal_company')}</span>
          <span>{t('footer.legal_hosted')}</span>
        </div>
      </div>
    </footer>
  );
}

function LandingNav({ theme, setTheme, onEnter, onSignup }: { theme: Theme; setTheme: (t: Theme) => void; onEnter: () => void; onSignup: () => void }) {
  const { t } = useTranslation('landing');
  return (
    <header className="sticky top-0 z-30 backdrop-blur-md bg-[#09090b]/70 border-b hairline">
      <div className="max-w-6xl mx-auto px-6 h-11 flex items-center gap-5">
        <Wordmark size="sm" />
        <nav className="hidden md:flex items-center gap-4 text-[12.5px] text-zinc-400 ml-3">
          <a href="#features" className="hover:text-zinc-100">{t('nav.features')}</a>
          <a href="#como-funciona" className="hover:text-zinc-100">{t('nav.how')}</a>
          <a href="#security" className="hover:text-zinc-100">{t('nav.security')}</a>
          <a href="#precos" className="hover:text-zinc-100">{t('nav.pricing')}</a>
          <a href="#" className="hover:text-zinc-100">{t('nav.docs')}</a>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <LanguageSwitcher />
          <ThemeToggle theme={theme} setTheme={setTheme} />
          <Btn variant="ghost" size="sm" onClick={onEnter}>
            {t('nav.signin')}
          </Btn>
          <Btn variant="primary" size="sm" onClick={onSignup}>
            {t('nav.create_account')} <I.ArrowR size={12} />
          </Btn>
        </div>
      </div>
    </header>
  );
}

export const HERO_INSTALL_CMD = 'curl -fsSL https://api.scenter.cloud/agent/install.sh | sudo bash';

// ── HERO ATIVO: Variante B (compact, mockup peekando) ────────────────
//
// Texto enxuto no topo → CTAs → mockup com padding apertado (aparece já
// na 1ª dobra) → curl + módulos opcionais embaixo.
//
// Pra reverter pra Variante A (layout legado: tudo centralizado, mockup
// só após scroll), troque `<Hero ... />` por `<HeroLegacyA ... />` no
// componente <Landing> abaixo. A função HeroLegacyA está logo em seguida,
// exportada (não-renderizada) só pra ficar disponível como rollback rápido.
function Hero({ onEnter, onSignup }: { onEnter: () => void; onSignup: () => void }) {
  const { t } = useTranslation('landing');
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    void navigator.clipboard.writeText(HERO_INSTALL_CMD);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-dots opacity-60 pointer-events-none" />
      <div
        className="absolute -top-40 left-1/2 -translate-x-1/2 w-[1100px] h-[600px] blur-[140px] opacity-30 pointer-events-none"
        style={{ background: 'radial-gradient(closest-side, var(--accent), transparent 70%)' }}
      />

      {/* Topo: texto compacto + CTAs. Padding reduzido pro mockup peekar. */}
      <div className="relative max-w-6xl mx-auto px-6 pt-16 pb-6 text-center">
        <a
          href="#precos"
          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border hairline text-[12px] text-zinc-400 hover:text-zinc-200 mb-6 bg-white/[.02]"
        >
          <Badge tone="accent">{t('hero.badge_new')}</Badge>
          <span>{t('hero.badge_text')}</span>
          <I.ArrowR size={11} />
        </a>

        {/* Headline em 1 linha sempre — whitespace-nowrap impede quebra.
            Font-size escala com viewport via clamp: ~18px no iPhone até
            ~64px em desktop grande. Sem max-w pra deixar a largura ser
            ditada pelo próprio texto. */}
        <h1
          className="display leading-[.95] whitespace-nowrap mx-auto"
          style={{ fontSize: 'clamp(18px, 4.8vw, 64px)' }}
        >
          {t('hero.headline_l1')}{' '}
          <span style={{ color: 'var(--accent)' }}>{t('hero.headline_l2_prefix')}</span>{' '}
          {t('hero.headline_l2_suffix')}
        </h1>

        <p className="mt-5 text-zinc-400 text-[16px] md:text-[17px] max-w-2xl mx-auto leading-relaxed">
          {t('hero.subline')}
        </p>

        <div className="mt-6 flex flex-wrap justify-center items-center gap-3">
          <Btn variant="primary" size="lg" onClick={onSignup}>
            {t('hero.cta_create')} <I.ArrowR size={14} />
          </Btn>
          <Btn variant="outline" size="lg" onClick={onEnter}>
            {t('hero.cta_signin')}
          </Btn>
        </div>

        {/* Curl install — compacto, single-line, logo abaixo dos CTAs pra
            ficar visível na 1ª dobra sem competir com o headline. */}
        <div className="mt-5 flex justify-center">
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-md border hairline font-mono text-[12px] text-zinc-300 bg-white/[.03] max-w-full">
            <span className="text-[color:var(--accent)] shrink-0 select-none">$</span>
            <code className="truncate whitespace-nowrap overflow-x-auto">
              {HERO_INSTALL_CMD}
            </code>
            <button
              type="button"
              className="opacity-70 hover:opacity-100 ml-1 shrink-0 inline-flex items-center gap-1 text-[11px]"
              aria-label={t('hero.install_cmd_copy_aria') ?? 'Copy'}
              onClick={onCopy}
            >
              <I.Copy size={11} />
              <span>{copied ? t('hero.install_cmd_copied') : t('hero.install_cmd_copy')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* HeroDashboard "peekando" — sobe pra cima do "fold" sem virar topo. */}
      <div className="relative max-w-6xl mx-auto px-6 pb-12 -mt-2">
        <HeroDashboard />
      </div>

      {/* Módulos opcionais — embaixo do mockup, sinaliza cobertura sem
          desviar do headline na 1ª dobra. */}
      <div className="relative max-w-6xl mx-auto px-6 pb-20 text-center">
        <div className="flex flex-col items-center gap-3">
          <span className="text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">
            {t('hero.modules_label')}
          </span>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <PanelBrandLogo kind="cpanel" />
            <PanelBrandLogo kind="plesk" />
            <PanelBrandLogo kind="directadmin" />
          </div>
        </div>
      </div>
    </section>
  );
}

// ── HERO LEGADO: Variante A (rollback rápido) ────────────────────────
//
// Versão anterior ao slice de marketing #29 — tudo centralizado, mockup
// só aparece após scroll. Exportada (mas não importada por ninguém) só
// pra TS não reclamar de função não-usada e pra ficar disponível como
// rollback: basta trocar `<Hero ... />` por `<HeroLegacyA ... />` na
// função <Landing>.
//
// NÃO REMOVER sem alinhamento — é o "ctrl+z" do hero.
export function HeroLegacyA({ onEnter, onSignup }: { onEnter: () => void; onSignup: () => void }) {
  const { t } = useTranslation('landing');
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    void navigator.clipboard.writeText(HERO_INSTALL_CMD);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-dots opacity-60 pointer-events-none" />
      <div
        className="absolute -top-40 left-1/2 -translate-x-1/2 w-[1100px] h-[600px] blur-[140px] opacity-30 pointer-events-none"
        style={{ background: 'radial-gradient(closest-side, var(--accent), transparent 70%)' }}
      />

      <div className="relative max-w-6xl mx-auto px-6 pt-20 pb-12 text-center">
        <a
          href="#precos"
          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border hairline text-[12px] text-zinc-400 hover:text-zinc-200 mb-8 bg-white/[.02]"
        >
          <Badge tone="accent">{t('hero.badge_new')}</Badge>
          <span>{t('hero.badge_text')}</span>
          <I.ArrowR size={11} />
        </a>

        <h1 className="display leading-[.95] text-[44px] md:text-[72px]">
          {t('hero.headline_l1')}
          <br />
          <span style={{ color: 'var(--accent)' }}>{t('hero.headline_l2_prefix')}</span>{' '}
          {t('hero.headline_l2_suffix')}
        </h1>

        <p className="mt-6 text-zinc-400 text-[17px] md:text-[18px] max-w-2xl mx-auto leading-relaxed">
          {t('hero.subline')}
        </p>

        <div className="mt-7 flex flex-col items-center gap-2">
          <span className="text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">
            {t('hero.install_cmd_label')}
          </span>
          <div className="inline-flex items-center gap-3 px-3.5 py-2.5 rounded-md border hairline font-mono text-[12px] md:text-[13px] text-zinc-300 bg-white/[.03] max-w-full">
            <span className="text-[color:var(--accent)] shrink-0 select-none">$</span>
            <code className="truncate whitespace-nowrap overflow-x-auto">
              {HERO_INSTALL_CMD}
            </code>
            <button
              type="button"
              className="opacity-70 hover:opacity-100 ml-1 shrink-0 inline-flex items-center gap-1 text-[11.5px]"
              aria-label={t('hero.install_cmd_copy_aria') ?? 'Copy'}
              onClick={onCopy}
            >
              <I.Copy size={12} />
              <span>{copied ? t('hero.install_cmd_copied') : t('hero.install_cmd_copy')}</span>
            </button>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap justify-center items-center gap-3">
          <Btn variant="primary" size="lg" onClick={onSignup}>
            {t('hero.cta_create')} <I.ArrowR size={14} />
          </Btn>
          <Btn variant="outline" size="lg" onClick={onEnter}>
            {t('hero.cta_signin')}
          </Btn>
        </div>

        <div className="mt-10 flex flex-col items-center gap-3">
          <span className="text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">
            {t('hero.modules_label')}
          </span>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <PanelBrandLogo kind="cpanel" />
            <PanelBrandLogo kind="plesk" />
            <PanelBrandLogo kind="directadmin" />
          </div>
        </div>
      </div>

      <div className="relative max-w-6xl mx-auto px-6 pb-24">
        <HeroDashboard />
      </div>
    </section>
  );
}

export function Landing({
  theme,
  setTheme,
  onEnter,
  onSignup,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  onEnter: () => void;
  onSignup: () => void;
}) {
  const { t, i18n } = useTranslation('landing');
  const lang = (i18n.language || 'pt-BR') as 'pt-BR' | 'en' | 'es';

  // Carrega overrides editados pelo admin e mescla no bundle landing
  // via addResourceBundle (deep=true, overwrite=true). Falha silenciosa
  // mantém os defaults do JSON. Re-roda quando o idioma muda.
  useEffect(() => {
    let cancelled = false;
    void api
      .getLandingOverrides(lang)
      .then((r) => {
        if (cancelled || !r?.overrides) return;
        const obj = unflattenKeys(r.overrides);
        i18n.addResourceBundle(lang, 'landing', obj, true, true);
        // i18next não notifica useTranslation que o bundle mudou — forçamos
        // re-render via changeLanguage(mesmo). É no-op funcional mas dispara
        // o subscribe dos hooks.
        void i18n.changeLanguage(lang);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [lang, i18n]);
  // Canonical = origin sem trailing slash. Como sCenter não usa prefixo
  // de idioma na URL, a mesma URL serve os 3 locales (hreflang no head).
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://scenter.cloud';
  useSeoHead({
    title: t('seo.title'),
    description: t('seo.description'),
    titleAsIs: true,
    canonicalUrl: `${origin}/`,
    locale: lang === 'en' ? 'en' : lang === 'es' ? 'es' : 'pt-BR',
    jsonLd: [
      jsonLd.organization({
        url: 'https://scenter.cloud',
        logoUrl: 'https://scenter.cloud/favicon.svg',
      }),
      jsonLd.website({
        url: 'https://scenter.cloud',
        inLanguage: lang,
      }),
      jsonLd.softwareApplication({
        name: 'sCenter',
        description: t('seo.description'),
        url: 'https://scenter.cloud',
        operatingSystem: 'Linux (cPanel, Plesk, DirectAdmin)',
        applicationCategory: 'BusinessApplication',
        price: '99.90',
        priceCurrency: 'BRL',
      }),
    ],
  });

  return (
    <div className="min-h-screen landing-display">
      {/* Skip-to-content — visível só no foco (tab). Crítico pra navegação
          por teclado/screen reader: pula o nav e vai direto ao h1. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:px-3 focus:py-2 focus:rounded-md focus:bg-[color:var(--accent)] focus:text-[color:var(--accent-foreground)] focus:font-medium focus:text-[13px]"
      >
        {t('nav.skip_to_content', 'Pular para o conteúdo')}
      </a>
      <LandingNav theme={theme} setTheme={setTheme} onEnter={onEnter} onSignup={onSignup} />
      <main id="main">
      <Hero onEnter={onEnter} onSignup={onSignup} />
      <TrustStrip />
      <ProblemSection />
      <HowSection />
      <SecuritySection />
      <FeaturesSection />
      <ShowcaseSection />
      <PricingSection onSignup={onSignup} />
      <StackSection />
      <CtaSection onEnter={onEnter} onSignup={onSignup} />
      </main>
      <Footer />
    </div>
  );
}
