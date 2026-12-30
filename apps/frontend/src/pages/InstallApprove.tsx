/**
 * Página `/install/:code` — onde o user aprova um device-code criado pelo
 * agent (fluxo tokenless install vindo da landing).
 *
 * Estados:
 *   - loading: GET /api/install/:code (pega metadata reportada)
 *   - not_found: code inválido / não existe
 *   - expired: passou 10 min sem aprovação
 *   - approved: já foi aprovado antes (idempotente — mostra mensagem)
 *   - pending: form de confirmação (label + hostname + grupo)
 *
 * Requer login: se !user, mostra prompt pra login/signup com return URL
 * preservada. O App.tsx detecta isso e renderiza Login/Signup com o
 * redirect-after-auth pré-configurado.
 *
 * UX: pré-popula label com o hostname reportado pelo agent (sem domínio),
 * pré-popula hostname com o FQDN. User só clica "Confirmar".
 */

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Btn, Card, HexMark, Wordmark, ThemeToggle, type Theme } from '@/components/ui';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { I } from '@/components/icons';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/components/Toast';

interface DeviceCodeMeta {
  code: string;
  status: 'pending' | 'approved' | 'expired';
  hostnameReported: string | null;
  osReported: string | null;
  ipReported: string | null;
  createdAt: string;
  expiresAt: string;
  approvedAt: string | null;
}

