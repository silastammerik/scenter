/**
 * Página "Vulnerabilidades" (`/vulnerabilities`) — visão consolidada de
 * SecurityFinding cruzado por servidor.
 *
 * Diferença vs "Segurança" (`/security`):
 *   • Segurança = audit de hardening (configurações: shadow perms,
 *     SSH password, fail2ban, etc.).
 *   • Vulnerabilidades = CVE em pacotes (corrige com apt/dnf update).
 *
 * UX:
 *   1. KPIs no topo (KEV / Críticas / Altas / Pendentes / Servers afetados).
 *   2. Lista agrupada por servidor — header com counts + collapsible.
 *   3. Linha de finding: CVE + pacote + versões + advisory ref.
 *   4. Botão "Aplicar update" enfileira `package_apply_updates` no agent.
 *
 * Filtros: KEV-only, severity. Server filter via URL/route opcional.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDateTime, fmtNumber } from '@/lib/intl';
import type { SecurityFindingDTO, SecurityFindingsSummary } from '@repo/types';
import { api } from '@/lib/api';
import { Btn, Card } from '@/components/ui';
import { I } from '@/components/icons';
import { HelpLink } from '@/components/HelpLink';

type SeverityFilter = 'all' | 'critical' | 'high' | 'medium' | 'low';

interface ServerGroup {
  serverPublicId: string;
  serverLabel: string;
  serverHostname: string;
  findings: SecurityFindingDTO[];
  counts: {
    kev: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
    unknown: number;
  };
  /** Score pra ordenar — KEV vale 1000, critical 100, etc. */
  rank: number;
}

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'unknown'] as const;

