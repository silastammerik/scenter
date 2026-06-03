// HeroPoc.tsx — playground isolado pra comparar layouts de hero da landing.
//
// Acesse via /hero-poc. NÃO toca em Landing.tsx — é só pra você decidir antes
// de aplicar. Tem 3 variantes:
//   A) Atual: text-first com mockup empilhado abaixo (referência)
//   B) Compact: mesma ordem, mas com padding reduzido pro mockup "peek"
//      acima da dobra
//   C) Two-column: texto à esquerda, mockup à direita (>= lg)
//
// O conteúdo de texto é mock dentro deste arquivo (não usa i18n) pra evitar
// poluir os JSONs durante a fase de decisão. Quando você escolher uma, eu
// porto pra Landing.tsx com as keys i18n reais.

import { useState } from 'react';
import { I } from '@/components/icons';
import { Badge, Btn } from '@/components/ui';
import { PanelBrandLogo } from '@/components/PanelBrandLogo';
import { HeroDashboard, HERO_INSTALL_CMD } from '@/pages/Landing';

type Variant = 'A' | 'B' | 'C';

const COPY = {
  badge: 'Para SysAdmins e times DevOps com fleet Linux',
  badgeNew: 'novo',
  headlineL1: 'Retome o controle',
  headlineL2Prefix: 'da sua',
  headlineL2Suffix: 'frota Linux.',
  subline:
    'Um painel pra toda a frota: CPU, disco e load em tempo real, CVEs cruzadas com NVD + CISA KEV, backups auditados e alertas que disparam antes do incidente. Chega de logar servidor a servidor pra saber o que está acontecendo.',
  installLabel: 'instale o agent no seu servidor',
  ctaCreate: 'Criar conta — é grátis',
  ctaSignin: 'Entrar',
  modulesLabel: 'módulos opcionais',
};

function HeadlineBlock({ size = 'xl' }: { size?: 'xl' | 'lg' }) {
  const cls =
    size === 'lg'
      ? 'display leading-[.95] text-[40px] md:text-[60px]'
      : 'display leading-[.95] text-[44px] md:text-[72px]';
  return (
    <h1 className={cls}>
      {COPY.headlineL1}
      <br />
      <span style={{ color: 'var(--accent)' }}>{COPY.headlineL2Prefix}</span>{' '}
      {COPY.headlineL2Suffix}
    </h1>
  );
}

function BadgeRow() {
  return (
    <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border hairline text-[12px] text-zinc-400 mb-8 bg-white/[.02]">
      <Badge tone="accent">{COPY.badgeNew}</Badge>
      <span>{COPY.badge}</span>
    </span>
  );
}

function InstallCmd({ compact = false }: { compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    void navigator.clipboard.writeText(HERO_INSTALL_CMD);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className={`${compact ? 'mt-5' : 'mt-7'} flex flex-col items-center gap-2`}>
      <span className="text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">
        {COPY.installLabel}
      </span>
      <div className="inline-flex items-center gap-3 px-3.5 py-2.5 rounded-md border hairline font-mono text-[12px] md:text-[13px] text-zinc-300 bg-white/[.03] max-w-full">
        <span className="text-[color:var(--accent)] shrink-0 select-none">$</span>
        <code className="truncate whitespace-nowrap overflow-x-auto">{HERO_INSTALL_CMD}</code>
        <button
          type="button"
          className="opacity-70 hover:opacity-100 ml-1 shrink-0 inline-flex items-center gap-1 text-[11.5px]"
          onClick={onCopy}
        >
          <I.Copy size={12} />
          <span>{copied ? 'Copiado ✓' : 'Copiar'}</span>
        </button>
      </div>
    </div>
  );
}

function CtaRow() {
  return (
    <div className="mt-7 flex flex-wrap justify-center items-center gap-3">
      <Btn variant="primary" size="lg">
        {COPY.ctaCreate} <I.ArrowR size={14} />
      </Btn>
      <Btn variant="outline" size="lg">
        {COPY.ctaSignin}
      </Btn>
    </div>
  );
}

function ModulesStrip({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`${compact ? 'mt-6' : 'mt-10'} flex flex-col items-center gap-3`}>
      <span className="text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">
        {COPY.modulesLabel}
      </span>
      <div className="flex items-center justify-center gap-3 flex-wrap">
        <PanelBrandLogo kind="cpanel" />
        <PanelBrandLogo kind="plesk" />
        <PanelBrandLogo kind="directadmin" />
      </div>
    </div>
  );
}

// ── Variant A: atual (text → curl → CTAs → módulos → mockup) ─────────
function VariantA() {
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-dots opacity-60 pointer-events-none" />
      <div className="relative max-w-6xl mx-auto px-6 pt-20 pb-12 text-center">
        <BadgeRow />
        <HeadlineBlock />
        <p className="mt-6 text-zinc-400 text-[17px] md:text-[18px] max-w-2xl mx-auto leading-relaxed">
          {COPY.subline}
        </p>
        <InstallCmd />
        <CtaRow />
        <ModulesStrip />
      </div>
      <div className="relative max-w-6xl mx-auto px-6 pb-24">
        <HeroDashboard />
      </div>
    </section>
  );
}

