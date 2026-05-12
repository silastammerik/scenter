import { useEffect, useMemo, useState } from 'react';
import { I } from '@/components/icons';
import {
  Badge,
  Btn,
  HexMark,
  Kbd,
  MiniArea,
  Sparkline,
  StatusDot,
  ThemeToggle,
  Wordmark,
  type Theme,
} from '@/components/ui';

// ── Animated mini dashboard for hero ───────────────────────────────
function HeroDashboard() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1500);
    return () => clearInterval(id);
  }, []);

  const cpu = 18 + ((tick * 7) % 40);
  const ram = 42 + ((tick * 3) % 25);
  const okCount = 19 + (tick % 3 === 0 ? 1 : 0);
  const totalBackup = 21 + (tick % 5 === 0 ? 1 : 0);

  const baseLine = useMemo(
    () => Array.from({ length: 36 }, (_, i) => 50 + Math.sin(i / 4) * 14 + (i % 5 === 0 ? 6 : 0)),
    [],
  );
  const liveLine = baseLine.map((v, i) => v + Math.sin((i + tick) / 3) * 8);

  const rows: Array<{ h: string; cpu: number; ram: number; st: 'ok' | 'warn' | 'crit'; bk: string }> = [
    { h: 'srv-prod-01.padaria…', cpu, ram, st: 'ok', bk: 'há 38m' },
    { h: 'srv-prod-02.farmac…', cpu: 31 + (tick % 9), ram: 58, st: 'ok', bk: 'há 1h' },
    { h: 'srv-mail-01.comerc…', cpu: 12, ram: 38, st: 'warn', bk: 'há 2h' },
    { h: 'srv-prod-14.oficin…', cpu: 86, ram: 91, st: 'crit', bk: 'falhou' },
    { h: 'srv-web-03.estudio…', cpu: 24, ram: 44, st: 'ok', bk: 'há 1h' },
  ];

  return (
    <div className="relative w-full">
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
          <div className="flex-1 mx-3 text-center text-[11px] font-mono text-zinc-400">scenter.app/dashboard</div>
          <Badge tone="ok">
            <StatusDot size={6} /> Tudo operando
          </Badge>
        </div>

        <div className="grid grid-cols-12 gap-3 p-3 bg-zinc-950/40">
          <div className="col-span-2 space-y-1">
            {['Dashboard', 'Servidores', 'Contas', 'Backups', 'Certificados', 'Alertas'].map((l, i) => (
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
              <KpiTile label="Servidores" value="23" delta="+2 mês" line={liveLine.slice(0, 16)} />
              <KpiTile label="Saudáveis" value={`${okCount}/23`} tone="ok" line={liveLine.slice(8, 24)} />
              <KpiTile
                label="Backups 24h"
                value={`${totalBackup}/23`}
                tone={totalBackup === 23 ? 'ok' : 'warn'}
                line={liveLine.slice(16, 32)}
              />
            </div>

            <div className="rounded-md border hairline overflow-hidden">
              <div className="grid grid-cols-[1fr_60px_60px_70px_50px] text-[10px] uppercase tracking-wider text-zinc-500 px-2 py-1.5 border-b hairline bg-white/[.02]">
                <span>Servidor</span>
                <span>CPU</span>
                <span>RAM</span>
                <span>Backup</span>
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
                  <span className={`tabnum ${r.bk === 'falhou' ? 'text-rose-400' : 'text-zinc-400'}`}>{r.bk}</span>
                  <span className="flex justify-end">
                    <StatusDot kind={r.st} size={6} />
                  </span>
                </div>
              ))}
            </div>

            <div className="rounded-md border hairline p-3">
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-[11px] uppercase tracking-wider text-zinc-500">
                  Status de backup · 7 dias
                </span>
                <span className="text-[11px] font-mono text-emerald-400">98,4% sucesso</span>
              </div>
              <div className="text-[color:var(--accent)]">
                <MiniArea data={liveLine} w={500} h={50} />
              </div>
            </div>
          </div>

          <div className="col-span-3 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2 px-1">Atividade</div>
            {(
              [
                ['agora', 'ok', 'Backup completo em srv-prod-02'],
                ['4m', 'info', 'Plesk atualizado em srv-prod-07'],
                ['11m', 'warn', 'CVE-2024-9264 detectada'],
                ['24m', 'ok', 'Heartbeat reestabelecido'],
                ['38m', 'crit', 'srv-prod-14 não responde'],
                ['1h', 'ok', 'Cert renovado · Let’s Encrypt'],
                ['3h', 'ok', 'cPanel atualizado em 4 srv'],
              ] as const
            ).map((r, i) => (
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
  tone?: 'ok' | 'warn';
}) {
  const lineCol = tone === 'ok' ? '#10b981' : tone === 'warn' ? '#f59e0b' : 'var(--accent)';
  return (
    <div className="rounded-md border hairline p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="flex items-end justify-between gap-2 mt-0.5">
        <div className="text-[18px] font-semibold tabnum text-zinc-100">{value}</div>
        {delta && <div className="text-[10px] font-mono text-zinc-500 mb-0.5">{delta}</div>}
      </div>
      <div className="mt-1 -mx-1 opacity-90" style={{ color: lineCol }}>
        <Sparkline data={line} w={140} h={20} stroke="currentColor" area />
      </div>
    </div>
  );
}

function TrustStrip() {
  const items = [
    'cPanel/WHM',
    'Plesk Obsidian',
    'Magalu Cloud',
    'AWS',
    'Hetzner',
    'Oracle Cloud',
    'Backblaze B2',
    'AlmaLinux',
    'CloudLinux',
    'Imunify360',
    'WireGuard',
    'Object Lock',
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
  const tabs = [
    {
      id: 'paineis',
      label: 'paineis.txt',
      body:
        'cPanel 116 em três servidores · Plesk 18.0.58 em dois · Plesk 18.0.62 nos novos · cPanel 118 nos antigos.\nQuem está vulnerável agora?',
    },
    {
      id: 'backups',
      label: 'backups.csv',
      body:
        'srv-prod-02 → S3 Magalu · 12,4 GB · ok\nsrv-prod-14 → ?    · ?       · falhou ontem\nsrv-mail-01 → local · 22 GB · sem Object Lock\nsrv-prod-09 → B2    · sem retention configurada',
    },
    {
      id: 'licencas',
      label: 'licencas.md',
      body:
        '## cPanel\n- srv-prod-01 · expira 12/jul/2026\n- srv-prod-05 · expirou em 03/dez (ainda funciona?)\n## Plesk\n- 6 chaves espalhadas no email do Carlos',
    },
  ] as const;
  const [t, setT] = useState<(typeof tabs)[number]['id']>('paineis');
  const current = tabs.find((x) => x.id === t) ?? tabs[0];
  return (
    <section className="max-w-6xl mx-auto px-6 py-24">
      <div className="grid lg:grid-cols-2 gap-12 items-center">
        <div>
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-4">
            o problema
          </div>
          <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
            Você gerencia <span className="display-em">23 servidores</span>
            <br />
            mas usa <span className="display-em">7 abas</span> e <span className="display-em">3 planilhas</span> pra
            saber o que está rodando neles.
          </h2>
          <p className="mt-6 text-zinc-400 text-[15px] leading-relaxed max-w-md">
            Hospedagens pequenas e revendedores brasileiros têm o mesmo dia: WHM aberto num provedor, Plesk em outro,
            contas espalhadas em e-mails, backups que ninguém testa há meses, CVE saindo no Twitter antes do alerta
            chegar. <span className="text-zinc-200">sCenter resolve isso num lugar só.</span>
          </p>
          <div className="mt-8 grid grid-cols-2 gap-4 max-w-md">
            {(
              [
                ['7 painéis', 'logins separados'],
                ['3 nuvens', 'Magalu, AWS, Hetzner…'],
                ['+200 contas', 'sem inventário único'],
                ['??? backups', 'última verificação?'],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="border-l hairline pl-3">
                <div className="font-mono text-[13px] text-zinc-200">{k}</div>
                <div className="text-[12px] text-zinc-500">{v}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border hairline overflow-hidden surface-1">
          <div className="flex items-center gap-1 px-3 h-9 border-b hairline bg-white/[.02]">
            {tabs.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => setT(x.id)}
                className={`px-2.5 h-7 rounded text-[11.5px] font-mono transition-colors ${
                  t === x.id ? 'bg-white/[.06] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {x.label}
              </button>
            ))}
          </div>
          <pre className="px-5 py-6 font-mono text-[13px] leading-relaxed text-zinc-300 whitespace-pre-wrap min-h-[260px]">
            {current.body}
            <span className="inline-block w-1.5 h-3.5 align-text-bottom ml-0.5 -mb-0.5 bg-[color:var(--accent)] animate-pulse" />
          </pre>
          <div className="px-5 py-3 border-t hairline text-[11px] font-mono text-zinc-500 flex justify-between">
            <span>~/scenter</span>
            <span className="text-rose-400">visão fragmentada · 0% confiança</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function HowSection() {
  const steps = [
    {
      n: '01',
      title: 'Conecte seus servidores',
      body:
        'Agent leve em 5 segundos via curl, ou SSH agentless se preferir. Funciona em cPanel/WHM e Plesk Obsidian, em qualquer cloud.',
      cmd: 'curl -fsSL https://scenter.app/install.sh | sudo bash -s -- --token=•••',
    },
    {
      n: '02',
      title: 'sCenter coleta tudo',
      body:
        'Versões do painel e licenças, contas e domínios, configuração de PHP, status dos backups, certificados, CVEs aplicáveis e uso de recursos.',
      cmd: 'inventário completo · 47 itens por servidor · refresh a cada 60s',
    },
    {
      n: '03',
      title: 'Você vê o que importa',
      body:
        'Um painel para todos os servidores. Filtre por painel, provedor, alerta. Receba notificações de licenças vencendo e backups que falharam — antes do cliente reclamar.',
      cmd: 'alertas em Slack, Discord, e-mail e webhook',
    },
    {
      n: '04',
      title: 'Aja sem trocar de aba',
      body:
        'Reinicie um serviço, dispare backup, renove cert, atualize o painel. Auditoria completa de quem fez o quê — e quando.',
      cmd: 'scenter run --on srv-prod-* "scripts/atualizar-php.sh"',
    },
  ];
  return (
    <section id="como-funciona" className="max-w-6xl mx-auto px-6 py-24">
      <div className="flex items-end justify-between mb-12">
        <div>
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            como funciona
          </div>
          <h2 className="display text-5xl lg:text-6xl">
            Quatro passos.
            <br />
            Pronto em uma tarde.
          </h2>
        </div>
        <div className="hidden lg:block text-[13px] text-zinc-500 max-w-xs leading-relaxed">
          Sem reinstalar painel. Sem migrar dado. sCenter lê o que já está lá e organiza pra você.
        </div>
      </div>

      <div className="grid lg:grid-cols-4 gap-px bg-white/[.06] dark:bg-white/[.06] border hairline rounded-lg overflow-hidden">
        {steps.map((s) => (
          <div key={s.n} className="surface-1 p-6 lg:p-7 flex flex-col gap-4 min-h-[340px]">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-[color:var(--accent)] tracking-widest">{s.n}</span>
              <span className="w-7 h-7 grid place-items-center rounded-md border hairline">
                <I.ArrowR size={13} />
              </span>
            </div>
            <div className="display text-[26px] leading-[1.15]">{s.title}</div>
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

function FeaturesSection() {
  const feats = [
    {
      icon: <I.Layers size={18} />,
      title: 'Inventário unificado',
      body: 'Painel, OS, kernel, MySQL/MariaDB, MTA, módulos PHP, contas, domínios. Um lugar só.',
    },
    {
      icon: <I.Shield size={18} />,
      title: 'Backups com Object Lock',
      body: 'Backup imutável em Magalu Cloud, B2 ou R2. Verificação automática de retention.',
    },
    {
      icon: <I.Lock size={18} />,
      title: 'Licenças sem surpresa',
      body: 'cPanel e Plesk consolidados. Alerta 30 dias antes de qualquer chave expirar.',
    },
    {
      icon: <I.AlertTri size={18} />,
      title: 'CVEs que importam',
      body: 'Cruzamos CVEs com seu inventário real. Você só vê o que aplica aos seus servidores.',
    },
    {
      icon: <I.Activity size={18} />,
      title: 'Heartbeat 60s',
      body: 'Status, recursos e serviços coletados a cada minuto. Histórico de 90 dias.',
    },
    {
      icon: <I.Users size={18} />,
      title: 'Multi-cliente',
      body: 'Workspaces para revendedores: separe servidores por cliente, com permissões e auditoria.',
    },
    {
      icon: <I.Cycle size={18} />,
      title: 'Ações em lote',
      body: 'Atualizar PHP em todos os servidores cPanel 118? Um comando, dry-run, log completo.',
    },
    {
      icon: <I.Bell size={18} />,
      title: 'Alertas onde você lê',
      body: 'Slack, Discord, Telegram, e-mail, webhook. Dedupe inteligente, sem ruído.',
    },
    {
      icon: <I.Terminal size={18} />,
      title: 'Brasileiro de origem',
      body: 'Suporte em pt-BR, integração nativa com Magalu Cloud, fatura em real, NFe.',
    },
  ];
  return (
    <section id="features" className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-24">
        <div className="mb-14 max-w-2xl">
          <div className="text-[12px] uppercase tracking-[.2em] text-[color:var(--accent)] font-mono mb-3">
            o que tem dentro
          </div>
          <h2 className="display text-5xl lg:text-6xl leading-[1.05]">
            Construído para quem cuida de <span className="display-em">muitos</span> servidores.
          </h2>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px bg-white/[.05] dark:bg-white/[.06] border hairline rounded-lg overflow-hidden">
          {feats.map((f) => (
            <div key={f.title} className="surface-1 p-6 hover:bg-white/[.02] transition-colors group">
              <div
                className="w-9 h-9 rounded-md grid place-items-center mb-4"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {f.icon}
              </div>
              <div className="text-[15px] font-medium text-zinc-100 mb-1.5">{f.title}</div>
              <p className="text-[13.5px] text-zinc-400 leading-relaxed">{f.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CtaSection({ onEnter }: { onEnter: () => void }) {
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
            Pare de adivinhar.
            <br />
            <span style={{ color: 'var(--accent)' }}>Comece a ver.</span>
          </h2>
          <p className="mt-6 text-zinc-400 text-[16px] max-w-xl mx-auto">
            14 dias grátis. Sem cartão. Funciona com cPanel, Plesk e seus servidores onde eles estiverem.
          </p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Btn variant="primary" size="lg" onClick={onEnter}>
              Entrar no painel <I.ArrowR size={14} />
            </Btn>
            <Btn variant="outline" size="lg">
              <I.Terminal size={14} /> Ver demo ao vivo
            </Btn>
          </div>
          <div className="mt-8 inline-flex items-center gap-3 px-3 py-2 rounded-md border hairline font-mono text-[12px] text-zinc-400 bg-white/[.02]">
            <span className="text-[color:var(--accent)]">$</span>
            curl -fsSL https://scenter.app/install.sh | sudo bash
            <button type="button" className="opacity-70 hover:opacity-100 ml-2" aria-label="Copiar">
              <I.Copy size={12} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  const cols = [
    { h: 'Produto', items: ['Recursos', 'Preços', 'Integrações', 'Roadmap', 'Changelog'] },
    { h: 'Empresa', items: ['Sobre', 'Blog', 'Carreiras', 'Contato'] },
    { h: 'Recursos', items: ['Docs', 'Status', 'Suporte', 'Termos'] },
  ];
  return (
    <footer className="border-t hairline">
      <div className="max-w-6xl mx-auto px-6 py-12 grid grid-cols-2 md:grid-cols-5 gap-8">
        <div className="col-span-2">
          <Wordmark size="md" />
          <p className="mt-3 text-[13px] text-zinc-500 max-w-xs">
            Painel central de inventário e observabilidade para servidores cPanel/WHM e Plesk. Feito no Brasil para
            hospedagens e revendedores.
          </p>
          <div className="mt-4 text-[11px] font-mono text-zinc-600">scenter.app · v0.18.2 · last deploy 06/05 14:22</div>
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
          <span>© 2026 sCenter Tecnologia LTDA · CNPJ 00.000.000/0000-00</span>
          <span>Hospedado em Magalu Cloud · São Paulo, BR</span>
        </div>
      </div>
    </footer>
  );
}

function LandingNav({ theme, setTheme, onEnter }: { theme: Theme; setTheme: (t: Theme) => void; onEnter: () => void }) {
  return (
    <header className="sticky top-0 z-30 backdrop-blur-md bg-[#09090b]/70 border-b hairline">
      <div className="max-w-6xl mx-auto px-6 h-14 flex items-center gap-6">
        <Wordmark size="md" />
        <nav className="hidden md:flex items-center gap-5 text-[13px] text-zinc-400 ml-4">
          <a href="#features" className="hover:text-zinc-100">
            Recursos
          </a>
          <a href="#como-funciona" className="hover:text-zinc-100">
            Como funciona
          </a>
          <a href="#precos" className="hover:text-zinc-100">
            Preços
          </a>
          <a href="#" className="hover:text-zinc-100">
            Docs
          </a>
          <a href="#" className="hover:text-zinc-100">
            Changelog
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle theme={theme} setTheme={setTheme} />
          <Btn variant="ghost" size="md" onClick={onEnter}>
            Entrar
          </Btn>
          <Btn variant="primary" size="md" onClick={onEnter}>
            Começar grátis <I.ArrowR size={13} />
          </Btn>
        </div>
      </div>
    </header>
  );
}

function Hero({ onEnter }: { onEnter: () => void }) {
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-dots opacity-60 pointer-events-none" />
      <div
        className="absolute -top-40 left-1/2 -translate-x-1/2 w-[1100px] h-[600px] blur-[140px] opacity-30 pointer-events-none"
        style={{ background: 'radial-gradient(closest-side, var(--accent), transparent 70%)' }}
      />

      <div className="relative max-w-6xl mx-auto px-6 pt-20 pb-12 text-center">
        <a
          href="#"
          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border hairline text-[12px] text-zinc-400 hover:text-zinc-200 mb-8 bg-white/[.02]"
        >
          <Badge tone="accent">novo</Badge>
          <span>Suporte nativo a Magalu Cloud + Object Lock</span>
          <I.ArrowR size={11} />
        </a>

        <h1 className="display leading-[.92] text-[64px] md:text-[104px]">
          Um painel para
          <br />
          <span style={{ color: 'var(--accent)' }}>todos os seus</span> servidores.
        </h1>

        <p className="mt-6 text-zinc-400 text-[17px] md:text-[18px] max-w-2xl mx-auto leading-relaxed">
          sCenter consolida cPanel, Plesk e múltiplos provedores em uma única visão. Veja versões, licenças, contas,
          backups e CVEs antes que virem problema.
        </p>

        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Btn variant="primary" size="lg" onClick={onEnter}>
            Entrar no painel <I.ArrowR size={14} />
          </Btn>
          <Btn variant="outline" size="lg">
            14 dias grátis · sem cartão
          </Btn>
        </div>

        <div className="mt-4 text-[11.5px] font-mono text-zinc-500">
          <Kbd>⌘</Kbd> <Kbd>K</Kbd> em qualquer tela · 5min para o primeiro servidor conectado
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
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
  onEnter: () => void;
}) {
  return (
    <div className="min-h-screen">
      <LandingNav theme={theme} setTheme={setTheme} onEnter={onEnter} />
      <Hero onEnter={onEnter} />
      <TrustStrip />
      <ProblemSection />
      <HowSection />
      <FeaturesSection />
      <CtaSection onEnter={onEnter} />
      <Footer />
    </div>
  );
}
