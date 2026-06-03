// ActivityDetailScreen — página dedicada de uma atividade.
//
// Mostra o evento como protagonista (título, severidade, idade, link pro
// servidor) e renderiza um bloco de contexto **específico ao tipo** logo
// abaixo, via ActivityContext (mesmo arquivo).
//
// Por ruleId (quando kind=alert_opened/resolved):
//   • load_high               → top processos por CPU + load avg
//   • ram_high                → top processos por memória + uso atual
//   • disk_critical/disk_high → tabela de filesystems
//   • reboot_required         → pacotes pendentes + comando reboot
//   • agent_offline           → quando foi visto pela última vez + comando pra debug
//   • security_fail/warn      → embute o checklist do servidor (ServerSecurityTab)
// Por kind:
//   • root_login              → detalhes da sessão + IP + comando pra revogar
//   • cpanel_update_available → CpanelUpdateActivityCard (fluxo upcp)
//   • snapshot_first          → resumo do snapshot inicial
//   • agent_online            → quanto tempo ficou offline + último gap
//
// Quando não temos um renderer específico, mostra o `dataJson` cru
// num bloco mono (debug-friendly + serve de cobertura).
//
// Extraído de pages/Dashboard.tsx no slice #15. Sem mudanças de comportamento.

import { useEffect, useState } from 'react';
import type { ActivityDTO, ServerDTO } from '@repo/types';
import { I } from '@/components/icons';
import { Btn, Card, StatusDot } from '@/components/ui';
import { Modal } from '@/components/Modal';
import { ServerSecurityTab } from '@/features/server-detail/tabs/ServerSecurityTab';
import { SecurityFixTerminalModal } from '@/features/server-detail/SecurityFixTerminalModal';
import { UtilBar } from '@/features/home/UtilBar';
import { formatAge, useNowTick } from '@/hooks/useServers';
import { api } from '@/lib/api';
import { fmtUptime } from '@/lib/format';

