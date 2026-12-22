/**
 * Administração → Usuários.
 *
 * Lista global de TODOS os usuários (admin enxerga todos os workspaces).
 * Filtros: busca livre, role, status da subscription, ativo/excluído.
 *
 * Mutations disponíveis:
 *   • promover/rebaixar role (admin ↔ user)
 *   • trocar plano do workspace (admin override, sem cobrança)
 *   • excluir: owner → soft-delete do workspace (conta); membro → remove user
 *     (self-delete sempre bloqueado)
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminUserDTO, AdminUsersQuery, UserRole } from '@repo/types';
import { api } from '@/lib/api';
import { activeIntlTag, fmtDate } from '@/lib/intl';
import { useAuth } from '@/lib/AuthContext';
import { I } from '@/components/icons';

type StatusFilter = '' | 'trialing' | 'active' | 'past_due' | 'canceled' | 'none';
type WorkspaceFilter = '' | 'active' | 'deleted';

export function AdminUsersScreen() {
  const { t, i18n } = useTranslation('admin', { keyPrefix: 'users' });
  const auth = useAuth();
  const [rows, setRows] = useState<AdminUserDTO[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<'' | UserRole>('');
  const [status, setStatus] = useState<StatusFilter>('');
  const [wsFilter, setWsFilter] = useState<WorkspaceFilter>('');
  const [savingId, setSavingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [planSavingId, setPlanSavingId] = useState<number | null>(null);
  // Catálogo de planos (inclui founder/não-listados) pro dropdown de troca.
  const [planOptions, setPlanOptions] = useState<{ code: string; name: string }[]>([]);

  // Debounce simples na busca — evita refetch a cada tecla.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(h);
  }, [search]);

  const buildQuery = useCallback((): AdminUsersQuery => {
    const q: AdminUsersQuery = { limit: 500 };
    if (debouncedSearch) q.q = debouncedSearch;
    if (role) q.role = role;
    if (status) q.subscriptionStatus = status;
    if (wsFilter === 'active') q.activeOnly = true;
    if (wsFilter === 'deleted') q.activeOnly = false;
    return q;
  }, [debouncedSearch, role, status, wsFilter]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.adminListUsers(buildQuery());
      setRows(res.users);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Carrega o catálogo de planos 1x pro dropdown de troca de plano.
  useEffect(() => {
    let cancelled = false;
    void api
      .adminListPlans()
      .then((res) => {
        if (cancelled) return;
        setPlanOptions(res.plans.map((p) => ({ code: p.code, name: p.name })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePlanChange = useCallback(
    async (u: AdminUserDTO, planCode: string) => {
      const current = u.subscription?.planCode ?? u.workspace.planCode;
      if (planCode === current) return;
      const planName = planOptions.find((p) => p.code === planCode)?.name ?? planCode;
      const confirmed = window.confirm(
        t('actions.plan_change_confirm', { name: u.name, plan: planName }),
      );
      if (!confirmed) return;
      setPlanSavingId(u.id);
      setError(null);
      try {
        await api.adminUpdateUserPlan(u.id, planCode);
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setPlanSavingId(null);
      }
    },
    [planOptions, reload, t],
  );

  const handleCancelPlan = useCallback(
    async (u: AdminUserDTO, mode: 'immediate' | 'period_end') => {
      const confirmed = window.confirm(
        mode === 'immediate'
          ? t('actions.cancel_immediate_confirm', { name: u.name })
          : t('actions.cancel_period_end_confirm', { name: u.name }),
      );
      if (!confirmed) return;
      setPlanSavingId(u.id);
      setError(null);
      try {
        const r = await api.adminCancelUserPlan(u.id, mode);
        await reload();
        const msg =
          r.mode === 'period_end' && r.effectiveUntil
            ? t('actions.cancel_done_period_end', {
                date: fmtDate(r.effectiveUntil),
                count: r.voidedInvoices,
              })
            : t('actions.cancel_done_immediate', { count: r.voidedInvoices });
        window.alert(msg);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setPlanSavingId(null);
      }
    },
    [reload, t],
  );

  const handleRoleToggle = useCallback(
    async (u: AdminUserDTO) => {
      if (auth.user?.id === u.id) return;
      const next: UserRole = u.role === 'admin' ? 'user' : 'admin';
      setSavingId(u.id);
      try {
        await api.adminUpdateUser(u.id, { role: next });
        // Atualiza otimisticamente em memória — evita refetch.
        setRows((cur) => cur?.map((r) => (r.id === u.id ? { ...r, role: next } : r)) ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingId(null);
      }
    },
    [auth.user],
  );

  const handleDelete = useCallback(
    async (u: AdminUserDTO) => {
      if (auth.user?.id === u.id) return;
      const isOwner = (u.role as string) === 'owner';
      // Owner → soft-delete da conta/workspace (reversível). Membro → remove user.
      const confirmed = window.confirm(
        isOwner
          ? t('actions.delete_account_confirm', { name: u.name, email: u.email })
          : t('actions.delete_confirm', { name: u.name, email: u.email }),
      );
      if (!confirmed) return;
      setDeletingId(u.id);
      setError(null);
      try {
        await api.adminDeleteUser(u.id);
        // Recarrega: owner vira workspace "excluído" (linha permanece com badge);
        // membro some da lista. Reload reflete o estado real.
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setDeletingId(null);
      }
    },
    [auth.user, reload, t],
  );

  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(activeIntlTag(), {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }),
    [i18n.language],
  );

  return (
    <div className="p-5 max-w-7xl mx-auto w-full">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-medium tracking-tight">{t('title')}</h1>
          <p className="text-[13px] text-zinc-500 mt-1">{t('subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="h-9 px-3 rounded-md border hairline text-[12.5px] text-zinc-200 hover:bg-white/[.04] disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          <I.Refresh size={13} className={loading ? 'animate-spin' : ''} />
          {t('reload')}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-4">
        <div className="relative md:col-span-2">
          <I.Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('search_placeholder')}
            spellCheck={false}
            className="w-full h-9 rounded-md border hairline bg-[#070709] text-zinc-100 pl-8 pr-3 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40"
          />
        </div>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as '' | UserRole)}
          className="h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40"
        >
          <option value="">{t('filter_role')}: {t('filter_role_all')}</option>
          <option value="admin">{t('filter_role')}: {t('filter_role_admin')}</option>
          <option value="user">{t('filter_role')}: {t('filter_role_user')}</option>
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          className="h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40"
        >
          <option value="">{t('filter_status')}: {t('filter_status_all')}</option>
          <option value="trialing">{t('filter_status_trialing')}</option>
          <option value="active">{t('filter_status_active')}</option>
          <option value="past_due">{t('filter_status_past_due')}</option>
          <option value="canceled">{t('filter_status_canceled')}</option>
          <option value="none">{t('filter_status_none')}</option>
        </select>
        <select
          value={wsFilter}
          onChange={(e) => setWsFilter(e.target.value as WorkspaceFilter)}
          className="h-9 rounded-md border hairline bg-[#070709] text-zinc-100 px-2 text-[12.5px] outline-none focus:ring-1 focus:ring-amber-500/40 md:col-span-1"
        >
          <option value="">{t('filter_workspace_state')}: {t('filter_workspace_all')}</option>
          <option value="active">{t('filter_workspace_active')}</option>
          <option value="deleted">{t('filter_workspace_deleted')}</option>
        </select>
      </div>

      <div className="text-[11.5px] text-zinc-500 font-mono mb-2">
        {loading ? t('loading') : t('count_label', { count: rows?.length ?? 0 })}
        {total > (rows?.length ?? 0) && ` · /${total}`}
      </div>

      {error && (
        <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 px-3 py-2 text-[12.5px]">
          {error}
        </div>
      )}

      <div className="rounded-md border hairline overflow-hidden">
        <table className="w-full text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-zinc-500 bg-white/[.015]">
            <tr>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.user')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.workspace')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.plan')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.subscription')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.role')}</th>
              <th className="text-right font-medium px-3 py-2 border-b hairline">{t('table.servers')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.locale')}</th>
              <th className="text-left font-medium px-3 py-2 border-b hairline">{t('table.joined')}</th>
              <th className="px-3 py-2 border-b hairline" />
            </tr>
          </thead>
          <tbody>
            {rows && rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-zinc-500">
                  {t('empty')}
                </td>
              </tr>
            )}
            {rows?.map((u) => {
              const isSelf = auth.user?.id === u.id;
              const subStatus = u.subscription?.status ?? 'none';
              return (
                <tr key={u.id} className="border-b hairline last:border-b-0 hover:bg-white/[.02]">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-zinc-100">{u.name}</span>
                      {u.emailVerifiedAt && (
                        <span
                          title={t('verified_tooltip', {
                            date: dateFmt.format(new Date(u.emailVerifiedAt)),
                          })}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 text-[10px] font-mono uppercase tracking-wider"
                        >
                          <I.Check size={9} />
                          {t('verified')}
                        </span>
                      )}
                    </div>
                    <div className="text-[11.5px] text-zinc-500 font-mono">{u.email}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="text-zinc-200">{u.workspace.name}</div>
                    <div className="text-[11px] text-zinc-500 font-mono">
                      {u.workspace.slug}
                      {u.workspace.deletedAt && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/30">
                          {t('ws_deleted')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={u.subscription?.planCode ?? u.workspace.planCode}
                      disabled={planSavingId === u.id}
                      onChange={(e) => void handlePlanChange(u, e.target.value)}
                      title={t('actions.plan_change_title')}
                      className="h-7 rounded border hairline bg-[#070709] text-zinc-200 px-1.5 text-[11.5px] font-mono outline-none focus:ring-1 focus:ring-amber-500/40 disabled:opacity-40"
                    >
                      {/* Garante que o plano atual apareça mesmo se sumir do catálogo. */}
                      {!planOptions.some((p) => p.code === (u.subscription?.planCode ?? u.workspace.planCode)) && (
                        <option value={u.subscription?.planCode ?? u.workspace.planCode}>
                          {u.subscription?.planCode ?? u.workspace.planCode}
                        </option>
                      )}
                      {planOptions.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    {planSavingId === u.id && (
                      <span className="ml-2 text-[10.5px] text-zinc-500 font-mono">{t('saving')}</span>
                    )}
                    {(u.subscription?.planCode ?? u.workspace.planCode) !== 'free' &&
                      !u.subscription?.lifetime && (
                        <div className="mt-1 flex gap-1.5">
                          <button
                            type="button"
                            disabled={planSavingId === u.id}
                            onClick={() => void handleCancelPlan(u, 'immediate')}
                            title={t('actions.cancel_immediate_title')}
                            className="text-[10.5px] px-1.5 py-0.5 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40 font-mono"
                          >
                            {t('actions.cancel_now')}
                          </button>
                          <button
                            type="button"
                            disabled={planSavingId === u.id}
                            onClick={() => void handleCancelPlan(u, 'period_end')}
                            title={t('actions.cancel_period_end_title')}
                            className="text-[10.5px] px-1.5 py-0.5 rounded border hairline text-zinc-300 hover:bg-white/[.04] disabled:opacity-40 font-mono"
                          >
                            {t('actions.cancel_period_end')}
                          </button>
                        </div>
                      )}
                  </td>
                  <td className="px-3 py-2 text-[11.5px]">
                    <span
                      className={
                        subStatus === 'active'
                          ? 'text-emerald-300'
                          : subStatus === 'trialing'
                            ? 'text-amber-300'
                            : subStatus === 'past_due'
                              ? 'text-rose-300'
                              : 'text-zinc-500'
                      }
                    >
                      {subStatus}
                    </span>
                    {u.subscription?.lifetime && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/30">
                        {t('lifetime')}
                      </span>
                    )}
                    {u.subscription?.trialEndsAt && subStatus === 'trialing' && (
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        {t('trial_until', { date: dateFmt.format(new Date(u.subscription.trialEndsAt)) })}
                      </div>
                    )}
                    {u.subscription?.currentPeriodEnd && subStatus === 'active' && !u.subscription.lifetime && (
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        {t('until', { date: dateFmt.format(new Date(u.subscription.currentPeriodEnd)) })}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-[11.5px]">
                    <span
                      className={
                        u.role === 'admin'
                          ? 'px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-200 ring-1 ring-violet-500/30 font-mono'
                          : 'text-zinc-400 font-mono'
                      }
                    >
                      {u.role}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-300 tabnum">
                    {u.serverCount}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 text-[11.5px]">
                    {u.locale ?? t('locale_none')}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 text-[11.5px]">
                    {dateFmt.format(new Date(u.createdAt))}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center gap-1.5 justify-end flex-wrap">
                      <button
                        type="button"
                        disabled={isSelf || savingId === u.id}
                        onClick={() => void handleRoleToggle(u)}
                        title={isSelf ? t('actions.self_locked') : undefined}
                        className="text-[11.5px] px-2 py-1 rounded border hairline hover:bg-white/[.04] disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {savingId === u.id
                          ? t('saving')
                          : u.role === 'admin'
                            ? t('actions.demote')
                            : t('actions.promote')}
                      </button>
                      <button
                        type="button"
                        disabled={isSelf || deletingId === u.id || savingId === u.id || !!u.workspace.deletedAt}
                        onClick={() => void handleDelete(u)}
                        title={
                          isSelf
                            ? t('actions.self_locked')
                            : u.workspace.deletedAt
                              ? t('actions.already_deleted')
                              : (u.role as string) === 'owner'
                                ? t('actions.delete_account_title')
                                : t('actions.delete')
                        }
                        className="text-[11.5px] px-2 py-1 rounded border border-rose-500/30 text-rose-200 hover:bg-rose-500/10 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
                      >
                        <I.X size={11} />
                        {deletingId === u.id
                          ? t('deleting')
                          : (u.role as string) === 'owner'
                            ? t('actions.delete_account')
                            : t('actions.delete')}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