export function VulnerabilitiesScreen({
  onOpenServer,
}: {
  onOpenServer?: (serverPublicId: string) => void;
} = {}) {
  const { t } = useTranslation('vulnerabilities');

  const [findings, setFindings] = useState<SecurityFindingDTO[] | null>(null);
  const [summary, setSummary] = useState<SecurityFindingsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Filtros
  const [kevOnly, setKevOnly] = useState(false);
  const [severity, setSeverity] = useState<SeverityFilter>('all');
  const [expandedServers, setExpandedServers] = useState<Set<string>>(new Set());

  // Drawer com detalhe (CVE description, advisory ref full link).
  const [selected, setSelected] = useState<SecurityFindingDTO | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [list, sum] = await Promise.all([
        api.listFindings({ kevOnly, status: 'open', limit: 500 }),
        api.findingsSummary(),
      ]);
      setFindings(list);
      setSummary(sum);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [kevOnly]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Agrupa por servidor, calcula rank pra ordenação.
  const groups = useMemo<ServerGroup[]>(() => {
    if (!findings) return [];
    const filtered = findings.filter((f) => {
      if (severity === 'all') return true;
      return f.severity === severity;
    });
    const byServer = new Map<string, ServerGroup>();
    for (const f of filtered) {
      const key = f.server.publicId;
      let g = byServer.get(key);
      if (!g) {
        g = {
          serverPublicId: f.server.publicId,
          serverLabel: f.server.label,
          serverHostname: f.server.hostname,
          findings: [],
          counts: { kev: 0, critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
          rank: 0,
        };
        byServer.set(key, g);
      }
      g.findings.push(f);
      if (f.inCisaKev) g.counts.kev++;
      const sev = (f.severity as keyof ServerGroup['counts']) ?? 'unknown';
      if (sev in g.counts) g.counts[sev]++;
      else g.counts.unknown++;
    }
    // Score: KEV pesa muito mais pra subir o servidor pro topo.
    for (const g of byServer.values()) {
      g.rank =
        g.counts.kev * 1000 +
        g.counts.critical * 100 +
        g.counts.high * 10 +
        g.counts.medium;
      // Ordena findings internamente também.
      g.findings.sort((a, b) => {
        if (a.inCisaKev !== b.inCisaKev) return a.inCisaKev ? -1 : 1;
        const aIdx = SEVERITY_ORDER.indexOf(a.severity as typeof SEVERITY_ORDER[number]);
        const bIdx = SEVERITY_ORDER.indexOf(b.severity as typeof SEVERITY_ORDER[number]);
        if (aIdx !== bIdx) return aIdx - bIdx;
        return (b.cvss3Score ?? 0) - (a.cvss3Score ?? 0);
      });
    }
    return [...byServer.values()].sort((a, b) => b.rank - a.rank);
  }, [findings, severity]);

  const toggleServer = (id: string) => {
    setExpandedServers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="p-5 space-y-5 max-w-[1400px]">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-tight inline-flex items-center gap-2">
            {t('header.title')} <HelpLink anchor="vulnerabilidades" />
          </h1>
          <p className="text-[13px] text-zinc-500 mt-0.5">{t('header.subtitle')}</p>
        </div>
        <Btn variant="ghost" size="md" onClick={() => void reload()}>
          <I.Refresh size={13} className={loading ? 'animate-spin' : ''} /> {t('header.reload')}
        </Btn>
      </div>

      {/* KPIs */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <KpiCard
            label={t('kpis.kev')}
            value={summary.kev}
            tone="kev"
            hint={t('kpis.kev_hint')}
          />
          <KpiCard
            label={t('kpis.critical')}
            value={summary.bySeverity.critical}
            tone={summary.bySeverity.critical > 0 ? 'critical' : 'ok'}
          />
          <KpiCard
            label={t('kpis.high')}
            value={summary.bySeverity.high}
            tone={summary.bySeverity.high > 0 ? 'high' : 'ok'}
          />
          <KpiCard
            label={t('kpis.medium')}
            value={summary.bySeverity.medium}
            tone="medium"
          />
          <KpiCard
            label={t('kpis.servers_affected')}
            value={groups.length}
            tone={groups.length > 0 ? 'high' : 'ok'}
          />
        </div>
      )}

      {/* Filtros */}
      <div className="flex items-center gap-3 text-[12px] font-mono">
        <span className="text-zinc-500">{t('filters.label')}</span>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={kevOnly}
            onChange={(e) => setKevOnly(e.target.checked)}
            className="accent-rose-500"
          />
          <span className={kevOnly ? 'text-rose-300' : 'text-zinc-400'}>{t('filters.kev_only')}</span>
        </label>
        <span className="text-zinc-700">·</span>
        <div className="flex gap-1">
          {(['all', 'critical', 'high', 'medium', 'low'] as SeverityFilter[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSeverity(s)}
              className={`px-2 py-0.5 rounded transition-colors ${
                severity === s
                  ? severityChipClass(s, true)
                  : 'text-zinc-500 hover:text-zinc-300 hover:bg-white/[.03]'
              }`}
            >
              {s === 'all' ? t('filters.sev_all') : t(`filters.sev_${s}`)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
          {error}
        </div>
      )}

      {/* Empty state */}
      {!loading && groups.length === 0 && !error && (
        <Card className="p-10 text-center space-y-3">
          <div className="text-[40px]">✓</div>
          <div className="text-[16px] font-medium text-emerald-300">{t('empty_title')}</div>
          <p className="text-[12.5px] text-zinc-500">{t('empty_body')}</p>
        </Card>
      )}

      {/* Lista por servidor */}
      <div className="space-y-2">
        {groups.map((g) => {
          const expanded = expandedServers.has(g.serverPublicId);
          return (
            <Card key={g.serverPublicId} className="overflow-hidden">
              <div className="w-full px-4 py-3 flex items-center justify-between hover:bg-white/[.025] transition-colors">
                <button
                  type="button"
                  onClick={() => toggleServer(g.serverPublicId)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <I.ArrowR
                    size={11}
                    className={`text-zinc-500 transition-transform ${expanded ? 'rotate-90' : ''}`}
                  />
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium truncate">{g.serverLabel}</div>
                    <div className="text-[11px] text-zinc-500 font-mono truncate">
                      {g.serverHostname}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-2 text-[11px] font-mono shrink-0">
                  {g.counts.kev > 0 && (
                    <Chip tone="kev" title={t('row.chip_kev_tooltip')}>
                      {t('row.chip_kev', { count: g.counts.kev })}
                    </Chip>
                  )}
                  {g.counts.critical > 0 && <Chip tone="critical">{t('row.chip_critical', { count: g.counts.critical })}</Chip>}
                  {g.counts.high > 0 && <Chip tone="high">{t('row.chip_high', { count: g.counts.high })}</Chip>}
                  {g.counts.medium > 0 && <Chip tone="medium">{t('row.chip_medium', { count: g.counts.medium })}</Chip>}
                  <span className="text-zinc-600 ml-2">{t('row.total_count', { count: g.findings.length })}</span>
                  {onOpenServer && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenServer(g.serverPublicId);
                      }}
                      className="ml-2 px-2 py-1 rounded text-[10.5px] uppercase tracking-wider text-zinc-400 hover:text-zinc-100 hover:bg-white/[.05] ring-1 ring-white/[.08] transition-colors"
                      title={t('row.open_server_tooltip') ?? undefined}
                    >
                      {t('row.open_server')}
                    </button>
                  )}
                </div>
              </div>

              {expanded && (
                <div className="border-t hairline overflow-auto">
                  <table className="w-full text-[12.5px]">
                    <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2 border-b hairline w-[140px]">{t('table.cve')}</th>
                        <th className="text-left font-medium px-3 py-2 border-b hairline w-[80px]">{t('table.severity')}</th>
                        <th className="text-left font-medium px-3 py-2 border-b hairline w-[200px]">{t('table.package')}</th>
                        <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.installed_version')}</th>
                        <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.fixed_in')}</th>
                        <th className="text-left font-medium px-3 py-2 border-b hairline w-[130px]">{t('table.advisory')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.findings.slice(0, 200).map((f) => (
                        <tr
                          key={f.publicId}
                          onClick={() => setSelected(f)}
                          className="border-b hairline last:border-b-0 hover:bg-white/[.025] cursor-pointer"
                        >
                          <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-200">
                            <div className="flex items-center gap-1.5">
                              {f.inCisaKev && <span className="text-rose-300" title={t('table.kev_marker_tooltip') ?? undefined}>🚨</span>}
                              {f.cveId}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <span className={severityChipClass(f.severity, true) + ' text-[10px] px-1.5 py-0.5 rounded font-mono uppercase tracking-wider'}>
                              {f.severity}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-300 truncate max-w-[200px]">
                            {f.packageName}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 truncate max-w-[180px]">
                            {f.installedVersion || <span className="text-zinc-600">—</span>}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11.5px] text-emerald-300 truncate max-w-[180px]">
                            {f.fixedVersion ?? '—'}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11.5px] text-zinc-400 truncate">
                            {f.advisoryId ?? '—'}
                          </td>
                        </tr>
                      ))}
                      {g.findings.length > 200 && (
                        <tr>
                          <td colSpan={6} className="px-3 py-3 text-center text-[11px] text-zinc-500 font-mono">
                            {t('table.overflow_hint', { count: g.findings.length - 200 })}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {selected && (
        <FindingDrawer
          finding={selected}
          onClose={() => setSelected(null)}
          onOpenServer={onOpenServer}
          onResolved={() => void reload()}
        />
      )}
    </div>
  );
}

// ── Subcomponents ─────────────────────────────────────────────────────

function KpiCard({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: number;
  tone: 'kev' | 'critical' | 'high' | 'medium' | 'ok';
  hint?: string;
}) {
  const color =
    tone === 'kev'
      ? 'text-rose-300'
      : tone === 'critical'
        ? 'text-rose-300'
        : tone === 'high'
          ? 'text-orange-300'
          : tone === 'medium'
            ? 'text-amber-300'
            : 'text-emerald-300';
  return (
    <Card className="p-3">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono">{label}</div>
      <div className={`text-[24px] font-semibold mt-1 tabnum ${color}`}>
        {fmtNumber(value)}
      </div>
      {hint && <div className="text-[10px] text-zinc-500 mt-0.5">{hint}</div>}
    </Card>
  );
}

function Chip({
  tone,
  children,
  title,
}: {
  tone: 'kev' | 'critical' | 'high' | 'medium';
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span className={severityChipClass(tone === 'kev' ? 'kev' : tone, false)} title={title}>
      {children}
    </span>
  );
}

function severityChipClass(sev: string, asButton: boolean): string {
  const base = asButton
    ? ''
    : 'inline-flex items-center px-1.5 py-0.5 rounded font-mono';
  switch (sev) {
    case 'kev':
    case 'critical':
      return `${base} bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30`;
    case 'high':
      return `${base} bg-orange-500/15 text-orange-300 ring-1 ring-orange-500/30`;
    case 'medium':
      return `${base} bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30`;
    case 'low':
      return `${base} bg-zinc-500/15 text-zinc-300 ring-1 ring-zinc-500/30`;
    case 'all':
      return `${base} bg-white/[.06] text-zinc-200 ring-1 ring-white/[.1]`;
    default:
      return `${base} bg-zinc-700/20 text-zinc-400 ring-1 ring-zinc-700/40`;
  }
}

function FindingDrawer({
  finding,
  onClose,
  onOpenServer,
  onResolved,
}: {
  finding: SecurityFindingDTO;
  onClose: () => void;
  onOpenServer?: (serverPublicId: string) => void;
  onResolved?: () => void;
}) {
  const { t } = useTranslation('vulnerabilities');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const advisoryUrl = makeAdvisoryUrl(finding.advisorySource, finding.advisoryId);
  const nvdUrl = `https://nvd.nist.gov/vuln/detail/${finding.cveId}`;
  // MSRC (Windows): o "pacote" é o próprio sistema e o fix é um KB — é ele
  // que o agent instala (package_apply_one recebe o KB em `name`).
  const msrcKb =
    finding.advisorySource === 'msrc' && /^KB\d{6,8}$/.test(finding.advisoryId ?? '')
      ? (finding.advisoryId as string)
      : null;
  const applyName = finding.advisorySource === 'msrc' ? msrcKb : finding.packageName;
  const upgradeCmd =
    finding.advisorySource === 'msrc'
      ? msrcKb
        ? t('upgrade_cmd.msrc', { kb: msrcKb })
        : null
      : makeUpgradeCmd(finding.advisorySource, finding.packageName, t);

  const [applying, setApplying] = useState(false);
  const [applyLog, setApplyLog] = useState('');
  const [applyResult, setApplyResult] = useState<{ ok: boolean; exitCode: number; tail: string } | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);

  const canApply = !!finding.advisorySource && !!applyName;

  const applyFix = async () => {
    if (applying || !canApply) return;
    setApplying(true);
    setApplyLog('');
    setApplyResult(null);
    setApplyError(null);
    try {
      const task = await api.enqueueTask(finding.server.publicId, {
        tool: 'package_apply_one',
        params: { name: applyName },
      });
      const deadline = Date.now() + 20 * 60_000;
      let tk = task;
      while (
        tk.status !== 'done' &&
        tk.status !== 'failed' &&
        tk.status !== 'expired' &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 1500));
        tk = await api.getTask(finding.server.publicId, task.id);
        if (tk.outputLog != null) setApplyLog(tk.outputLog);
      }
      if (tk.status !== 'done') throw new Error(tk.error ?? t('drawer.task_ended_with', { status: tk.status }));
      const out = (tk.output ?? {}) as { ok?: boolean; exitCode?: number; tail?: string; error?: string };
      if (out.error) throw new Error(out.error);
      setApplyResult({ ok: !!out.ok, exitCode: out.exitCode ?? -1, tail: out.tail ?? '' });
      // Dispara reload do parent pra propagar (matcher reroda no próximo
      // heartbeat e fecha o finding quando o pacote subiu pra versão do fix).
      if (onResolved) setTimeout(() => onResolved(), 3000);
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label={t('drawer.close') ?? 'Close'}
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
      />
      <div className="absolute right-0 top-0 h-full w-[560px] max-w-full bg-zinc-950 border-l hairline overflow-auto nice-scroll shadow-2xl">
        <div className="sticky top-0 z-10 border-b hairline bg-zinc-950 px-5 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {finding.inCisaKev && (
              <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 font-mono uppercase tracking-wider">
                {t('drawer.kev_badge')}
              </span>
            )}
            <span className={severityChipClass(finding.severity, false) + ' text-[10px] uppercase tracking-wider'}>
              {finding.severity}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 transition-colors"
            aria-label={t('drawer.close') ?? 'Close'}
          >
            <I.X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mb-1">{t('drawer.label_cve')}</div>
            <a
              href={nvdUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[15px] font-mono text-zinc-100 hover:text-zinc-300 underline underline-offset-2"
            >
              {finding.cveId} ↗
            </a>
            {finding.cvss3Score != null && (
              <div className="text-[11px] text-zinc-500 mt-1 font-mono">
                {t('drawer.label_cvss', { score: finding.cvss3Score.toFixed(1) })}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mb-1">{t('drawer.label_server')}</div>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="text-[12.5px] text-zinc-200 break-all">
                {finding.server.label}{' '}
                <span className="text-zinc-500 font-mono text-[11.5px]">({finding.server.hostname})</span>
              </div>
              {onOpenServer && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenServer(finding.server.publicId);
                    onClose();
                  }}
                  className="px-2 py-0.5 rounded text-[10.5px] uppercase tracking-wider text-zinc-400 hover:text-zinc-100 hover:bg-white/[.05] ring-1 ring-white/[.08] transition-colors font-mono"
                >
                  {t('row.open_server')}
                </button>
              )}
            </div>
          </div>
          <DetailRow k={t('drawer.label_package')} v={finding.packageName} mono />
          <DetailRow k={t('drawer.label_installed')} v={finding.installedVersion || '—'} mono />
          <DetailRow k={t('drawer.label_fixed')} v={finding.fixedVersion ?? '—'} mono tone="emerald" />

          {finding.advisoryId && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mb-1">{t('drawer.label_advisory')}</div>
              {advisoryUrl ? (
                <a
                  href={advisoryUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[12.5px] font-mono text-zinc-200 hover:text-zinc-100 underline underline-offset-2"
                >
                  {finding.advisoryId} ↗
                </a>
              ) : (
                <div className="text-[12.5px] font-mono text-zinc-200">{finding.advisoryId}</div>
              )}
              <div className="text-[10px] text-zinc-500 mt-0.5 font-mono">
                {t('drawer.advisory_source', { source: finding.advisorySource })}
              </div>
            </div>
          )}

          {finding.sources.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mb-1">
                {t('drawer.label_sources')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {finding.sources.map((s) => (
                  <span
                    key={s}
                    className="text-[10.5px] px-1.5 py-0.5 rounded bg-white/[.05] text-zinc-300 ring-1 ring-white/[.08] font-mono"
                  >
                    {sourceLabel(s, t)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {upgradeCmd && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono">
                  {t('drawer.how_to_fix')}
                </div>
                {canApply && (
                  <Btn
                    variant={applyResult?.ok ? 'ghost' : 'primary'}
                    size="sm"
                    onClick={() => void applyFix()}
                    disabled={applying || applyResult?.ok === true}
                  >
                    {applying ? (
                      <>
                        <I.Refresh size={11} className="animate-spin" /> {t('drawer.applying')}
                      </>
                    ) : applyResult?.ok ? (
                      <>{t('drawer.applied')}</>
                    ) : (
                      <>
                        <I.Zap size={11} /> {t('drawer.apply_fix')}
                      </>
                    )}
                  </Btn>
                )}
              </div>
              <pre className="rounded border hairline bg-black/30 p-3 text-[11.5px] font-mono text-zinc-200 whitespace-pre-wrap break-all">
                {upgradeCmd}
              </pre>
              <p
                className="text-[10.5px] text-zinc-500 mt-1.5 font-mono leading-relaxed"
                dangerouslySetInnerHTML={{ __html: t('drawer.apply_help_html') }}
              />

              {(applying || applyLog || applyResult || applyError) && (
                <div className="mt-3 space-y-2">
                  {applyError && (
                    <div className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] font-mono text-rose-200">
                      {applyError}
                    </div>
                  )}
                  {applyResult && !applyError && (
                    <div
                      className={`rounded border px-3 py-2 text-[11.5px] font-mono ${
                        applyResult.ok
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                      }`}
                    >
                      {applyResult.ok
                        ? t('drawer.apply_success')
                        : t('drawer.apply_fail', { code: applyResult.exitCode })}
                    </div>
                  )}
                  {applyLog && (
                    <pre className="rounded border hairline bg-black/30 p-2 text-[10.5px] font-mono text-zinc-300 whitespace-pre-wrap break-all max-h-[260px] overflow-auto nice-scroll">
                      {applyLog.slice(-4000)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 text-[11px] font-mono pt-2 border-t hairline">
            <div>
              <span className="text-zinc-500">{t('drawer.first_seen')}</span>{' '}
              <span className="text-zinc-300">
                {fmtDateTime(finding.firstSeenAt)}
              </span>
            </div>
            <div>
              <span className="text-zinc-500">{t('drawer.last_seen')}</span>{' '}
              <span className="text-zinc-300">
                {fmtDateTime(finding.lastSeenAt)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DetailRow({
  k,
  v,
  mono,
  tone,
}: {
  k: string;
  v: string;
  mono?: boolean;
  tone?: 'emerald';
}) {
  const color = tone === 'emerald' ? 'text-emerald-300' : 'text-zinc-200';
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mb-1">{k}</div>
      <div className={`text-[12.5px] break-all ${color} ${mono ? 'font-mono text-[12px]' : ''}`}>
        {v}
      </div>
    </div>
  );
}

function sourceLabel(
  source: string,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (source === 'distro') return t('sources.distro');
  if (source === 'osv') return t('sources.osv');
  if (source === 'msrc') return t('sources.msrc');
  return source;
}

function makeAdvisoryUrl(source: string | null, id: string | null): string | null {
  if (!source || !id) return null;
  if (source === 'osv') return `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;
  if (source === 'ubuntu') return `https://ubuntu.com/security/notices/${id}`;
  if (source === 'rhel') return `https://access.redhat.com/errata/${id}`;
  if (source === 'msrc') {
    return `https://support.microsoft.com/help/${id.replace(/^KB/i, '')}`;
  }
  if (source === 'debian') {
    const year = new Date().getFullYear();
    return `https://www.debian.org/security/${year}/${id.toLowerCase()}`;
  }
  return null;
}

function makeUpgradeCmd(
  source: string | null,
  pkg: string,
  t: (key: string, params?: Record<string, unknown>) => string,
): string | null {
  if (!source || !pkg) return null;
  if (source === 'ubuntu' || source === 'debian') {
    return t('upgrade_cmd.ubuntu_debian', { pkg });
  }
  if (source === 'rhel') {
    return t('upgrade_cmd.rhel', { pkg });
  }
  return null;
}
