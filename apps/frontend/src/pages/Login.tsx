import { useState } from 'react';
import { Btn, HexMark } from '@/components/ui';
import { I } from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';

export function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('preencha email e senha');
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
      <div
        className="absolute -top-40 left-1/2 -translate-x-1/2 w-[800px] h-[600px] blur-[140px] opacity-25 pointer-events-none"
        style={{ background: 'radial-gradient(closest-side, var(--accent), transparent 70%)' }}
      />
      <form
        onSubmit={submit}
        className="relative w-[380px] rounded-xl border hairline surface-1 p-7 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center gap-3 mb-6">
          <HexMark size={32} />
          <div>
            <div className="display text-[24px] leading-none">sCenter</div>
            <div className="text-[11px] text-zinc-500 font-mono mt-1">painel central de servidores</div>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">email</div>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[14px] font-mono text-zinc-100 ring-accent"
              placeholder="seu@email.com"
              autoFocus
            />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">senha</div>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-10 rounded-md border hairline bg-black/20 px-3 text-[14px] font-mono text-zinc-100 ring-accent"
              placeholder="••••••••"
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
            {submitting ? 'Entrando…' : 'Entrar'} <I.ArrowR size={14} />
          </Btn>
        </div>
      </form>
    </div>
  );
}
