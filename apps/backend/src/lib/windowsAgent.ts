import { z } from 'zod';

/**
 * Tudo que é específico do agente Windows (agent.ps1) e não depende de
 * banco: schema do bloco `windows` do heartbeat, ferramentas suportadas e
 * a separação entre a ficha do sistema (vai em todo heartbeat) e o
 * inventário (hotfixes + programas, enviado a cada 6h).
 */

export type OsFamily = 'linux' | 'windows';

export const windowsInfoSchema = z.object({
  /** "10.0.20348" */
  version: z.string().max(40).nullable().optional(),
  /** "10.0.20348.2849" (versão + UBR) — o que o matcher da MSRC compara. */
  build: z.string().max(40).nullable().optional(),
  /** "21H2" */
  displayVersion: z.string().max(40).nullable().optional(),
  /** "ServerStandard" */
  edition: z.string().max(80).nullable().optional(),
  /** "Server", "Server Core" ou "Client" */
  installType: z.string().max(40).nullable().optional(),
  isServer: z.boolean().optional(),
  domain: z.string().max(255).nullable().optional(),
  partOfDomain: z.boolean().optional(),
  psVersion: z.string().max(40).nullable().optional(),
  hotfixes: z
    .array(
      z.object({
        id: z.string().max(40),
        description: z.string().max(120).nullable().optional(),
        installedOn: z.string().max(40).nullable().optional(),
      }),
    )
    .max(2000)
    .optional(),
  software: z
    .array(
      z.object({
        name: z.string().max(200),
        version: z.string().max(80).nullable().optional(),
        publisher: z.string().max(120).nullable().optional(),
        arch: z.string().max(10).nullable().optional(),
      }),
    )
    .max(2000)
    .optional(),
});

export type WindowsHeartbeatInfo = z.infer<typeof windowsInfoSchema>;

export interface WindowsInventory {
  collectedAt: string;
  hotfixes: NonNullable<WindowsHeartbeatInfo['hotfixes']>;
  software: NonNullable<WindowsHeartbeatInfo['software']>;
}

/**
 * Família do sistema a partir do heartbeat. Agentes Linux antigos não
 * mandam `osFamily`, então a ausência significa Linux.
 */
export function deriveOsFamily(h: { osFamily?: string | null; windows?: unknown }): OsFamily {
  if (h.osFamily === 'windows') return 'windows';
  if (h.osFamily == null && h.windows != null) return 'windows';
  return 'linux';
}

/**
 * Separa a ficha (pequena, todo heartbeat) do inventário (grande, a cada
 * 6h). `inventory` é null quando o heartbeat não trouxe nenhuma das listas.
 */
export function splitWindowsInfo(
  info: WindowsHeartbeatInfo | null | undefined,
  now: Date,
): { info: Omit<WindowsHeartbeatInfo, 'hotfixes' | 'software'> | null; inventory: WindowsInventory | null } {
  if (!info) return { info: null, inventory: null };
  const { hotfixes, software, ...rest } = info;
  const inventory =
    hotfixes !== undefined || software !== undefined
      ? { collectedAt: now.toISOString(), hotfixes: hotfixes ?? [], software: software ?? [] }
      : null;
  return { info: rest, inventory };
}

/**
 * Ferramentas que o agent.ps1 implementa. As demais são específicas de
 * Linux (SSH, sudoers, shadow, fail2ban, unattended-upgrades, cPanel,
 * Plesk) e são recusadas na API antes de virar uma task que o agente
 * responderia com "ferramenta desconhecida".
 */
export const WINDOWS_AGENT_TOOLS: ReadonlySet<string> = new Set([
  'ping',
  'list_processes',
  'package_updates_refresh',
  'package_apply_updates',
  'package_apply_one',
  'security_refresh',
  'run_shell',
]);

export function isToolSupportedOn(osFamily: string | null | undefined, tool: string): boolean {
  if (osFamily !== 'windows') return true;
  return WINDOWS_AGENT_TOOLS.has(tool);
}

/** Identificador de update do Windows aceito por `package_apply_one`. */
export const WINDOWS_UPDATE_ID_RE =
  /^(KB\d{4,8}|[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})$/;

/** Comando de instalação mostrado no painel (PowerShell elevado). */
export function windowsInstallCommand(base: string, token?: string | null): string {
  const url = token
    ? `${base}/agent/install.ps1?token=${token}`
    : `${base}/agent/install.ps1`;
  return `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm "${url}" | iex`;
}
