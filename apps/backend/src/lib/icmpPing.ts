/**
 * Ping ICMP — disparado a partir do backend usando o binário `ping` do
 * sistema. NÃO usa proxy (ICMP não tunela por HTTP/SOCKS).
 *
 * Output do Linux ping é parseado pra extrair latência:
 *   rtt min/avg/max/mdev = 5.533/5.533/5.533/0.000 ms
 *
 * Erros tratados:
 *   - host unreachable        → ok=false, error="unreachable"
 *   - timeout (no answer)     → ok=false, error="timeout"
 *   - "Name or service not known" → ok=false, error="dns"
 *   - permissão (root only)   → ok=false, error="permission denied"
 *     (Linux moderno permite ICMP unprivileged via /proc/sys/net/ipv4/
 *      ping_group_range; se falhar a gente reporta limpo.)
 */
import { spawn } from 'child_process';

export interface IcmpPingResult {
  ok: boolean;
  /** RTT médio em ms — null quando falhou. */
  latencyMs: number | null;
  /** Loss em % (0..100). 100 = nenhuma resposta. */
  lossPct: number;
  error: string | null;
}

/**
 * Pinga `host` (IP ou hostname). Default 3 pacotes pra ter média menos
 * ruidosa + timeout duro de 8s.
 */
export async function pingHost(
  host: string,
  opts: { count?: number; timeoutSec?: number } = {},
): Promise<IcmpPingResult> {
  const count = Math.max(1, Math.min(10, opts.count ?? 3));
  const timeoutSec = Math.max(1, Math.min(30, opts.timeoutSec ?? 8));

  // Sanity check: ping aceita IPv4, IPv6 (com -6) e hostname. Pra evitar
  // command injection, validamos o input pra um conjunto seguro de chars.
  if (!/^[a-zA-Z0-9._:\-]+$/.test(host)) {
    return { ok: false, latencyMs: null, lossPct: 100, error: 'host inválido' };
  }

  return new Promise((resolve) => {
    // -n: numeric (sem reverse DNS, mais rápido)
    // -c: número de pacotes
    // -W: timeout por pacote em segundos
    // -q: quiet — só mostra header e summary (menos output pra parsear)
    const child = spawn(
      // Pelo PATH: o caminho muda entre distros (/bin no Alpine, /usr/bin no Debian).
      'ping',
      ['-n', '-q', '-c', String(count), '-W', String(Math.max(1, Math.floor(timeoutSec / count))), host],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let stdout = '';
    let stderr = '';
    const killTimer = setTimeout(() => {
      child.kill('SIGKILL');
    }, timeoutSec * 1000 + 500);

    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('close', (code) => {
      clearTimeout(killTimer);
      const out = stdout + stderr;

      // Categoriza erros típicos.
      if (/(Name or service not known|unknown host)/i.test(out)) {
        resolve({ ok: false, latencyMs: null, lossPct: 100, error: 'dns' });
        return;
      }
      if (/(Operation not permitted|permission denied|are you root)/i.test(out)) {
        resolve({
          ok: false,
          latencyMs: null,
          lossPct: 100,
          error: 'permission denied (configure unprivileged ping)',
        });
        return;
      }

      // Parse loss% — formato linux: "N packets transmitted, M received, X% packet loss"
      const lossMatch = stdout.match(/(\d+(?:\.\d+)?)%\s+packet\s+loss/i);
      const lossPct = lossMatch ? Number(lossMatch[1]) : 100;

      // Parse RTT médio — formato linux: "rtt min/avg/max/mdev = a/b/c/d ms"
      const rttMatch = stdout.match(
        /rtt\s+min\/avg\/max\/mdev\s*=\s*[\d.]+\/([\d.]+)\/[\d.]+\/[\d.]+\s*ms/i,
      );
      const avgMs = rttMatch ? Number(rttMatch[1]) : null;

      if (code === 0 && avgMs != null) {
        resolve({ ok: true, latencyMs: Math.round(avgMs * 100) / 100, lossPct, error: null });
        return;
      }
      if (lossPct >= 100) {
        resolve({ ok: false, latencyMs: null, lossPct, error: 'timeout' });
        return;
      }
      // ping retornou ≠0 mas teve resposta parcial — trata como degradação,
      // não falha total. Reporta o avg que conseguiu.
      resolve({
        ok: avgMs != null,
        latencyMs: avgMs != null ? Math.round(avgMs * 100) / 100 : null,
        lossPct,
        error: avgMs != null ? null : `exit ${code ?? '?'}`,
      });
    });
    child.on('error', (err) => {
      clearTimeout(killTimer);
      resolve({
        ok: false,
        latencyMs: null,
        lossPct: 100,
        error: err.message,
      });
    });
  });
}
