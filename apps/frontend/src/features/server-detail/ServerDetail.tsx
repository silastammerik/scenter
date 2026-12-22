/**
 * Orquestrador da tela de detalhe de servidor — header com badges/ações,
 * dispatch das 13 tabs e modais (install agent, edit, delete, WHM creds,
 * confirmação de upgrade do cPanel + terminal modal de acompanhamento).
 *
 * Polling em background detecta upgrade do cPanel rodando — depois de
 * fechar o terminal, um banner clicável fica visível pra reabrir o log.
 */

import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { ProxyTestResult, ServerDTO } from '@repo/types';
import { api } from '@/lib/api';
import { Badge, Btn, Card, StatusDot, Tabs, type TabSpec } from '@/components/ui';
import { I } from '@/components/icons';
import { PanelLogo } from '@/components/PanelLogo';
import { Modal } from '@/components/Modal';
import { FeatureGate, FeatureLocked, UpgradeBadge } from '@/components/FeatureGate';
import { useEntitlements } from '@/lib/EntitlementsContext';
import { dtoToDisplay } from '@/lib/displayServer';
import { formatAge, useNowTick } from '@/hooks/useServers';
// Tabs
import { ServerOverviewTab } from '@/features/server-detail/tabs/ServerOverviewTab';
import { ServerChartsTab } from '@/features/server-detail/tabs/ServerChartsTab';
import { ServerSecurityTab } from '@/features/server-detail/tabs/ServerSecurityTab';
import { ServerUpdatesTab } from '@/features/server-detail/tabs/ServerUpdatesTab';
import { ServerAutoUpdateTab } from '@/features/server-detail/tabs/ServerAutoUpdateTab';
import { ServerPanelTab } from '@/features/server-detail/tabs/ServerPanelTab';
import { ServerServicesTab } from '@/features/server-detail/tabs/ServerServicesTab';
import { ServerIPsTab } from '@/features/server-detail/tabs/ServerIPsTab';
import { ServerDnsTab } from '@/features/server-detail/tabs/ServerDnsTab';
import { ServerTerminalTab } from '@/features/server-detail/tabs/ServerTerminalTab';
import { ServerProxyProbesTab } from '@/features/server-detail/tabs/ServerProxyProbesTab';
import { ServerActivityTab } from '@/features/server-detail/tabs/ServerActivityTab';
import { ServerAlertsTab } from '@/features/server-detail/tabs/ServerAlertsTab';
// Dialogs + terminal modal de upgrade
import { EditServerDialog } from '@/features/server-detail/dialogs/EditServerDialog';
import { WhmCredentialsDialog } from '@/features/server-detail/dialogs/WhmCredentialsDialog';
import { AgentInstallDialog } from '@/features/server-detail/dialogs/AgentInstallDialog';
import { DeleteServerDialog } from '@/features/server-detail/dialogs/DeleteServerDialog';
import { SecurityFixTerminalModal } from '@/features/server-detail/SecurityFixTerminalModal';