// ── Variant B: text + mockup peekando (padding apertado) ──────────────
function VariantB() {
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-dots opacity-60 pointer-events-none" />
      <div className="relative max-w-6xl mx-auto px-6 pt-16 pb-6 text-center">
        <BadgeRow />
        <HeadlineBlock size="lg" />
        <p className="mt-5 text-zinc-400 text-[16px] md:text-[17px] max-w-2xl mx-auto leading-relaxed">
          {COPY.subline}
        </p>
        <CtaRow />
      </div>
      {/* Mockup peekando — sobe pra cima do "fold" */}
      <div className="relative max-w-6xl mx-auto px-6 pb-12 -mt-2">
        <HeroDashboard />
      </div>
      {/* Curl + módulos vão DEPOIS do mockup nesta variante */}
      <div className="relative max-w-6xl mx-auto px-6 pb-16 text-center">
        <InstallCmd compact />
        <ModulesStrip compact />
      </div>
    </section>
  );
}

// ── Variant C: 2 colunas no desktop (texto E mockup na mesma dobra) ─
function VariantC() {
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-dots opacity-60 pointer-events-none" />
      <div className="relative max-w-7xl mx-auto px-6 pt-16 pb-20">
        <div className="grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 text-left">
            <BadgeRow />
            <h1 className="display leading-[.95] text-[40px] md:text-[56px]">
              {COPY.headlineL1}
              <br />
              <span style={{ color: 'var(--accent)' }}>{COPY.headlineL2Prefix}</span>{' '}
              {COPY.headlineL2Suffix}
            </h1>
            <p className="mt-5 text-zinc-400 text-[15.5px] md:text-[16.5px] leading-relaxed max-w-xl">
              {COPY.subline}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Btn variant="primary" size="lg">
                {COPY.ctaCreate} <I.ArrowR size={14} />
              </Btn>
              <Btn variant="outline" size="lg">
                {COPY.ctaSignin}
              </Btn>
            </div>
            <div className="mt-5">
              <InstallCmd />
            </div>
            <div className="mt-6 flex items-center gap-3 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-[.2em] text-zinc-500">
                {COPY.modulesLabel}
              </span>
              <PanelBrandLogo kind="cpanel" />
              <PanelBrandLogo kind="plesk" />
              <PanelBrandLogo kind="directadmin" />
            </div>
          </div>
          <div className="lg:col-span-7">
            <HeroDashboard />
          </div>
        </div>
      </div>
    </section>
  );
}

export function HeroPoc() {
  const [active, setActive] = useState<Variant>('A');
  const variants: Array<{ id: Variant; label: string; hint: string }> = [
    { id: 'A', label: 'A · atual', hint: 'text-first, mockup empilhado' },
    { id: 'B', label: 'B · compact', hint: 'mockup peekando na primeira dobra' },
    { id: 'C', label: 'C · 2 colunas', hint: 'texto + mockup lado a lado (≥ lg)' },
  ];
  return (
    <div className="min-h-screen bg-[color:var(--bg)] text-zinc-100">
      <header className="sticky top-0 z-50 backdrop-blur border-b hairline bg-[color:var(--bg)]/85">
        <div className="max-w-7xl mx-auto px-6 py-3 flex items-center gap-4 flex-wrap">
          <span className="text-[12px] font-mono uppercase tracking-[.2em] text-zinc-500">
            hero PoC ·
          </span>
          {variants.map((v) => {
            const isActive = active === v.id;
            return (
              <button
                key={v.id}
                onClick={() => setActive(v.id)}
                className={
                  'px-3 py-1.5 rounded-md text-[13px] border hairline transition-colors ' +
                  (isActive
                    ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)] border-[color:var(--accent)]/40'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[.04]')
                }
              >
                <span className="font-medium">{v.label}</span>
                <span className="ml-2 text-[11.5px] text-zinc-500 hidden sm:inline">
                  {v.hint}
                </span>
              </button>
            );
          })}
          <a
            href="/"
            className="ml-auto text-[12px] text-zinc-500 hover:text-zinc-200 font-mono"
          >
            ← landing real
          </a>
        </div>
      </header>
      {active === 'A' && <VariantA />}
      {active === 'B' && <VariantB />}
      {active === 'C' && <VariantC />}
      <div className="border-t hairline">
        <div className="max-w-3xl mx-auto px-6 py-12 text-center text-[13px] text-zinc-500 leading-relaxed">
          Comparando layouts sem mexer na landing real. Quando você escolher,
          eu aplico só a variante vencedora em <code className="text-zinc-300">Landing.tsx</code> e
          remove este arquivo. Os 3 idiomas ficam intactos.
        </div>
      </div>
    </div>
  );
}
