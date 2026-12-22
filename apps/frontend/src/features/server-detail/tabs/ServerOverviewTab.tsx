/**
 * Aba "Visão geral" do ServerDetail — mescla o conteúdo da antiga aba
 * "Sistema" pra eliminar redundância (load/uptime/OS/kernel/RAM/swap
 * eram duplicados).
 *
 * Estrutura:
 *  - Linha 1 (3-4 cards): CPU+Carga · RAM/Swap · Disco · Sistema/Rede
 *  - Linha 2 (até 2 cards condicionais): Inventário do painel · Serviços
 *  - Tabelas (cada uma só renderiza se tiver dado): Filesystems · Top
 *    processos · Interfaces · Diskstats · RAID
 *
 * Alertas ativos aparecem como banner no topo (`AlertsBanner`).
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDateTime, fmtNumber } from '@/lib/intl';
import type { ServerDTO } from '@repo/types';
import { Card } from '@/components/ui';
import { Row } from '@/components/Row';
import { AlertsBanner } from '@/components/AlertsBanner';
import { fmtKB, fmtUptime } from '@/lib/format';
import { useAlerts } from '@/hooks/useServers';
import { WindowsInventoryCard } from '@/features/server-detail/WindowsInventoryCard';

export function ServerOverviewTab({ dto }: { dto: ServerDTO }) {
  const { t } = useTranslation('server', { keyPrefix: 'overview' });
  const snap = dto.latestSnapshot;
  // Alertas ativos deste servidor — carregados do hook global (que se
  // inscreve em SSE alerts:changed). Filtramos no client em vez de bater
  // numa rota específica pra reusar 1 conexão SSE pra todo o app.
  const { alerts: allAlerts } = useAlerts();
  const myAlerts = useMemo(
    () => allAlerts.filter((a) => a.serverId === dto.id),
    [allAlerts, dto.id],
  );
  if (!snap) return null;

  const totalDiskGB = snap.diskUsedMB != null ? (snap.diskUsedMB / 1024).toFixed(1) : '—';
  const services = snap.services;
  const running = services.filter((s) => s.running).length;
  const installed = services.filter((s) => s.installed).length;
  const issues = services.filter((s) => s.installed && !s.running).length;
  const monitored = services.filter((s) => s.monitored).length;
  const ramPct =
    snap.ramTotalKB && snap.ramUsedKB ? Math.round((snap.ramUsedKB / snap.ramTotalKB) * 100) : null;
  const swapPct =
    snap.swapTotalKB && snap.swapTotalKB > 0 && snap.swapUsedKB
      ? Math.round((snap.swapUsedKB / snap.swapTotalKB) * 100)
      : null;

  // O painel detectado pode ser cPanel, Plesk ou DirectAdmin. Pra cPanel
  // usamos os campos clássicos (phpVersions, features); pros outros, só
  // accounts/disk/ips. Mostra o card só se tem QUALQUER dado de painel.
  const panel = snap.panels[0];
  const hasPanelData =
    !!snap.cpanelVersion ||
    (snap.accountsTotal ?? 0) > 0 ||
    (panel != null && panel.kind !== 'cpanel');
  const panelLabel = snap.cpanelVersion
    ? `cPanel ${snap.cpanelVersion}`
    : panel?.kind === 'plesk'
      ? `Plesk${panel.version ? ` ${panel.version}` : ''}`
      : panel?.kind === 'directadmin'
        ? `DirectAdmin${panel.version ? ` ${panel.version}` : ''}`
        : panel?.kind === 'cpanel'
          ? `cPanel${panel.version ? ` ${panel.version}` : ''}`
          : t('panel_label_unknown');

  const hasAgent = dto.agent.installed;
  const isWindows = dto.osFamily === 'windows';
  const win = snap.windows ?? null;

  // Disco principal: tenta `/` primeiro (root); senão pega o filesystem com
  // maior totalKB (heurística pra ignorar /boot, tmpfs etc). Independe de
  // painel — útil principalmente em agent-only onde diskUsedMB é null.
  const mainDisk = (() => {
    const fs = snap.filesystems ?? [];
    if (fs.length === 0) return null;
    // No Windows o disco do sistema é o C: (não existe "/").
    const root = isWindows
      ? fs.find((f) => /^c:\\?$/i.test(f.mount))
      : fs.find((f) => f.mount === '/');
    if (root && root.totalKB > 0) return root;
    return [...fs].sort((a, b) => b.totalKB - a.totalKB)[0] ?? null;
  })();
  const diskPct =
    mainDisk && mainDisk.totalKB > 0
      ? Math.round((mainDisk.usedKB / mainDisk.totalKB) * 100)
      : null;

  // Outras partições além da "main" — usadas pra avisar quando o card
  // de disco mostra "/" verde mas tem /home ou /var em sufoco. Sem esse
  // sinal a UI engana: o user vê o card OK e não percebe que outra
  // mount tá perto de encher. Thresholds bate com o alertRules:
  //   crit ≥ 90 %   warn ≥ 75 %
  const OTHER_DISK_WARN_PCT = 75;
  const OTHER_DISK_CRIT_PCT = 90;
  const otherDiskPartitions = (() => {
    if (!mainDisk) return { crit: [], warn: [] };
    const others = (snap.filesystems ?? []).filter(
      (f) => f.mount !== mainDisk.mount && f.totalKB > 0,
    );
    const enriched = others
      .map((f) => ({ ...f, pct: Math.round((f.usedKB / f.totalKB) * 100) }))
      .sort((a, b) => b.pct - a.pct);
    return {
      crit: enriched.filter((f) => f.pct >= OTHER_DISK_CRIT_PCT),
      warn: enriched.filter(
        (f) => f.pct >= OTHER_DISK_WARN_PCT && f.pct < OTHER_DISK_CRIT_PCT,
      ),
    };
  })();
  const worstOther =
    otherDiskPartitions.crit[0] ?? otherDiskPartitions.warn[0] ?? null;

  return (
    <div className="space-y-4">
      {/* Alertas ativos — card no topo, fica acima dos cards de métrica.
          Lista compacta com até 5 alertas; resto cai num "ver mais". */}
      {myAlerts.length > 0 && <AlertsBanner alerts={myAlerts} />}

      {/* Aviso quando não tem agent — nada do bloco "Sistema" populará */}
      {!hasAgent && (
        <Card className="p-4 border-dashed">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('no_agent_card_title')}</div>
          <p className="text-[12.5px] text-zinc-400 mt-1 leading-relaxed">
            {t('no_agent_card_body')}
          </p>
        </Card>
      )}

      <div className="grid grid-cols-12 gap-4">
        {/* CPU + Carga */}
        <Card className={`col-span-12 md:col-span-6 ${mainDisk ? 'lg:col-span-3' : 'lg:col-span-4'} p-4`}>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t(isWindows ? 'cpu_title_windows' : 'cpu_load_title')}</div>
          <div className="mt-2 text-[14px] font-mono text-zinc-100 truncate">
            {snap.cpuModel ?? '—'}
          </div>
          <div className="text-[11.5px] text-zinc-500 font-mono">
            {snap.cpuCores != null ? t('cpu_cores', { count: snap.cpuCores }) : '—'}
            {snap.cpuMHz != null ? ` · ${t('cpu_mhz', { mhz: Math.round(snap.cpuMHz) })}` : ''}
            {snap.cpuPct != null ? ` · ${t('cpu_pct_used', { pct: snap.cpuPct.toFixed(1) })}` : ''}
          </div>
          {/* Load average não existe no Windows — a grade some. */}
          {!isWindows && (
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ['1m', snap.loadAvg1],
                ['5m', snap.loadAvg5],
                ['15m', snap.loadAvg15],
              ] as const
            ).map(([l, v]) => (
              <div key={l}>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">{l}</div>
                <div className="font-mono text-[16px] tabnum text-zinc-100">
                  {v != null ? v.toFixed(2) : '—'}
                </div>
              </div>
            ))}
          </div>
          )}
        </Card>

        {/* RAM + Swap */}
        <Card className={`col-span-12 md:col-span-6 ${mainDisk ? 'lg:col-span-3' : 'lg:col-span-4'} p-4`}>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('memory_title')}</div>
          <div className="mt-2 flex items-baseline gap-2">
            <div className="text-[22px] font-semibold tabnum">{ramPct != null ? `${ramPct}%` : '—'}</div>
            <div className="text-[11.5px] text-zinc-500 font-mono">
              {fmtKB(snap.ramUsedKB)} / {fmtKB(snap.ramTotalKB)}
            </div>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-white/[.06] overflow-hidden">
            <div
              className={`h-full rounded-full ${
                (ramPct ?? 0) > 90 ? 'bg-rose-400' : (ramPct ?? 0) > 75 ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${Math.min(100, ramPct ?? 0)}%` }}
            />
          </div>
          <div className="mt-3 text-[11.5px] text-zinc-500 font-mono space-y-1">
            <div>{t('memory_cache', { value: fmtKB(snap.ramCachedKB) })}</div>
            <div>
              {t('memory_swap', { used: fmtKB(snap.swapUsedKB), total: fmtKB(snap.swapTotalKB) })}
              {swapPct != null ? ` ${t('memory_swap_pct', { pct: swapPct })}` : ''}
            </div>
          </div>
        </Card>

        {/* Disco — filesystem principal (root ou maior). Independe de painel,
            aparece sempre que o agent reportou ao menos 1 filesystem. */}
        {mainDisk && (
          <Card className="col-span-12 md:col-span-6 lg:col-span-3 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('disk_title')}</div>
            <div className="mt-2 flex items-baseline gap-2">
              <div className="text-[22px] font-semibold tabnum">
                {diskPct != null ? `${diskPct}%` : '—'}
              </div>
              <div className="text-[11.5px] text-zinc-500 font-mono truncate">
                {fmtKB(mainDisk.usedKB)} / {fmtKB(mainDisk.totalKB)}
              </div>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-white/[.06] overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  (diskPct ?? 0) > 90
                    ? 'bg-rose-400'
                    : (diskPct ?? 0) > 75
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.min(100, diskPct ?? 0)}%` }}
              />
            </div>
            <div className="mt-3 text-[11.5px] text-zinc-500 font-mono space-y-1">
              <div className="truncate">
                {t('disk_mount')} <span className="text-zinc-300">{mainDisk.mount}</span>
              </div>
              <div>
                {t('disk_fs')} <span className="text-zinc-300">{mainDisk.fs}</span>
                {snap.filesystems.length > 1 && (
                  <span className="text-zinc-500"> · {t('disk_more_others', { count: snap.filesystems.length - 1 })}</span>
                )}
              </div>
            </div>

            {/* Aviso quando OUTRAS partições (≠ main) estão em risco. Sem
                esse sinal o card pode enganar o user — ele vê o `/` verde
                e não percebe que `/home` está prestes a encher. */}
            {worstOther && (
              <div
                className={`mt-3 rounded-md border px-2.5 py-1.5 text-[11.5px] ${
                  otherDiskPartitions.crit.length > 0
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                <div className="font-medium">
                  {otherDiskPartitions.crit.length > 0
                    ? t('disk_other_crit', { count: otherDiskPartitions.crit.length })
                    : t('disk_other_warn', { count: otherDiskPartitions.warn.length })}
                </div>
                <div className="font-mono text-[11px] mt-0.5 truncate">
                  {t('disk_other_detail', {
                    mount: worstOther.mount,
                    pct: worstOther.pct,
                  })}
                </div>
              </div>
            )}
          </Card>
        )}

        {/* Sistema + Rede */}
        <Card className={`col-span-12 md:col-span-6 ${mainDisk ? 'lg:col-span-3' : 'lg:col-span-4'} p-4`}>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('system_title')}</div>
          <div className="mt-2 space-y-1.5 text-[12px] font-mono">
            <Row k={t('system_row_os')} v={<span className="text-zinc-200 truncate">{snap.osRelease ?? '—'}</span>} />
            <Row
              k={t(isWindows ? 'system_row_build' : 'system_row_kernel')}
              v={<span className="text-zinc-200">{snap.kernel ?? win?.build ?? '—'}</span>}
            />
            {isWindows && win?.edition && (
              <Row
                k={t('system_row_edition')}
                v={
                  <span className="text-zinc-200 truncate">
                    {win.edition}
                    {win.installType ? ` · ${win.installType}` : ''}
                  </span>
                }
              />
            )}
            {isWindows && win?.domain && (
              <Row
                k={t(win.partOfDomain ? 'system_row_domain' : 'system_row_workgroup')}
                v={<span className="text-zinc-200 truncate">{win.domain}</span>}
              />
            )}
            {isWindows && win?.psVersion && (
              <Row k={t('system_row_powershell')} v={<span className="text-zinc-200">{win.psVersion}</span>} />
            )}
            <Row k={t('system_row_uptime')} v={<span className="text-zinc-200">{fmtUptime(snap.uptimeSec)}</span>} />
            <Row
              k={t('system_row_ping')}
              v={
                <span className="text-zinc-200">
                  {snap.pingLatencyMs != null
                    ? t('system_row_ping_value', { ms: snap.pingLatencyMs.toFixed(1) })
                    : '—'}
                </span>
              }
            />
            <Row k={t('system_row_connections')} v={<span className="text-zinc-200">{snap.connCount ?? '—'}</span>} />
            {!isWindows && (
              <Row k={t('system_row_ssh')} v={<span className="text-zinc-200">{snap.sshSessions ?? '—'}</span>} />
            )}
            {!isWindows && (
              <Row
                k={t('system_row_fd')}
                v={
                  <span className="text-zinc-200">
                    {snap.fdUsed ?? '—'}
                    {snap.fdMax ? ` / ${snap.fdMax}` : ''}
                  </span>
                }
              />
            )}
          </div>
        </Card>

        {/* Sessões ativas (who) — mostradas quando há alguém logado. */}
        {snap.activeSessions && snap.activeSessions.length > 0 && (
          <Card className="col-span-12 lg:col-span-6 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">
              {t('sessions_title')}{' '}
              <span className="text-zinc-600">({snap.activeSessions.length})</span>
            </div>
            <div className="mt-2 space-y-1.5">
              {snap.activeSessions.map((s, i) => (
                <div
                  key={`${s.user}-${s.tty}-${i}`}
                  className="flex items-center justify-between gap-3 text-[12px] font-mono"
                >
                  <span className="text-zinc-100 truncate">
                    {s.user}
                    <span className="text-zinc-500"> @ {s.from || t('sessions_local')}</span>
                  </span>
                  <span className="text-zinc-500 text-[11px] whitespace-nowrap">
                    {s.tty}
                    {s.loginAt ? ` · ${fmtDateTime(s.loginAt)}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Inventário do painel (quando há) */}
        {hasPanelData && (
          <Card className="col-span-12 lg:col-span-6 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">
              {panelLabel}
            </div>
            <div className="mt-2 space-y-1.5 text-[12px] font-mono">
              <Row
                k={t('panel_row_accounts')}
                v={<span className="text-zinc-200">{snap.accountsTotal ?? '—'}</span>}
              />
              <Row
                k={t('panel_row_disk')}
                v={<span className="text-zinc-200">{t('panel_disk_unit', { value: totalDiskGB })}</span>}
              />
              <Row k={t('panel_row_ips')} v={<span className="text-zinc-200">{snap.ips.length}</span>} />
              <Row k={t('panel_row_php')} v={<span className="text-zinc-200">{snap.phpVersions.length}</span>} />
              {snap.cpanelFeaturesCount != null && (
                <Row
                  k={t('panel_row_features')}
                  v={<span className="text-zinc-200">{snap.cpanelFeaturesCount}</span>}
                />
              )}
            </div>
          </Card>
        )}

        {/* Serviços (quando há) */}
        {services.length > 0 && (
          <Card className={`col-span-12 ${hasPanelData ? 'lg:col-span-6' : 'lg:col-span-12'} p-4`}>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">{t('services_title')}</div>
            <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">{t('services_running')}</div>
                <div className="font-mono text-[20px] tabnum text-emerald-400">{running}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">{t('services_installed')}</div>
                <div className="font-mono text-[20px] tabnum text-zinc-200">{installed}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">{t('services_stopped')}</div>
                <div
                  className={`font-mono text-[20px] tabnum ${
                    issues > 0 ? 'text-amber-400' : 'text-zinc-200'
                  }`}
                >
                  {issues}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">{t('services_monitored')}</div>
                <div className="font-mono text-[20px] tabnum text-zinc-200">{monitored}</div>
              </div>
            </div>
          </Card>
        )}
      </div>

      {/* ── Tabelas: cada uma só aparece se tiver dado ─────────────────── */}

      {isWindows && hasAgent && <WindowsInventoryCard serverId={dto.id} />}

      {snap.filesystems.length > 0 && (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 flex items-center border-b hairline">
            <h2 className="text-[14px] font-medium">{t('filesystems_title')}</h2>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {[
                  t('filesystems_table.mount'),
                  t('filesystems_table.fs'),
                  t('filesystems_table.total'),
                  t('filesystems_table.used'),
                  t('filesystems_table.pct_used'),
                  t('filesystems_table.inodes'),
                  t('filesystems_table.pct_inodes'),
                ].map((h, idx) => (
                  <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snap.filesystems.map((f) => {
                const pct = f.totalKB > 0 ? Math.round((f.usedKB / f.totalKB) * 100) : 0;
                const inodePct =
                  f.inodesTotal && f.inodesUsed != null && f.inodesTotal > 0
                    ? Math.round((f.inodesUsed / f.inodesTotal) * 100)
                    : null;
                const tone = pct > 90 ? 'text-rose-400' : pct > 75 ? 'text-amber-400' : 'text-emerald-400';
                return (
                  <tr key={f.mount} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono text-zinc-100">{f.mount}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400">{f.fs}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{fmtKB(f.totalKB)}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{fmtKB(f.usedKB)}</td>
                    <td className="px-3 py-1.5 font-mono tabnum">
                      <span className={tone}>{pct}%</span>
                    </td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                      {f.inodesUsed ?? '—'}
                      {f.inodesTotal ? ` / ${f.inodesTotal}` : ''}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                      {inodePct != null ? `${inodePct}%` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {/* Detalhes técnicos — colapsados por default. São úteis em troubleshoot
          mas poluem o overview de uso diário. */}
      {(snap.processes.length > 0 ||
        snap.interfaces.length > 0 ||
        snap.diskstats.length > 0 ||
        snap.mdadm.length > 0) && (
        <details className="group">
          <summary className="cursor-pointer select-none text-[12.5px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1.5 font-mono">
            <span className="inline-block transition-transform group-open:rotate-90">▸</span>
            {t('tech_details')}
            <span className="text-zinc-600">
              · {t('tech_details_procs', { count: snap.processes.length })}
              {' · '}{t('tech_details_ifaces', { count: snap.interfaces.length })}
              {' · '}{t('tech_details_disks', { count: snap.diskstats.length })}
              {snap.mdadm.length > 0 && ' · ' + t('tech_details_raid', { count: snap.mdadm.length })}
            </span>
          </summary>
          <div className="mt-3 space-y-4">
            {snap.processes.length > 0 && (
              <Card className="overflow-hidden">
                <div className="px-4 h-11 flex items-center border-b hairline">
                  <h2 className="text-[14px] font-medium">{t('top_procs_title')}</h2>
                </div>
                <table className="w-full text-[12.5px]">
                  <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                    <tr>
                      {[
                        t('procs_table.pid'),
                        t('procs_table.user'),
                        t('procs_table.cpu'),
                        t('procs_table.mem'),
                        t('procs_table.rss'),
                        t('procs_table.cmd'),
                      ].map((h, idx) => (
                        <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {snap.processes.map((p) => (
                      <tr key={p.pid} className="border-b hairline last:border-b-0">
                        <td className="px-3 py-1.5 font-mono text-zinc-200 tabnum">{p.pid}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-400">{p.user}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{p.cpuPct.toFixed(1)}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">{p.memPct.toFixed(1)}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">{fmtKB(p.rssKB)}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-200 truncate max-w-md">{p.cmd}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}

            {snap.interfaces.length > 0 && (
              <Card className="overflow-hidden">
                <div className="px-4 h-11 flex items-center border-b hairline">
                  <h2 className="text-[14px] font-medium">{t('ifaces_title')}</h2>
                </div>
                <table className="w-full text-[12.5px]">
                  <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                    <tr>
                      {[t('ifaces_table.iface'), t('ifaces_table.rx'), t('ifaces_table.tx')].map((h, idx) => (
                        <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {snap.interfaces.map((i) => (
                      <tr key={i.name} className="border-b hairline last:border-b-0">
                        <td className="px-3 py-1.5 font-mono text-zinc-200">{i.name}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                          {(i.rxBytes / 1024 / 1024 / 1024).toFixed(2)} GB
                        </td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                          {(i.txBytes / 1024 / 1024 / 1024).toFixed(2)} GB
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}

            {snap.diskstats.length > 0 && (
              <Card className="overflow-hidden">
                <div className="px-4 h-11 flex items-center border-b hairline">
                  <h2 className="text-[14px] font-medium">{t('diskstats_title')}</h2>
                </div>
                <table className="w-full text-[12.5px]">
                  <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                    <tr>
                      {[
                        t('diskstats_table.device'),
                        t('diskstats_table.reads'),
                        t('diskstats_table.writes'),
                        t('diskstats_table.sectors_read'),
                        t('diskstats_table.sectors_written'),
                      ].map((h, idx) => (
                        <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {snap.diskstats.map((d) => (
                      <tr key={d.device} className="border-b hairline last:border-b-0">
                        <td className="px-3 py-1.5 font-mono text-zinc-200">{d.device}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                          {fmtNumber(d.readsCompleted)}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300 tabnum">
                          {fmtNumber(d.writesCompleted)}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                          {fmtNumber(d.sectorsRead)}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-zinc-400 tabnum">
                          {fmtNumber(d.sectorsWritten)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}

            {snap.mdadm.length > 0 && (
              <Card className="overflow-hidden">
                <div className="px-4 h-11 flex items-center border-b hairline">
                  <h2 className="text-[14px] font-medium">{t('raid_title')}</h2>
                </div>
                <table className="w-full text-[12.5px]">
                  <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                    <tr>
                      {[
                        t('raid_table.array'),
                        t('raid_table.level'),
                        t('raid_table.state'),
                        t('raid_table.members'),
                      ].map((h, idx) => (
                        <th key={idx} className="text-left font-medium px-3 py-2 border-b hairline">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {snap.mdadm.map((m) => (
                      <tr key={m.name} className="border-b hairline last:border-b-0">
                        <td className="px-3 py-1.5 font-mono text-zinc-200">{m.name}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300">{m.level ?? '—'}</td>
                        <td className="px-3 py-1.5 font-mono text-zinc-300">{m.state}</td>
                        <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
                          {m.members.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