export function ActivityDetailScreen({
  activityId,
  servers,
  onOpenServer,
  onBack,
}: {
  activityId: string;
  servers: ServerDTO[];
  onOpenServer: (dto: ServerDTO) => void;
  onBack: () => void;
}) {
  const [activity, setActivity] = useState<ActivityDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const now = useNowTick();

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .getActivity(activityId)
      .then((a) => setActivity(a))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [activityId]);

  if (loading) {
    return <div className="p-5 text-zinc-500 font-mono text-[12.5px]">carregando…</div>;
  }
  if (error || !activity) {
    return (
      <div className="p-5 max-w-2xl mx-auto w-full space-y-3">
        <Btn variant="ghost" size="sm" onClick={onBack}>
          <I.ChevronL size={12} /> voltar
        </Btn>
        <Card className="p-6 text-center">
          <div className="text-[14px] text-zinc-200 mb-1">atividade não encontrada</div>
          <p className="text-[12.5px] text-zinc-500">
            ela pode ter sido removida pelo job de purge ou o id é inválido.
          </p>
          {error && (
            <div className="mt-3 text-[12px] text-rose-300 font-mono">{error}</div>
          )}
        </Card>
      </div>
    );
  }

  const occurredMs = new Date(activity.occurredAt).getTime();
  const srv = servers.find((s) => s.id === activity.serverId) ?? null;
  const sevClass =
    activity.severity === 'crit'
      ? 'border-rose-500/30 bg-rose-500/10'
      : activity.severity === 'warn'
        ? 'border-amber-500/30 bg-amber-500/10'
        : activity.severity === 'ok'
          ? 'border-emerald-500/30 bg-emerald-500/10'
          : 'border-zinc-500/30 bg-white/[.03]';
  const sevLabel =
    activity.severity === 'crit'
      ? 'crítico'
      : activity.severity === 'warn'
        ? 'aviso'
        : activity.severity === 'ok'
          ? 'ok'
          : 'info';
  const ruleId = typeof activity.data?.ruleId === 'string' ? activity.data.ruleId : null;

  return (
    <div className="p-5 max-w-4xl mx-auto w-full space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <Btn variant="ghost" size="sm" onClick={onBack}>
          <I.ChevronL size={12} /> voltar
        </Btn>
        {srv && (
          <Btn variant="outline" size="sm" onClick={() => onOpenServer(srv)}>
            <I.Server size={12} /> abrir servidor
          </Btn>
        )}
      </div>

      {/* Header da atividade */}
      <Card className={`p-5 border ${sevClass}`}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0">
            <StatusDot
              kind={
                activity.severity === 'crit'
                  ? 'crit'
                  : activity.severity === 'warn'
                    ? 'warn'
                    : activity.severity === 'ok'
                      ? 'ok'
                      : 'na'
              }
              size={10}
            />
            <div className="min-w-0">
              <h1 className="text-[18px] font-medium tracking-tight leading-tight">
                {activity.title}
              </h1>
              {activity.detail && (
                <p className="text-[13px] text-zinc-400 mt-1">{activity.detail}</p>
              )}
              <div className="text-[11.5px] font-mono text-zinc-500 mt-2 flex items-center gap-2 flex-wrap">
                <span className="px-1.5 py-0.5 rounded border hairline text-zinc-300">
                  {sevLabel}
                </span>
                <span>·</span>
                <span>{activity.kind}{ruleId ? ` · ${ruleId}` : ''}</span>
                <span>·</span>
                <span>há {formatAge(occurredMs, now)}</span>
                <span>·</span>
                <span>
                  {new Date(activity.occurredAt).toLocaleString('pt-BR')}
                </span>
              </div>
            </div>
          </div>
        </div>
        {srv && (
          <div className="mt-3 pt-3 border-t hairline flex items-center gap-2 text-[12.5px]">
            <I.Server size={12} className="text-zinc-500" />
            <span className="text-zinc-500">no servidor</span>
            <button
              type="button"
              onClick={() => onOpenServer(srv)}
              className="font-mono text-zinc-200 hover:text-[color:var(--accent)] inline-flex items-center gap-1"
            >
              {srv.label} <I.ArrowR size={11} />
            </button>
            <span className="text-zinc-500 font-mono text-[11.5px]">
              ({srv.hostname}{srv.port ? `:${srv.port}` : ''})
            </span>
          </div>
        )}
      </Card>

      {/* Conteúdo contextual */}
      <ActivityContext activity={activity} server={srv} />
    </div>
  );
}

/**
 * Renderiza o bloco contextual da atividade — varia por `kind` + `ruleId`.
 * Componente separado pra deixar o ramo grande fora do header e mais
 * fácil de estender com novos kinds.
 */