export function ServerDetail({
  dto,
  onBack,
  reload,
  initialTab,
  onTabChange,
}: {
  dto: ServerDTO | null;
  onBack: () => void;
  reload: () => Promise<void>;
  initialTab?: string;
  onTabChange?: (tab: string) => void;
}) {
  const { t } = useTranslation('server');
  const { t: tUp } = useTranslation('ops', { keyPrefix: 'cpanel_upgrade' });
  const { t: tOps } = useTranslation('ops');
  const { has } = useEntitlements();
  // Mapeia abas antigas (URLs salvos antes da unificação Contas+PHP) para
  // a nova aba "panel". Mantém retrocompat sem precisar de redirect.
  const normalizeTab = (s: string | undefined): string => {
    if (s === 'accounts' || s === 'php') return 'panel';
    return s ?? 'overview';
  };
  const [tab, setTabState] = useState(normalizeTab(initialTab));
  // Reage à mudança de URL (botão voltar do browser ou link direto)
  useEffect(() => {
    const n = normalizeTab(initialTab);
    if (n !== tab) setTabState(n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);
  const setTab = (t: string) => {
    setTabState(t);
    onTabChange?.(t);
  };
  const [refreshing, setRefreshing] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [whmCredsOpen, setWhmCredsOpen] = useState(false);
  const [pleskLoading, setPleskLoading] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [proxyProbing, setProxyProbing] = useState(false);
  const [proxyProbeResult, setProxyProbeResult] = useState<ProxyTestResult | null>(null);
  const handleProxyProbe = async (target?: string) => {
    setProxyProbing(true);
    setProxyProbeResult(null);
    try {
      const r = await api.probeServerViaProxy(dto?.id ?? '', target);
      setProxyProbeResult(r);
    } catch (err) {
      setProxyProbeResult({
        ok: false,
        latencyMs: null,
        status: null,
        observedRemoteIp: null,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setProxyProbing(false);
    }
  };
  const [cpanelUpgradeConfirmOpen, setCpanelUpgradeConfirmOpen] = useState(false);
  const [cpanelUpgradeBusy, setCpanelUpgradeBusy] = useState(false);
  const [cpanelUpgradeError, setCpanelUpgradeError] = useState<string | null>(null);
  const [cpanelUpgradeTaskId, setCpanelUpgradeTaskId] = useState<number | null>(null);
  // Polling pra detectar upgrade rolando em background — depois de fechar
  // o terminal modal, o user continua vendo um banner clicável pra reabrir.
  const [activeUpgrade, setActiveUpgrade] = useState<{
    id: number;
    createdAt: string;
    claimedAt: string | null;
  } | null>(null);
  const dtoId = dto?.id ?? null;
  useEffect(() => {
    if (!dtoId) return;
    let mounted = true;
    let timer: number | undefined;
    const fetchActive = async () => {
      try {
        const list = await api.listActiveTasks(dtoId, 'cpanel_upgrade');
        if (!mounted) return;
        setActiveUpgrade(
          list.length > 0 && list[0]
            ? {
                id: list[0].id,
                createdAt: list[0].createdAt,
                claimedAt: list[0].claimedAt,
              }
            : null,
        );
      } catch {
        /* silencia — polling background */
      }
      if (mounted) timer = window.setTimeout(fetchActive, 12_000);
    };
    void fetchActive();
    return () => {
      mounted = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [dtoId]);
  const now = useNowTick();
  const triggeredOnOpen = useRef<string | null>(null);

  // When a fresh detail view opens, fire one immediate collection so the user
  // sees current data (vs whatever's in the last cached snapshot). We track
  // by id to avoid re-firing if the dto is just re-rendered.
  useEffect(() => {
    if (!dto || triggeredOnOpen.current === dto.id) return;
    triggeredOnOpen.current = dto.id;
    void api.refreshServer(dto.id).then(() => reload()).catch(() => undefined);
  }, [dto, reload]);

  if (!dto) return null;
  const snap = dto.latestSnapshot;
  const display = dtoToDisplay(dto);
  const lastCheckedMs = dto.lastCheckedAt ? new Date(dto.lastCheckedAt).getTime() : null;
  const ageLabel = formatAge(lastCheckedMs, now);

  const accountsCount = snap?.accountsTotal ?? snap?.accounts.length ?? 0;
  const servicesCount = snap?.services.length ?? 0;
  const ipsCount = snap?.ips.length ?? 0;
  const phpCount = snap?.phpVersions.length ?? 0;
  const hasAgent = dto.agent.installed;
  // Windows: a aba Auto-update (CVE auto-apply de pacotes) não se aplica.
  const isWindows = dto.osFamily === 'windows';

  // Detecta painel (cPanel/Plesk/DirectAdmin) instalado. Sem painel, a
  // aba unificada some (Contas+PHP ficariam vazias) — IPs também.
  const primaryPanelKind: 'cpanel' | 'plesk' | 'directadmin' | null = snap?.cpanelVersion
    ? 'cpanel'
    : ((snap?.panels ?? []).find(
        (p) => p.kind === 'cpanel' || p.kind === 'plesk' || p.kind === 'directadmin',
      )?.kind as 'cpanel' | 'plesk' | 'directadmin' | undefined) ?? null;
  const hasPanel = primaryPanelKind != null;

  const tabs: TabSpec[] = [
    { id: 'overview', label: t('tabs.overview') },
    { id: 'charts', label: t('tabs.charts') },
    ...(hasAgent ? [{ id: 'security', label: t('tabs.security') } as TabSpec] : []),
    ...(hasAgent ? [{ id: 'updates', label: t('tabs.updates') } as TabSpec] : []),
    ...(hasAgent && !isWindows ? [{ id: 'autoupdate', label: t('tabs.autoupdate') } as TabSpec] : []),
    { id: 'services', label: t('tabs.services'), count: servicesCount },
    ...(hasPanel ? [{ id: 'ips', label: t('tabs.ips'), count: ipsCount } as TabSpec] : []),
    ...(hasAgent ? [{ id: 'terminal', label: t('tabs.terminal') } as TabSpec] : []),
    { id: 'probes', label: t('tabs.probes') } as TabSpec,
    { id: 'alerts', label: t('tabs.alerts') } as TabSpec,
    { id: 'activity', label: t('tabs.activity') } as TabSpec,
    // Aba unificada do painel — vai por último, com logo no lugar do
    // texto. Agrupa Contas + versões PHP em sub-tabs internas.
    ...(hasPanel && primaryPanelKind
      ? [
          {
            id: 'panel',
            label: <PanelLogo kind={primaryPanelKind} />,
            count: accountsCount + phpCount,
          } as TabSpec,
        ]
      : []),
    // Aba DNS escondida no MVP — dados continuam coletados (snap.dnsZones)
    // mas duplicam o painel nativo (cPanel/Plesk) sem agregar valor. Pra
    // reativar, basta voltar a entrada aqui.
  ];

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshServer(dto.id);
      await reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  /**
   * Plesk Login (SSO): enfileira uma task `plesk_login`, faz polling no
   * status até a task ficar `done`, extrai a URL e abre em nova aba.
   * Timeout: ~25s (a tarefa é instantânea no agent; a maior latência é o
   * próximo ciclo do worker que faz long-poll). Se cair erro, mostra alert.
   */
  const handlePleskLogin = async () => {
    if (pleskLoading) return;
    setPleskLoading(true);
    // Pre-abrimos a janela SEM `noopener` — caso contrário window.open retorna
    // null e perdemos a referência pra setar a URL depois. Depois do redirect
    // limpamos `opener` na nova aba pra evitar tab-nabbing (o Plesk fica sem
    // handle de volta pro dashboard).
    const win = window.open('about:blank', '_blank');
    try {
      if (!win) throw new Error(t('plesk_errors.popup_blocked'));
      const task = await api.enqueueTask(dto.id, { tool: 'plesk_login' });
      const deadline = Date.now() + 30_000;
      let result = task;
      while (result.status !== 'done' && result.status !== 'failed' && result.status !== 'expired') {
        if (Date.now() > deadline) throw new Error(t('plesk_errors.timeout'));
        await new Promise((r) => setTimeout(r, 800));
        result = await api.getTask(dto.id, task.id);
      }
      if (result.status !== 'done' || !result.ok) {
        throw new Error(
          result.error ??
            (typeof result.output === 'object' && result.output != null && 'error' in result.output
              ? String((result.output as { error: unknown }).error)
              : t('plesk_errors.default')),
        );
      }
      const url =
        typeof result.output === 'object' && result.output != null && 'url' in result.output
          ? String((result.output as { url: unknown }).url)
          : null;
      if (!url) throw new Error(t('plesk_errors.no_url'));
      win.location.href = url;
      // Tenta cortar o vínculo após o navigate (pode falhar cross-origin, OK).
      try {
        win.opener = null;
      } catch {
        // ignore
      }
    } catch (err) {
      if (win) win.close();
      alert(t('plesk_errors.alert_prefix', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setPleskLoading(false);
    }
  };

  return (
    <div className="p-5 space-y-4">
      <div className="text-[12px] font-mono text-zinc-500 flex items-center gap-1.5">
        <button type="button" onClick={onBack} className="hover:text-zinc-200">
          {t('breadcrumb_servers')}
        </button>
        <I.ChevronR size={11} />
        <span className="text-zinc-300">{dto.label}</span>
      </div>

      <Card className="p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <StatusDot kind={display.status} />
              <h1 className="text-[20px] font-mono tracking-tight">{dto.label}</h1>
              {snap?.cpanelVersion ? (
                <>
                  <Badge tone="panel" mono>
                    cPanel {snap.cpanelVersion}
                  </Badge>
                  {snap.latestCpanelVersion && (
                    <Badge
                      tone="warn"
                      mono
                      title={t('header.panel_updateable_tooltip', { version: snap.latestCpanelVersion })}
                    >
                      {t('header.panel_updateable_badge', { version: snap.latestCpanelVersion })}
                    </Badge>
                  )}
                </>
              ) : snap?.panels[0] ? (
                <Badge tone="panel" mono>
                  {snap.panels[0].kind === 'cpanel'
                    ? 'cPanel'
                    : snap.panels[0].kind === 'plesk'
                    ? 'Plesk'
                    : snap.panels[0].kind === 'directadmin'
                    ? 'DirectAdmin'
                    : snap.panels[0].kind}
                  {snap.panels[0].version ? ` ${snap.panels[0].version}` : ''}
                </Badge>
              ) : null}
              {/* Badge WHM só faz sentido pra cPanel — em Plesk/DirectAdmin/
                  agent-only não existe esse conceito. Quando é cPanel, mostra
                  o estado de conexão (agent local, API externa, ou ambos). */}
              {(snap?.cpanelVersion || snap?.panels[0]?.kind === 'cpanel') && (
                dto.lastError ? (
                  <Badge tone="crit" mono>{t('header.whm_error')}</Badge>
                ) : dto.hasLocalWhm && dto.hasWhmCredentials ? (
                  <Badge tone="ok" mono>{t('header.whm_agent_api')}</Badge>
                ) : dto.hasLocalWhm ? (
                  <Badge tone="ok" mono>{t('header.whm_via_agent')}</Badge>
                ) : dto.hasWhmCredentials ? (
                  <Badge tone="ok" mono>{t('header.whm_via_api')}</Badge>
                ) : (
                  <Badge tone="neutral" mono>{t('header.whm_pending')}</Badge>
                )
              )}
              {dto.agent.installed ? (
                dto.agent.online ? (
                  <Badge tone="ok" mono>
                    {t('header.agent_online', { version: dto.agent.version ?? '?' })}
                  </Badge>
                ) : (
                  <Badge tone="warn" mono>
                    {t('header.agent_offline', {
                      age: formatAge(dto.agent.lastSeenAt ? new Date(dto.agent.lastSeenAt).getTime() : null, now),
                    })}
                  </Badge>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => setInstallOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-mono bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25 transition-colors"
                >
                  {t('header.agent_not_installed')}
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px] font-mono text-zinc-400">
              <span>
                {t('header.field_hostname')} <span className="text-zinc-200">{snap?.hostname ?? dto.hostname}</span>
              </span>
              {/* IP público (v4) — cai pro primaryIp (interface local) só até o
                  agent detectar o público. IPv6 só aparece se o host tiver. */}
              {(snap?.publicIp4 || snap?.primaryIp) && (
                <span>
                  {t('header.field_ip')}{' '}
                  <span className="text-zinc-200">{snap?.publicIp4 || snap?.primaryIp}</span>
                </span>
              )}
              {snap?.publicIp6 && (
                <span>
                  {t('header.field_ip6')} <span className="text-zinc-200">{snap.publicIp6}</span>
                </span>
              )}
              {/* WHM endpoint + user só fazem sentido pra cPanel via API externa.
                  Agent-only / Plesk / DA não usam isso. */}
              {(snap?.cpanelVersion || snap?.panels[0]?.kind === 'cpanel') && dto.port && (
                <>
                  <span>
                    {t('header.field_whm')} <span className="text-zinc-200">{dto.hostname}:{dto.port}</span>
                  </span>
                  {dto.username && (
                    <span>
                      {t('header.field_user')} <span className="text-zinc-200">{dto.username}</span>
                    </span>
                  )}
                </>
              )}
              {dto.group && (
                <span>
                  {t('header.field_group')} <span className="text-zinc-200">{dto.group}</span>
                </span>
              )}
              <span>
                {t('header.field_last_collected')}{' '}
                <span className="text-zinc-200">{t('header.field_ago', { age: ageLabel })}</span>
                <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 align-middle pulse-ok" />
              </span>
            </div>
            {dto.lastError && (
              <div className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200 font-mono">
                {dto.lastError}
              </div>
            )}
            {dto.hasLocalWhm && dto.hasWhmCredentials && (
              <div className="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-200 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2">
                  <I.Check size={14} />
                  {t('header.fallback_ok_message')}
                </span>
                <Btn
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    if (!confirm(t('header.remove_token_confirm'))) return;
                    try {
                      await api.removeWhmCredentials(dto.id);
                      await reload();
                    } catch (err) {
                      alert(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  <I.X size={12} /> {t('header.remove_token')}
                </Btn>
              </div>
            )}
            {/* Banner de "adicionar token" só faz sentido pra cPanel (única
                integração via API token implementada). Pro Plesk/DirectAdmin a
                coleta acontece via CLI local do próprio agent — sem token. */}
            {dto.needsPanelCredentials && snap?.panels[0]?.kind === 'cpanel' && (
              <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12.5px] text-amber-200 flex items-center justify-between gap-3">
                <span>
                  {t('header.needs_credentials_banner_prefix')}{' '}
                  <strong>{t('header.needs_credentials_banner_panel')}</strong>
                  {snap.panels[0].version && (
                    <>
                      {' '}
                      <span className="font-mono">{snap.panels[0].version}</span>
                    </>
                  )}{' '}
                  {t('header.needs_credentials_banner_suffix')}
                </span>
                <Btn variant="primary" size="sm" onClick={() => setWhmCredsOpen(true)}>
                  {t('header.add_token')}
                </Btn>
              </div>
            )}
          </div>
          <div className="flex gap-2 flex-wrap">
            {!dto.agent.installed && (
              <Btn variant="primary" size="md" onClick={() => setInstallOpen(true)}>
                <I.CloudUp size={13} /> {t('actions.install_agent')}
              </Btn>
            )}
            {dto.agent.installed && (
              <Btn variant="outline" size="md" onClick={() => setInstallOpen(true)}>
                <I.CloudUp size={13} /> {t('actions.reinstall_agent')}
              </Btn>
            )}
            {/* Atualização patch do cPanel — comportamento depende de:
                  • já há upgrade rodando (activeUpgrade): botão vira "Acompanhar"
                    e reabre o terminal modal.
                  • há versão patch nova publicada (snap.latestCpanelVersion):
                    botão "Atualizar cPanel" dispara o upcp.
                  • caso contrário: botão escondido. */}
            {activeUpgrade ? (
              <Btn
                variant="primary"
                size="md"
                onClick={() => setCpanelUpgradeTaskId(activeUpgrade.id)}
                title={t('actions.active_upgrade_tooltip')}
              >
                <I.Refresh size={13} className="animate-spin" />
                {t('actions.active_upgrade', {
                  age: formatAge(new Date(activeUpgrade.createdAt).getTime(), now),
                })}
              </Btn>
            ) : snap?.latestCpanelVersion && dto.agent.installed ? (
              <FeatureGate
                code="cpanel.upgrade"
                serverId={dto.id}
                fallback={<UpgradeBadge feature="cpanel.upgrade" />}
              >
                <Btn
                  variant="primary"
                  size="md"
                  disabled={!dto.agent.online || cpanelUpgradeBusy}
                  onClick={() => setCpanelUpgradeConfirmOpen(true)}
                  title={
                    dto.agent.online
                      ? t('actions.upgrade_cpanel_tooltip_online', { version: snap.latestCpanelVersion })
                      : t('actions.upgrade_cpanel_tooltip_offline')
                  }
                >
                  <I.Refresh size={13} /> {t('actions.upgrade_cpanel')}
                </Btn>
              </FeatureGate>
            ) : null}
            {/* "Atualizar agora" dispara coleta via WHM API externa — só faz
                sentido em servidores que têm credencial WHM. Agent local
                atualiza sozinho a cada 60s, então o botão seria no-op. */}
            {dto.hasWhmCredentials && (
              <Btn variant="outline" size="md" onClick={() => void handleRefresh()} disabled={refreshing}>
                <I.Refresh size={13} /> {refreshing ? t('actions.refreshing') : t('actions.refresh_now')}
              </Btn>
            )}
            <Btn variant="outline" size="md" onClick={() => setEditOpen(true)}>
              <I.Settings size={12} /> {t('actions.edit')}
            </Btn>
            {has('monitoring.probes') && (
              <Btn
                variant="outline"
                size="md"
                disabled={proxyProbing}
                onClick={() => void handleProxyProbe()}
                title={t('actions.ping_tooltip')}
              >
                <I.Activity size={12} /> {proxyProbing ? t('actions.pinging') : t('actions.ping')}
              </Btn>
            )}
            <Btn variant="danger" size="md" onClick={() => setDeleteOpen(true)}>
              <I.X size={12} /> {t('actions.delete')}
            </Btn>
            {/* Botão "abrir painel" muda conforme o painel detectado:
                - cPanel: link direto pra https://host:port (porta WHM, 2087)
                - Plesk: gera URL SSO de uso único via task no agent — porque
                  o login web do Plesk não aceita "abre lá e loga"; precisa
                  do secret efêmero gerado por `plesk login`.
                - Sem painel: esconde o botão. */}
            {(() => {
              const panel = snap?.panels[0];
              const isCpanel = panel?.kind === 'cpanel' || !!snap?.cpanelVersion;
              const isPlesk = panel?.kind === 'plesk';
              if (isCpanel) {
                return (
                  <Btn
                    variant="outline"
                    size="md"
                    onClick={() =>
                      window.open(`https://${dto.hostname}:${dto.port ?? 2087}`, '_blank', 'noopener')
                    }
                  >
                    <I.External size={13} /> {t('actions.open_whm')}
                  </Btn>
                );
              }
              if (isPlesk && dto.agent.online) {
                return (
                  <Btn
                    variant="outline"
                    size="md"
                    onClick={() => void handlePleskLogin()}
                    disabled={pleskLoading}
                  >
                    <I.External size={13} />{' '}
                    {pleskLoading ? t('actions.plesk_login_busy') : t('actions.plesk_login')}
                    <span className="ml-1 inline-block px-1 py-0.5 rounded text-[9px] uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      {t('actions.beta')}
                    </span>
                  </Btn>
                );
              }
              return null;
            })()}
          </div>
        </div>
      </Card>

      {proxyProbeResult && (
        <Card
          className={`p-3 border ${
            proxyProbeResult.ok
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-rose-500/30 bg-rose-500/5'
          }`}
        >
          <div className="flex items-center justify-between gap-3 flex-wrap text-[12.5px]">
            <div className="flex items-center gap-2 min-w-0 font-mono">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  proxyProbeResult.ok ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
              <span className="text-zinc-300">{t('proxy_probe.label')}</span>
              {proxyProbeResult.ok ? (
                <span className="text-emerald-200">
                  {t('proxy_probe.ms', { ms: proxyProbeResult.latencyMs })}
                  {proxyProbeResult.status != null && (
                    <span className="text-zinc-500 ml-2">
                      {t('proxy_probe.loss', { pct: (proxyProbeResult.status / 100).toFixed(0) })}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-rose-200">{proxyProbeResult.error}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setProxyProbeResult(null)}
              className="text-zinc-500 hover:text-zinc-300 text-[12px]"
            >
              {t('proxy_probe.close')}
            </button>
          </div>
        </Card>
      )}

      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {!snap && (
        <Card className="p-8 text-center">
          <div className="text-[14px] text-zinc-300">{t('no_snapshot.title')}</div>
          <p className="text-[12.5px] text-zinc-500 mt-1">{t('no_snapshot.body')}</p>
        </Card>
      )}

      {snap && tab === 'overview' && <ServerOverviewTab dto={dto} />}
      {tab === 'charts' && <ServerChartsTab serverId={dto.id} />}
      {tab === 'security' && (
        <ServerSecurityTab
          serverId={dto.id}
          osRelease={snap?.osRelease ?? null}
          isWindows={isWindows}
        />
      )}
      {tab === 'updates' && <ServerUpdatesTab serverId={dto.id} />}
      {tab === 'autoupdate' && !isWindows && <ServerAutoUpdateTab serverId={dto.id} />}
      {snap && tab === 'panel' && (
        <ServerPanelTab snap={snap} panelKind={primaryPanelKind} />
      )}
      {snap && tab === 'services' && <ServerServicesTab snap={snap} />}
      {snap && tab === 'ips' && <ServerIPsTab snap={snap} />}
      {snap && tab === 'dns' && <ServerDnsTab snap={snap} />}
      {tab === 'terminal' &&
        (has('agent.shell') ? (
          <ServerTerminalTab dto={dto} />
        ) : (
          <FeatureLocked feature="agent.shell" />
        ))}
      {tab === 'probes' &&
        (has('monitoring.probes') ? (
          <ServerProxyProbesTab dto={dto} />
        ) : (
          <FeatureLocked feature="monitoring.probes" />
        ))}
      {tab === 'alerts' && <ServerAlertsTab serverPublicId={dto.id} />}
      {tab === 'activity' && <ServerActivityTab serverPublicId={dto.id} />}

      {installOpen && <AgentInstallDialog dto={dto} onClose={() => setInstallOpen(false)} />}
      {whmCredsOpen && (
        <WhmCredentialsDialog
          dto={dto}
          onClose={() => setWhmCredsOpen(false)}
          onSuccess={async () => {
            setWhmCredsOpen(false);
            await reload();
          }}
        />
      )}
      {editOpen && (
        <EditServerDialog
          dto={dto}
          onClose={() => setEditOpen(false)}
          onSaved={async () => {
            setEditOpen(false);
            await reload();
          }}
        />
      )}
      {deleteOpen && (
        <DeleteServerDialog
          dto={dto}
          onCancel={() => setDeleteOpen(false)}
          onDeleted={async () => {
            setDeleteOpen(false);
            await reload();
            onBack();
          }}
        />
      )}

      {cpanelUpgradeConfirmOpen && (
        <Modal
          title={tUp('confirm_title')}
          onClose={() => !cpanelUpgradeBusy && setCpanelUpgradeConfirmOpen(false)}
        >
          <div className="space-y-3 text-[13px] text-zinc-300">
            <p>
              <Trans
                t={tUp}
                i18nKey={
                  snap?.cpanelVersion && snap.latestCpanelVersion
                    ? 'confirm_body_versions'
                    : 'confirm_body'
                }
                values={{
                  server: dto.label,
                  from: snap?.cpanelVersion ?? '',
                  to: snap?.latestCpanelVersion ?? '',
                }}
                components={{
                  mono: <span className="font-mono" />,
                  srv: <span className="font-mono text-zinc-200" />,
                  latest: <span className="font-mono text-amber-300" />,
                }}
              />
            </p>
            <ul className="list-disc list-inside text-[12.5px] text-zinc-400 space-y-1">
              <li>{tUp('li_duration')}</li>
              <li>{tUp('li_unavailable')}</li>
              <li>{tUp('li_window')}</li>
              <li>
                <Trans
                  t={tUp}
                  i18nKey="li_background"
                  components={{ ok: <span className="text-emerald-300" /> }}
                />
              </li>
            </ul>
            {cpanelUpgradeError && (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[12px] text-rose-200">
                {cpanelUpgradeError}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <Btn
                variant="ghost"
                size="sm"
                disabled={cpanelUpgradeBusy}
                onClick={() => setCpanelUpgradeConfirmOpen(false)}
              >
                {tOps('common.cancel')}
              </Btn>
              <Btn
                variant="primary"
                size="sm"
                disabled={cpanelUpgradeBusy}
                onClick={async () => {
                  setCpanelUpgradeError(null);
                  setCpanelUpgradeBusy(true);
                  try {
                    const t = await api.enqueueTask(dto.id, { tool: 'cpanel_upgrade' });
                    setCpanelUpgradeTaskId(t.id);
                    setCpanelUpgradeConfirmOpen(false);
                  } catch (err) {
                    setCpanelUpgradeError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setCpanelUpgradeBusy(false);
                  }
                }}
              >
                {cpanelUpgradeBusy ? tUp('enqueueing') : tUp('confirm_yes')}
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {cpanelUpgradeTaskId != null && (
        <SecurityFixTerminalModal
          serverId={dto.id}
          taskId={cpanelUpgradeTaskId}
          title={t('cpanel_upgrade.modal_title', {
            from: snap?.cpanelVersion ?? '?',
            to: snap?.latestCpanelVersion ?? '?',
          })}
          onClose={() => {
            setCpanelUpgradeTaskId(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}
