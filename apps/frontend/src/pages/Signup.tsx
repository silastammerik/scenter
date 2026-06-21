/**
 * Cadastro público em 2 etapas:
 *
 *   1. Form  → POST /api/auth/signup    → backend manda email com código
 *   2. Code  → POST /api/auth/signup/verify → cria Workspace+User no Free,
 *               token volta e o auto-login acontece.
 *
 * Resend disponível com countdown (anti-abuse) — limite 3x server-side.
 * Signup entra no Free (sem trial automático). Trial Pro é opt-in pós-signup
 * via /billing, quando o admin habilita.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Btn, HexMark, type Theme } from '@/components/ui';
import { I } from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';
import { SecurityTrust } from '@/components/SecurityTrust';
import { AuthTopControls } from '@/components/AuthTopControls';
import { GoogleSignInButton, useGoogleEnabled } from '@/components/GoogleSignInButton';

interface SignupProps {
  onGoToLogin: () => void;
  onHome: () => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
}

type Step = 'form' | 'code';

export function Signup({ onGoToLogin, onHome, theme, setTheme }: SignupProps) {
  const { t } = useTranslation('auth');
  const { startSignup, verifySignup, resendSignupCode } = useAuth();
  const googleEnabled = useGoogleEnabled();

  const [step, setStep] = useState<Step>('form');

  // Etapa 1
  const [name, setName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Etapa 2
  const [code, setCode] = useState('');
  const [expiresInMin, setExpiresInMin] = useState(15);
  const [resendCooldown, setResendCooldown] = useState(0); // segundos
  const [resending, setResending] = useState(false);
  const [resendsRemaining, setResendsRemaining] = useState(3);
  const [info, setInfo] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);

  // Countdown do resend (60s entre reenvios pra evitar spam UX).
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const tm = window.setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(tm);
  }, [resendCooldown]);

  // Foca no input do código quando entra na etapa 2.
  useEffect(() => {
    if (step === 'code') {
      setTimeout(() => codeRef.current?.focus(), 50);
    }
  }, [step]);

  const startSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !workspaceName.trim() || !email.trim() || !password) {
      setError(t('errors.fill_all_fields'));
      return;
    }
    if (password.length < 8) {
      setError(t('errors.password_min_8'));
      return;
    }
    setSubmitting(true);
    try {
      const r = await startSignup({
        name: name.trim(),
        workspaceName: workspaceName.trim(),
        email: email.trim(),
        password,
      });
      setExpiresInMin(r.expiresInMinutes);
      setResendCooldown(60);
      setStep('code');
      setInfo(t('signup.code_sent_info', { email: r.email }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const verifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 9) {
      setError(t('errors.code_9_digits'));
      return;
    }
    setSubmitting(true);
    try {
      await verifySignup({ email: email.trim(), code: clean });
      // Sucesso → AuthContext seta user → App.tsx faz o redirect.
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const doResend = async () => {
    if (resendCooldown > 0 || resending) return;
    setError(null);
    setResending(true);
    try {
      const r = await resendSignupCode(email.trim());
      setExpiresInMin(r.expiresInMinutes);
      setResendsRemaining(r.resendsRemaining);
      setResendCooldown(60);
      setCode('');
      setInfo(t('signup.code_resent_info'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setResending(false);
    }
  };

  // Auto-format do código enquanto digita: "123 456 789".
  const codeDisplay = useMemo(() => {
    const d = code.replace(/\D/g, '').slice(0, 9);
    return d.replace(/(\d{3})(\d{0,3})(\d{0,3})/, (_m, a, b, c) =>
      [a, b, c].filter(Boolean).join(' '),
    );
  }, [code]);

  return (
    <div className="min-h-screen grid place-items-center bg-dots py-10">
      <AuthTopControls theme={theme} setTheme={setTheme} />
      <div
        className="absolute -top-40 left-1/2 -translate-x-1/2 w-[800px] h-[600px] blur-[140px] opacity-25 pointer-events-none"
        style={{ background: 'radial-gradient(closest-side, var(--accent), transparent 70%)' }}
      />
      <div className="relative w-[420px]">
      <form
        onSubmit={step === 'form' ? startSubmit : verifySubmit}
        className="relative rounded-xl border hairline surface-1 p-7 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]"
      >
        <button
          type="button"
          onClick={onHome}
          className="flex items-center gap-3 mb-5 text-left hover:opacity-80"
        >
          <HexMark size={44} />
          <div>
            <div className="display text-[32px] leading-none">sCenter</div>
            <div className="text-[11px] text-zinc-500 font-mono mt-1">
              {step === 'form' ? t('tagline_signup_form') : t('tagline_signup_code')}
            </div>
          </div>
        </button>

        {step === 'form' && (
          <>
            <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 mb-5 text-[11.5px] text-emerald-200 font-mono leading-relaxed">
              {t('signup.trial_banner')}
            </div>

            <div className="space-y-3.5">
              <Field label={t('fields.name')}>
                <input
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputCls}
                  placeholder={t('placeholders.name')}
                  autoFocus
                />
              </Field>
              <Field label={t('fields.workspace')} hint={t('signup.workspace_hint')}>
                <input
                  type="text"
                  autoComplete="organization"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  className={inputCls}
                  placeholder={t('placeholders.workspace')}
                />
              </Field>
              <Field label={t('fields.email')}>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={inputCls}
                  placeholder={t('placeholders.email')}
                />
              </Field>
              <Field label={t('fields.password')}>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputCls}
                  placeholder={t('placeholders.new_password')}
                />
              </Field>

              {error && <ErrorBox msg={error} />}

              <Btn
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={submitting}
                onClick={() => undefined}
              >
                {submitting ? t('signup.submitting_form') : t('signup.submit_form')} <I.ArrowR size={14} />
              </Btn>

              {googleEnabled && (
                <>
                  <div className="flex items-center gap-3 pt-1">
                    <div className="flex-1 h-px bg-zinc-700/60" />
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono">
                      {t('login.or', { defaultValue: 'ou' })}
                    </div>
                    <div className="flex-1 h-px bg-zinc-700/60" />
                  </div>
                  <GoogleSignInButton text="signup_with" onError={setError} />
                </>
              )}

              <div className="text-center text-[12px] text-zinc-500 font-mono pt-1">
                {t('signup.already_have')}{' '}
                <button
                  type="button"
                  onClick={onGoToLogin}
                  className="text-zinc-200 hover:text-white underline underline-offset-2"
                >
                  {t('signup.login_cta')}
                </button>
              </div>
            </div>
          </>
        )}

        {step === 'code' && (
          <>
            <div
              className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 mb-5 text-[11.5px] text-amber-200 font-mono leading-relaxed"
              dangerouslySetInnerHTML={{
                __html: t('signup.code_banner_html', {
                  email: email.trim(),
                  minutes: expiresInMin,
                }),
              }}
            />

            <div className="space-y-3.5">
              <Field label={t('fields.code')}>
                <input
                  ref={codeRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={codeDisplay}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 9))}
                  className="w-full h-12 rounded-md border hairline bg-black/20 px-3 text-[20px] font-mono text-zinc-100 tracking-[0.18em] text-center ring-accent"
                  placeholder={t('placeholders.code')}
                  maxLength={11}
                />
              </Field>

              {info && !error && (
                <div className="rounded-md border border-zinc-500/30 bg-zinc-500/[.06] px-3 py-2 text-[11.5px] text-zinc-300 font-mono">
                  {info}
                </div>
              )}
              {error && <ErrorBox msg={error} />}

              <Btn
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={submitting || code.length !== 9}
                onClick={() => undefined}
              >
                {submitting ? t('signup.submitting_code') : t('signup.submit_code')} <I.ArrowR size={14} />
              </Btn>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStep('form');
                    setCode('');
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-[12px] text-zinc-500 hover:text-zinc-300 font-mono underline underline-offset-2"
                >
                  {t('signup.back')}
                </button>
                <button
                  type="button"
                  onClick={doResend}
                  disabled={resendCooldown > 0 || resending || resendsRemaining <= 0}
                  className={`text-[12px] font-mono underline underline-offset-2 ${
                    resendCooldown > 0 || resending || resendsRemaining <= 0
                      ? 'text-zinc-600 cursor-not-allowed'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {resending
                    ? t('signup.resending')
                    : resendsRemaining <= 0
                      ? t('signup.resend_limit')
                      : resendCooldown > 0
                        ? t('signup.resend_in', { seconds: resendCooldown })
                        : t('signup.resend')}
                </button>
              </div>
            </div>
          </>
        )}
      </form>
      <SecurityTrust />
      </div>
    </div>
  );
}

const inputCls =
  'w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[14px] font-mono text-zinc-100 ring-accent';

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{label}</div>
      {children}
      {hint && (
        <div
          className="text-[10.5px] text-zinc-600 mt-1 font-mono"
          dangerouslySetInnerHTML={{ __html: hint }}
        />
      )}
    </div>
  );
}

function ErrorBox({ msg }: { msg: string }) {
  return (
    <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
      {msg}
    </div>
  );
}