function ActivityContext({
  activity,
  server,
}: {
  activity: ActivityDTO;
  server: ServerDTO | null;
}) {
  if (!server) {
    return (
      <Card className="p-5 text-[12.5px] text-zinc-500">
        Servidor relacionado foi excluído. Sem contexto pra mostrar.
      </Card>
    );
  }
  const snap = server.latestSnapshot;
  const ruleId =
    typeof activity.data?.ruleId === 'string' ? activity.data.ruleId : null;

  // ── alert_opened / alert_resolved ──────────────────────────────────────
  if (activity.kind === 'alert_opened' || activity.kind === 'alert_resolved') {
    if (ruleId === 'load_high') {
      const procs = (snap?.processes ?? [])
        .slice()
        .sort((a, b) => b.cpuPct - a.cpuPct)
        .slice(0, 15);
      return (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">Top processos por CPU agora</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              load 1m/5m/15m:{' '}
              <span className="text-zinc-300">
                {snap?.loadAvg1?.toFixed(2) ?? '—'} ·{' '}
                {snap?.loadAvg5?.toFixed(2) ?? '—'} ·{' '}
                {snap?.loadAvg15?.toFixed(2) ?? '—'}
              </span>
              {snap?.cpuCores != null && (
                <>
                  {' '}· <span className="text-zinc-400">{snap.cpuCores} cores</span>
                </>
              )}
            </span>
          </div>
          {procs.length === 0 ? (
            <div className="p-5 text-[12.5px] text-zinc-500 text-center">
              sem snapshot de processos disponível
            </div>
          ) : (
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                <tr>
                  {['PID', 'USER', 'CPU%', 'MEM%', 'RSS', 'COMANDO'].map((h) => (
                    <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {procs.map((p) => (
                  <tr key={p.pid} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-300">{p.pid}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400">{p.user}</td>
                    <td
                      className={`px-3 py-1.5 font-mono tabnum ${
                        p.cpuPct >= 50 ? 'text-rose-300' : p.cpuPct >= 20 ? 'text-amber-300' : 'text-zinc-300'
                      }`}
                    >
                      {p.cpuPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {p.memPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(p.rssKB / 1024).toFixed(0)} MB
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400 truncate max-w-[480px]">
                      {p.cmd}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      );
    }

    if (ruleId === 'ram_high') {
      const procs = (snap?.processes ?? [])
        .slice()
        .sort((a, b) => b.memPct - a.memPct)
        .slice(0, 15);
      const ramPct =
        snap?.ramTotalKB && snap?.ramUsedKB != null && snap.ramTotalKB > 0
          ? (snap.ramUsedKB / snap.ramTotalKB) * 100
          : null;
      return (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">Top processos por memória</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              uso atual: <span className="text-zinc-300">{ramPct?.toFixed(0) ?? '—'}%</span>
              {snap?.ramUsedKB != null && snap?.ramTotalKB != null && (
                <>
                  {' '}({(snap.ramUsedKB / 1024 / 1024).toFixed(1)} /{' '}
                  {(snap.ramTotalKB / 1024 / 1024).toFixed(1)} GB)
                </>
              )}
            </span>
          </div>
          {procs.length === 0 ? (
            <div className="p-5 text-[12.5px] text-zinc-500 text-center">
              sem snapshot de processos disponível
            </div>
          ) : (
            <table className="w-full text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
                <tr>
                  {['PID', 'USER', 'MEM%', 'RSS', 'CPU%', 'COMANDO'].map((h) => (
                    <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {procs.map((p) => (
                  <tr key={p.pid} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-300">{p.pid}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-400">{p.user}</td>
                    <td
                      className={`px-3 py-1.5 font-mono tabnum ${
                        p.memPct >= 30 ? 'text-rose-300' : p.memPct >= 10 ? 'text-amber-300' : 'text-zinc-300'
                      }`}
                    >
                      {p.memPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(p.rssKB / 1024).toFixed(0)} MB
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {p.cpuPct.toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-400 truncate max-w-[480px]">
                      {p.cmd}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      );
    }

    if (ruleId === 'disk_critical' || ruleId === 'disk_high') {
      const fs = (snap?.filesystems ?? []).slice().sort((a, b) => {
        const aP = a.totalKB ? a.usedKB / a.totalKB : 0;
        const bP = b.totalKB ? b.usedKB / b.totalKB : 0;
        return bP - aP;
      });
      return (
        <Card className="overflow-hidden">
          <div className="px-4 h-11 border-b hairline flex items-center justify-between">
            <h2 className="text-[14px] font-medium">Filesystems do servidor</h2>
            <span className="text-[11.5px] font-mono text-zinc-500">
              {fs.length} montados
            </span>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
              <tr>
                {['Mount', 'FS', 'Usado', 'Total', 'Uso'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 border-b hairline">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fs.map((f) => {
                const pct = f.totalKB ? (f.usedKB / f.totalKB) * 100 : 0;
                return (
                  <tr key={f.mount} className="border-b hairline last:border-b-0">
                    <td className="px-3 py-1.5 font-mono text-zinc-300">{f.mount}</td>
                    <td className="px-3 py-1.5 font-mono text-zinc-500">{f.fs}</td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(f.usedKB / 1024 / 1024).toFixed(1)} GB
                    </td>
                    <td className="px-3 py-1.5 font-mono tabnum text-zinc-400">
                      {(f.totalKB / 1024 / 1024).toFixed(1)} GB
                    </td>
                    <td className="px-3 py-1.5 w-32">
                      <UtilBar pct={pct} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      );
    }

    if (ruleId === 'reboot_required') {
      const pkgs = snap?.rebootRequiredPkgs ?? [];
      return (
        <Card className="p-5 space-y-3">
          <h2 className="text-[14px] font-medium">Reboot pendente</h2>
          <div className="text-[13px] text-zinc-300 leading-relaxed">
            Uma atualização foi aplicada e está aguardando reinício pra ser ativada
            (geralmente kernel, glibc ou OpenSSL). Enquanto o servidor não for
            reiniciado, ele continua usando a versão antiga em memória — inclusive
            patches de segurança.
          </div>
          {pkgs.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1.5">
                Pacotes que pediram reboot ({pkgs.length})
              </div>
              <div className="rounded-md border hairline bg-white/[.02] px-3 py-2 max-h-48 overflow-auto">
                {pkgs.map((p) => (
                  <div key={p} className="font-mono text-[12px] text-zinc-300 py-0.5">
                    {p}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="text-[12.5px] text-zinc-400 leading-relaxed">
            Pra aplicar em janela de manutenção, no servidor:
          </div>
          <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
            sudo reboot
          </pre>
          <div className="text-[11.5px] text-zinc-500">
            Uptime atual:{' '}
            <span className="font-mono text-zinc-300">
              {snap?.uptimeSec != null ? fmtUptime(snap.uptimeSec) : '—'}
            </span>
          </div>
        </Card>
      );
    }
    if (ruleId === 'agent_offline') {
      return (
        <Card className="p-5 space-y-3">
          <h2 className="text-[14px] font-medium">Status do agent</h2>
          <div className="text-[13px] text-zinc-300 leading-relaxed">
            O agent parou de enviar heartbeat. Último contato:{' '}
            <span className="font-mono text-zinc-200">
              {server.agent.lastSeenAt
                ? new Date(server.agent.lastSeenAt).toLocaleString('pt-BR')
                : 'nunca'}
            </span>{' '}
            ({server.agent.version ?? 'versão desconhecida'}).
          </div>
          <div className="text-[12.5px] text-zinc-400 leading-relaxed">
            Acesse o servidor por SSH e veja se o timer do systemd está ativo:
          </div>
          <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
            sudo systemctl status scenter-tick.timer scenter-worker.service
          </pre>
        </Card>
      );
    }

    if (ruleId === 'security_fail' || ruleId === 'security_warn') {
      return <ServerSecurityTab serverId={server.id} osRelease={snap?.osRelease ?? null} />;
    }

    // Fallback genérico pra alertas sem renderer dedicado
    return (
      <Card className="p-5 space-y-2">
        <div className="text-[13px] text-zinc-300">
          {activity.detail ?? 'Sem contexto adicional registrado.'}
        </div>
        <div className="text-[11.5px] font-mono text-zinc-500">
          rule: {ruleId ?? '(sem id)'} · severidade {String(activity.data?.severity ?? '?')}
        </div>
      </Card>
    );
  }

  // ── root_login ─────────────────────────────────────────────────────────
  if (activity.kind === 'root_login') {
    const at = String(activity.data?.at ?? activity.occurredAt);
    const via = String(activity.data?.via ?? '?');
    const from = String(activity.data?.from ?? '');
    const status = String(activity.data?.status ?? '?');
    return (
      <Card className="p-5 space-y-3">
        <h2 className="text-[14px] font-medium">Detalhes do login</h2>
        <table className="text-[13px]">
          <tbody className="[&>tr>td]:py-1 [&>tr>td:first-child]:text-zinc-500 [&>tr>td:first-child]:pr-4">
            <tr>
              <td>Quando</td>
              <td className="font-mono text-zinc-200">
                {new Date(at).toLocaleString('pt-BR')}
              </td>
            </tr>
            <tr>
              <td>Canal</td>
              <td className="font-mono text-zinc-200">{via}</td>
            </tr>
            <tr>
              <td>Origem</td>
              <td className="font-mono text-zinc-200">{from || '(local)'}</td>
            </tr>
            <tr>
              <td>Status</td>
              <td className="font-mono text-zinc-200">{status}</td>
            </tr>
          </tbody>
        </table>
        <div className="text-[12px] text-zinc-500 pt-2 border-t hairline">
          Se não foi você, no servidor:
        </div>
        <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
          {`# encerra sessões ativas do root
sudo who -u  &&  sudo pkill -KILL -u root --signal HUP
# revisa o auth.log
sudo journalctl -u sshd --since "1 hour ago"`}
        </pre>
      </Card>
    );
  }

  // ── cpanel_update_available ────────────────────────────────────────────
  if (activity.kind === 'cpanel_update_available') {
    return <CpanelUpdateActivityCard activity={activity} server={server} />;
  }

  // ── snapshot_first / agent_online ──────────────────────────────────────
  if (activity.kind === 'snapshot_first' || activity.kind === 'agent_online') {
    return (
      <Card className="p-5 space-y-2 text-[13px] text-zinc-300">
        <p>
          {activity.kind === 'snapshot_first'
            ? 'Esta foi a primeira coleta enviada por este servidor depois do agent ser instalado.'
            : 'O agent voltou a reportar depois de um período offline.'}
        </p>
        {activity.detail && <p className="text-zinc-500 text-[12.5px]">{activity.detail}</p>}
        <p className="text-[12px] text-zinc-500 pt-2 border-t hairline">
          Sem ação necessária — informativo.
        </p>
      </Card>
    );
  }

  // ── Fallback: data cru ─────────────────────────────────────────────────
  return (
    <Card className="p-5 space-y-2">
      <div className="text-[14px] text-zinc-300 mb-1">payload bruto</div>
      <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
        {JSON.stringify(activity.data ?? {}, null, 2)}
      </pre>
    </Card>
  );
}

/**
 * Card de contexto pra atividade `cpanel_update_available`. Mostra
 * current → latest e oferece botão "Aplicar upgrade pelo sCenter" que
 * enfileira a tool `cpanel_upgrade` no agent e abre o terminal modal.
 *
 * O upcp é tocado com `--force` (mesmo flag que sysadmin usa quando roda
 * manual em janela de manutenção atrasada). 15-60 min típico; timeout
 * duro de 2h no agent.
 */
function CpanelUpdateActivityCard({
  activity,
  server,
}: {
  activity: ActivityDTO;
  server: ServerDTO;
}) {
  const snap = server.latestSnapshot;
  const current =
    typeof activity.data?.currentVersion === 'string'
      ? (activity.data.currentVersion as string)
      : snap?.cpanelVersion ?? null;
  const latest =
    typeof activity.data?.latestVersion === 'string'
      ? (activity.data.latestVersion as string)
      : snap?.latestCpanelVersion ?? null;

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<number | null>(null);
  const agentOnline = server.agent.online;
  // Só faz sentido oferecer o botão se o servidor ainda tem patch nova
  // pendente. Quando o user atualiza, o snapshot zera `latestCpanelVersion`
  // mas a atividade histórica ainda mostra o card (sem botão).
  const stillOutdated = !!snap?.latestCpanelVersion;

  async function enqueue() {
    setError(null);
    setBusy(true);
    try {
      const t = await api.enqueueTask(server.id, { tool: 'cpanel_upgrade' });
      setTaskId(t.id);
      setConfirmOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="overflow-hidden">
        <div className="px-4 h-11 border-b hairline flex items-center justify-between">
          <h2 className="text-[14px] font-medium">Nova versão do cPanel</h2>
          {latest && current && (
            <span className="text-[11.5px] font-mono text-zinc-400">
              <span className="text-zinc-300">{current}</span>
              <span className="text-zinc-500 mx-1.5">→</span>
              <span className="text-amber-300">{latest}</span>
            </span>
          )}
        </div>
        <div className="p-5 space-y-4 text-[13px] text-zinc-300">
          <p>
            Uma nova versão patch foi publicada pelo cPanel dentro do mesmo major do que está
            instalado. Esse tipo de upgrade é seguro (fixes/seg) — diferente de mudar de major,
            que envolve troca de tier (LTS/CURRENT/STABLE).
          </p>

          {stillOutdated && (
            <div className="rounded-md border hairline bg-white/[.02] p-3">
              <div className="text-[12.5px] text-zinc-200 font-medium mb-1.5">
                Aplicar pelo sCenter
              </div>
              <p className="text-[12px] text-zinc-400 mb-2.5">
                O agent vai rodar <span className="font-mono">/scripts/upcp --force</span>{' '}
                diretamente no servidor. Você acompanha a saída ao vivo no terminal.
                Processo leva tipicamente 15–60 min — pode fechar a janela depois de iniciar.
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <Btn
                  size="sm"
                  variant="primary"
                  disabled={!agentOnline || busy}
                  onClick={() => setConfirmOpen(true)}
                >
                  <I.Refresh size={12} /> Aplicar upgrade pelo sCenter
                </Btn>
                {!agentOnline && (
                  <span className="text-[11.5px] text-amber-300">
                    agent offline — não dá pra disparar agora
                  </span>
                )}
              </div>
            </div>
          )}

          <div>
            <div className="text-[12px] text-zinc-500 mb-1.5">ou aplicar manualmente via shell</div>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`sudo /scripts/upcp --force`}
            </pre>
            <div className="text-[12px] text-zinc-500 mt-2 mb-1.5">ou pelo WHM</div>
            <pre className="rounded-md border hairline bg-[#070709] p-3 text-[12px] font-mono text-zinc-200 overflow-x-auto">
{`WHM > Home > cPanel > Upgrade to Latest Version`}
            </pre>
          </div>

          <p className="text-[12px] text-zinc-500 pt-2 border-t hairline">
            O alerta fecha sozinho assim que o agent reportar a nova versão.
          </p>
        </div>
      </Card>

      {confirmOpen && (
        <Modal onClose={() => !busy && setConfirmOpen(false)} title="Confirmar upgrade do cPanel">
          <div className="space-y-3 text-[13px] text-zinc-300">
            <p>
              O agent vai executar <span className="font-mono">/scripts/upcp --force</span> em{' '}
              <span className="font-mono text-zinc-200">{server.label}</span>.
            </p>
            <ul className="list-disc list-inside text-[12.5px] text-zinc-400 space-y-1">
              <li>Processo leva 15–60 min e reinicia serviços do cPanel durante o upgrade.</li>
              <li>Webmail, WHM e Email podem ficar indisponíveis por alguns segundos a minutos.</li>
              <li>É recomendado rodar em janela de manutenção.</li>
            </ul>
            {error && (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
                {error}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <Btn variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmOpen(false)}>
                Cancelar
              </Btn>
              <Btn variant="primary" size="sm" disabled={busy} onClick={enqueue}>
                {busy ? 'Enfileirando…' : 'Sim, aplicar agora'}
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {taskId != null && (
        <SecurityFixTerminalModal
          serverId={server.id}
          taskId={taskId}
          title={`Upgrade do cPanel: ${current ?? '?'} → ${latest ?? '?'}`}
          onClose={() => setTaskId(null)}
        />
      )}
    </>
  );
}