export function InstallApprove({
  code,
  onLogin,
  onSignup,
  onHome,
  theme,
  setTheme,
}: {
  code: string;
  /** Chamado quando user precisa logar (já preserva o code pra voltar pra cá). */
  onLogin: () => void;
  /** Ausente = cadastro fechado nesta instalação. */
  onSignup?: () => void;
  onHome: () => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
}) {
  const { t } = useTranslation('common');
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const [meta, setMeta] = useState<DeviceCodeMeta | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [hostname, setHostname] = useState('');
  const [group, setGroup] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedServerId, setSubmittedServerId] = useState<string | null>(null);

  // Carrega metadata. Só funciona se logado (endpoint exige auth pra evitar
  // enumeration). Pra user não-logado, mostramos prompt-de-login direto.
  const load = useCallback(async () => {
    if (!user) return;
    setLoadError(null);
    try {
      const m = (await api.getInstallMeta(code)) as DeviceCodeMeta;
      setMeta(m);
      // Pré-popula: label = hostname curto (sem TLD), hostname FQDN = como veio
      if (m.hostnameReported) {
        setHostname(m.hostnameReported);
        const short = m.hostnameReported.split('.')[0] ?? m.hostnameReported;
        setLabel(short);
      }
    } catch (err) {
      const e = err as { status?: number; message?: string };
      if (e.status === 404) {
        setLoadError('not_found');
      } else {
        setLoadError(e.message ?? 'unknown');
      }
    }
  }, [user, code]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleApprove = async () => {
    if (!label.trim() || !hostname.trim()) {
      toast.error(t('install.form_invalid'));
      return;
    }
    setSubmitting(true);
    try {
      const r = await api.approveInstall(code, {
        label: label.trim(),
        hostname: hostname.trim(),
        group: group.trim() || null,
      });
      toast.success(t('install.approved_toast', { label: r.server.label }));
      setSubmittedServerId(r.server.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(t('install.approve_failed', { error: msg }));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Layout shell — mesmo header/footer em todos os estados ──────────
  return (
    <div className="min-h-screen flex flex-col surface-2">
      <header className="h-12 border-b hairline px-4 flex items-center surface-1">
        <button type="button" onClick={onHome} className="inline-flex hover:opacity-80">
          <Wordmark size="sm" />
        </button>
        <div className="ml-auto flex items-center gap-2">
          <LanguageSwitcher />
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </div>
      </header>
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          {/* User não-logado → prompt */}
          {!authLoading && !user && (
            <Card className="p-6 space-y-4">
              <div className="text-center">
                <div className="inline-flex mb-3"><HexMark size={40} /></div>
                <h1 className="text-[20px] font-medium tracking-tight">
                  {t('install.signin_required_title')}
                </h1>
                <p className="text-[13px] text-zinc-500 mt-2 leading-relaxed">
                  {t('install.signin_required_body', { code })}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {onSignup && (
                  <Btn variant="primary" size="lg" onClick={onSignup}>
                    {t('install.cta_signup')} <I.ArrowR size={13} />
                  </Btn>
                )}
                <Btn variant={onSignup ? 'outline' : 'primary'} size="lg" onClick={onLogin}>
                  {t('install.cta_login')}
                </Btn>
              </div>
              <p className="text-[11px] text-zinc-500 text-center">
                {t('install.return_hint')}
              </p>
            </Card>
          )}

          {/* Logado, carregando metadata */}
          {user && !meta && !loadError && (
            <div className="text-center text-[12.5px] text-zinc-500 font-mono">
              {t('install.loading')}
            </div>
          )}

          {/* Erros de load */}
          {loadError === 'not_found' && (
            <Card className="p-6 text-center space-y-3">
              <div className="inline-flex mb-2"><HexMark size={40} /></div>
              <h1 className="text-[18px] font-medium">{t('install.not_found_title')}</h1>
              <p className="text-[13px] text-zinc-500 leading-relaxed">
                {t('install.not_found_body')}
              </p>
            </Card>
          )}

          {/* Servidor criado com sucesso */}
          {submittedServerId && (
            <Card className="p-6 space-y-4">
              <div className="text-center">
                <div className="text-[40px] mb-1">✓</div>
                <h1 className="text-[20px] font-medium tracking-tight text-emerald-300">
                  {t('install.success_title')}
                </h1>
                <p className="text-[13px] text-zinc-500 mt-2 leading-relaxed">
                  {t('install.success_body')}
                </p>
              </div>
              <Btn
                variant="primary"
                size="lg"
                onClick={() => {
                  window.location.href = `/servers/${submittedServerId}`;
                }}
              >
                {t('install.success_cta')} <I.ArrowR size={13} />
              </Btn>
            </Card>
          )}

          {/* Form de confirmação */}
          {meta && !submittedServerId && (
            <>
              {meta.status === 'expired' && (
                <Card className="p-6 text-center space-y-3">
                  <div className="text-[40px]">⏱</div>
                  <h1 className="text-[18px] font-medium">{t('install.expired_title')}</h1>
                  <p className="text-[13px] text-zinc-500 leading-relaxed">
                    {t('install.expired_body')}
                  </p>
                </Card>
              )}
              {meta.status === 'approved' && (
                <Card className="p-6 text-center space-y-3">
                  <div className="text-[40px]">✓</div>
                  <h1 className="text-[18px] font-medium">{t('install.already_approved_title')}</h1>
                  <p className="text-[13px] text-zinc-500 leading-relaxed">
                    {t('install.already_approved_body')}
                  </p>
                </Card>
              )}
              {meta.status === 'pending' && (
                <Card className="p-6 space-y-4">
                  <div className="text-center">
                    <div className="inline-flex mb-3"><HexMark size={40} /></div>
                    <h1 className="text-[20px] font-medium tracking-tight">
                      {t('install.confirm_title')}
                    </h1>
                    <p className="text-[13px] text-zinc-500 mt-2 leading-relaxed">
                      {t('install.confirm_body')}
                    </p>
                  </div>

                  {/* Metadata reportada pelo agent — read-only, dá contexto. */}
                  <div className="rounded-md border hairline bg-white/[.02] p-3 space-y-1 font-mono text-[11.5px]">
                    {meta.hostnameReported && (
                      <div className="flex gap-2">
                        <span className="text-zinc-500 w-20">hostname:</span>
                        <span className="text-zinc-200">{meta.hostnameReported}</span>
                      </div>
                    )}
                    {meta.osReported && (
                      <div className="flex gap-2">
                        <span className="text-zinc-500 w-20">os:</span>
                        <span className="text-zinc-200">{meta.osReported}</span>
                      </div>
                    )}
                    {meta.ipReported && (
                      <div className="flex gap-2">
                        <span className="text-zinc-500 w-20">{t('install.field_source_ip')}</span>
                        <span className="text-zinc-200">{meta.ipReported}</span>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <span className="text-zinc-500 w-20">code:</span>
                      <span className="text-zinc-200">{meta.code}</span>
                    </div>
                  </div>

                  {/* Form */}
                  <div className="space-y-3">
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-zinc-500 block mb-1">
                        {t('install.field_label')}
                      </label>
                      <input
                        type="text"
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        placeholder="srv-prod-01"
                        className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 py-2 outline-none focus:ring-1 focus:ring-amber-500/40"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-zinc-500 block mb-1">
                        {t('install.field_hostname')}
                      </label>
                      <input
                        type="text"
                        value={hostname}
                        onChange={(e) => setHostname(e.target.value)}
                        placeholder="srv-prod-01.example.com"
                        className="w-full font-mono rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 py-2 outline-none focus:ring-1 focus:ring-amber-500/40"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-zinc-500 block mb-1">
                        {t('install.field_group')}
                      </label>
                      <input
                        type="text"
                        value={group}
                        onChange={(e) => setGroup(e.target.value)}
                        placeholder={t('install.field_group_placeholder')}
                        className="w-full rounded-md border hairline bg-[#070709] text-zinc-100 px-2.5 py-2 outline-none focus:ring-1 focus:ring-amber-500/40"
                      />
                    </div>
                    <Btn
                      variant="primary"
                      size="lg"
                      onClick={() => void handleApprove()}
                      disabled={submitting || !label.trim() || !hostname.trim()}
                    >
                      {submitting ? t('install.submitting') : t('install.cta_confirm')}{' '}
                      {!submitting && <I.ArrowR size={13} />}
                    </Btn>
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
