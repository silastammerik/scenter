import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Btn, HexMark, type Theme } from '@/components/ui';
import { I } from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';
import { SecurityTrust } from '@/components/SecurityTrust';
import { AuthTopControls } from '@/components/AuthTopControls';
import { GoogleSignInButton, useGoogleEnabled } from '@/components/GoogleSignInButton';

interface LoginProps {
  onGoToSignup?: () => void;
  onHome: () => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
}

export function Login({ onGoToSignup, onHome, theme, setTheme }: LoginProps) {
  const { t } = useTranslation('auth');
  const { login } = useAuth();
  const googleEnabled = useGoogleEnabled();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError(t('errors.fill_email_password'));
      return;
    }
    setSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid place-items-center bg-dots">
      <AuthTopControls theme={theme} setTheme={setTheme} />
      <div
        className="absolute -top-40 left-1/2 -translate-x-1/2 w-[800px] h-[600px] blur-[140px] opacity-25 pointer-events-none"
        style={{ background: 'radial-gradient(closest-side, var(--accent), transparent 70%)' }}
      />
      <div className="relative w-[380px]">
      <form
        onSubmit={submit}
        className="relative rounded-xl border hairline surface-1 p-7 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]"
      >
        <button
          type="button"
          onClick={onHome}
          className="flex items-center gap-3 mb-6 text-left hover:opacity-80"
        >
          <HexMark size={44} />
          <div>
            <div className="display text-[32px] leading-none">sCenter</div>
            <div className="text-[11px] text-zinc-500 font-mono mt-1">{t('tagline_login')}</div>
          </div>
        </button>

        <div className="space-y-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('fields.email')}</div>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[14px] font-mono text-zinc-100 ring-accent"
              placeholder={t('placeholders.email')}
              autoFocus
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{t('fields.password')}</div>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[14px] font-mono text-zinc-100 ring-accent"
              placeholder={t('placeholders.password')}
            />
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200 font-mono">
              {error}
            </div>
          )}

          <Btn
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            disabled={submitting}
            onClick={() => undefined /* form submit handles it */}
          >
            {submitting ? t('login.submitting') : t('login.submit')} <I.ArrowR size={14} />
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
              <GoogleSignInButton text="signin_with" onError={setError} />
            </>
          )}

          {onGoToSignup && (
            <div className="text-center text-[12px] text-zinc-500 font-mono pt-1">
              {t('login.no_account')}{' '}
              <button
                type="button"
                onClick={onGoToSignup}
                className="text-zinc-200 hover:text-white underline underline-offset-2"
              >
                {t('login.create_account_cta')}
              </button>
            </div>
          )}
        </div>
      </form>
      <SecurityTrust />
      </div>
    </div>
  );
}
