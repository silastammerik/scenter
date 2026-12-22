/**
 * Mapeamento check-id → como consertar. Define quais checks podem ser
 * auto-aplicados via tool do agent (safeAutomate=true) e o comando
 * shell equivalente pra mostrar quando o user quer rodar manualmente.
 *
 * Princípio: NUNCA marcar `safeAutomate=true` em algo que possa causar
 * lockout do servidor (root_ssh, password_auth, ssh_port, firewall_active
 * com SSH ativo, etc). Esses ficam só com "Ver comando".
 */
import type { AgentToolName, SecurityCheckId } from '@repo/types';
import i18n from '@/i18n';

/** Famílias de distro suportadas. Derivado de `snapshot.osRelease`. */
export type OsFamily = 'debian' | 'rhel' | 'suse' | 'alpine' | 'unknown';

/**
 * Detecta a família da distro a partir da string de `osRelease` (formato
 * `/etc/os-release` PRETTY_NAME normalmente). Heurística substring —
 * suficiente pra escolher entre apt/dnf/zypper.
 */
export function detectOsFamily(osRelease: string | null | undefined): OsFamily {
  if (!osRelease) return 'unknown';
  const s = osRelease.toLowerCase();
  if (/(ubuntu|debian|mint|kali|raspbian|elementary|pop!)/.test(s)) return 'debian';
  if (/(centos|red ?hat|rhel|rocky|alma|fedora|oracle)/.test(s)) return 'rhel';
  if (/(opensuse|sles|suse)/.test(s)) return 'suse';
  if (/alpine/.test(s)) return 'alpine';
  return 'unknown';
}

const OS_LABEL: Record<OsFamily, string> = {
  debian: 'Debian/Ubuntu',
  rhel: 'RHEL/Rocky/Alma/Fedora',
  suse: 'openSUSE/SLE',
  alpine: 'Alpine',
  unknown: 'comandos gerais',
};

/**
 * Traduz um texto do catálogo no idioma ativo (`ops:security_fixes.*`). O
 * texto em pt-BR deste arquivo é a origem e serve de fallback quando a key
 * não existe (ex.: comandos sem comentário, que são iguais em todo idioma).
 * Chamado dentro de `getFix`, ou seja, no render — não em nível de módulo.
 */
function tr(key: string, fallback: string): string {
  return i18n.t(`ops:security_fixes.${key}`, { defaultValue: fallback });
}

export interface SecurityFix {
  /** Comando "default" — usado quando não temos versão específica do OS
   *  ou pra OS desconhecido. Multi-linha, copy-paste-ready. */
  command: string;
  /** Comandos específicos por família de distro. Quando presente e o OS
   *  for detectado, sobrescreve `command`. */
  commandByOs?: Partial<Record<OsFamily, string>>;
  /** Quando true, o frontend exibe botão "Aplicar fix" que enfileira a tool. */
  safeAutomate: boolean;
  /** Tool name a chamar quando safeAutomate=true. */
  tool?: AgentToolName;
  /** Nota explicativa exibida no modal — útil pra os checks perigosos. */
  note?: string;
}

export interface ResolvedFix extends SecurityFix {
  /** Snippet final escolhido com base no OS. */
  resolvedCommand: string;
  /** Label legível do OS escolhido — exibido no header do modal. */
  osLabel: string;
}

export const SECURITY_FIXES: Partial<Record<SecurityCheckId, SecurityFix>> = {
  shadow_perms: {
    command: 'sudo chmod 640 /etc/shadow',
    safeAutomate: true,
    tool: 'sec_fix_shadow_perms',
  },
  sudoers_perms: {
    command: 'sudo visudo -c && sudo chmod 440 /etc/sudoers',
    safeAutomate: true,
    tool: 'sec_fix_sudoers_perms',
    note: 'O agent valida a sintaxe (visudo -c) antes de aplicar — se algo estiver quebrado, o chmod não roda.',
  },
  fail2ban_active: {
    command: 'sudo apt update && sudo apt install -y fail2ban && sudo systemctl enable --now fail2ban',
    commandByOs: {
      debian: `sudo apt update && sudo apt install -y fail2ban
sudo systemctl enable --now fail2ban`,
      rhel: `sudo dnf install -y epel-release fail2ban
sudo systemctl enable --now fail2ban`,
      suse: `sudo zypper install -y fail2ban
sudo systemctl enable --now fail2ban`,
      alpine: `sudo apk add --no-cache fail2ban
sudo rc-update add fail2ban default && sudo rc-service fail2ban start`,
    },
    safeAutomate: true,
    tool: 'sec_install_fail2ban',
  },
  ssh_root_login: {
    command: `# Recomendação: use 'prohibit-password' em vez de 'no'.
# Diferença:
#   no                 → root NÃO pode logar de jeito nenhum por SSH
#   prohibit-password  → root só loga via chave SSH (senha bloqueada)
#
# 'prohibit-password' tem a mesma proteção contra ataques de senha,
# mas mantém acesso de emergência via chave — recomendado pra hosting
# providers e sysadmins. CIS Benchmark e Mozilla SSH Guidelines aceitam
# ambos. Use 'no' só se você TEM CERTEZA que tem outro usuário sudo
# com chave funcionando.

# 1. Garantir que sua chave SSH do root está em /root/.ssh/authorized_keys:
sudo cat /root/.ssh/authorized_keys

# 2. Aplicar:
sudo sed -i 's/^#*PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
sudo sshd -t && { sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd; }`,
    safeAutomate: false,
    note: 'Não automatizado — confirme antes que sua chave SSH do root está em /root/.ssh/authorized_keys (cole no diretório e teste em OUTRA janela).',
  },
  ssh_password_auth: {
    command: `# 1. Garantir que sua chave SSH está em ~/.ssh/authorized_keys e funciona:
ssh -i ~/.ssh/sua_chave user@servidor "echo ok"

# 2. Só então desabilitar password auth:
sudo sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo sshd -t && { sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd; }`,
    safeAutomate: false,
    note: 'Não automatizado — pode causar LOCKOUT se você não tiver chave SSH publicada. Teste o login por chave PRIMEIRO.',
  },
  firewall_active: {
    command: `# IMPORTANTE: libera SSH antes do enable, senão = lockout
sudo ufw allow 22/tcp
sudo ufw enable`,
    commandByOs: {
      debian: `# IMPORTANTE: libera SSH antes do enable, senão = lockout
sudo ufw allow 22/tcp
sudo ufw enable`,
      rhel: `# IMPORTANTE: libera SSH no firewalld antes de subir o serviço
sudo systemctl enable --now firewalld
sudo firewall-cmd --permanent --add-service=ssh
sudo firewall-cmd --reload`,
      suse: `# openSUSE — firewalld funciona igual ao RHEL
sudo systemctl enable --now firewalld
sudo firewall-cmd --permanent --add-service=ssh
sudo firewall-cmd --reload`,
      alpine: `# Alpine usa iptables ou awall direto
sudo apk add iptables
# Defina suas regras antes de qualquer DROP default`,
    },
    safeAutomate: false,
    note: 'Não automatizado — habilitar firewall sem liberar SSH explicitamente causa LOCKOUT imediato. Faça manual e na ordem correta.',
  },
  ssh_port: {
    command: `# 1. Edite sshd_config
sudo sed -i 's/^#*Port .*/Port 2222/' /etc/ssh/sshd_config
sudo sshd -t && { sudo systemctl restart ssh 2>/dev/null || sudo systemctl restart sshd; }

# 2. Teste conexão na nova porta em OUTRA janela antes de fechar a atual`,
    commandByOs: {
      debian: `# 1. Libere a nova porta no firewall PRIMEIRO
sudo ufw allow 2222/tcp   # ou a porta escolhida

# 2. Edite sshd_config
sudo sed -i 's/^#*Port .*/Port 2222/' /etc/ssh/sshd_config
sudo sshd -t && { sudo systemctl restart ssh 2>/dev/null || sudo systemctl restart sshd; }

# 3. Teste conexão na nova porta em OUTRA janela antes de fechar a atual`,
      rhel: `# 1. Libere a nova porta no firewalld PRIMEIRO
sudo firewall-cmd --permanent --add-port=2222/tcp
sudo firewall-cmd --reload

# 2. SELinux precisa autorizar a porta também
sudo semanage port -a -t ssh_port_t -p tcp 2222 || sudo semanage port -m -t ssh_port_t -p tcp 2222

# 3. Edite sshd_config
sudo sed -i 's/^#*Port .*/Port 2222/' /etc/ssh/sshd_config
sudo sshd -t && { sudo systemctl restart ssh 2>/dev/null || sudo systemctl restart sshd; }

# 4. Teste a nova porta em OUTRA janela antes de fechar a atual`,
      suse: `# 1. Libere a nova porta no firewalld
sudo firewall-cmd --permanent --add-port=2222/tcp
sudo firewall-cmd --reload

# 2. Edite sshd_config
sudo sed -i 's/^#*Port .*/Port 2222/' /etc/ssh/sshd_config
sudo sshd -t && { sudo systemctl restart ssh 2>/dev/null || sudo systemctl restart sshd; }

# 3. Teste antes de fechar a sessão atual`,
    },
    safeAutomate: false,
    note: 'Não automatizado — mudar porta SSH sem ajustar firewall ou esquecer de testar a nova porta causa LOCKOUT. Janela de manutenção recomendada.',
  },
  uid_zero_accounts: {
    command: `# 1. Listar contas com UID 0 (devem ser apenas "root"):
awk -F: '$3 == 0 {print $1}' /etc/passwd

# 2. Pra remover uma conta indevida:
sudo userdel <nomedaconta>`,
    safeAutomate: false,
    note: 'Não automatizado — revisão manual obrigatória. Conta extra com UID 0 pode ser legítima (raro) ou backdoor — só você sabe.',
  },
};

export function hasFix(checkId: string): boolean {
  return checkId in SECURITY_FIXES;
}

/**
 * Resolve o fix pra um check + OS. Retorna `resolvedCommand` já escolhido
 * (por OS quando disponível, senão fallback `command`) e `osLabel` legível.
 *
 * `selinux` controla a inclusão do bloco SELinux/semanage no comando do
 * ssh_port em RHEL — quando o host tem SELinux disabled/n/a, mostrar
 * `semanage` confunde (usuário precisa instalar `policycoreutils-python`
 * sem motivo).
 */
export function getFix(
  checkId: string,
  osFamily: OsFamily = 'unknown',
  selinux: string | undefined = undefined,
): ResolvedFix | null {
  const fix = SECURITY_FIXES[checkId as SecurityCheckId];
  if (!fix) return null;
  const perOs = fix.commandByOs?.[osFamily];
  // Os comentários dos comandos são traduzidos; o comando em si é o mesmo.
  // As traduções mantêm o formato "# N. SELinux …" usado pelo strip abaixo.
  let resolved = perOs
    ? tr(`${checkId}.command_${osFamily}`, perOs)
    : tr(`${checkId}.command`, fix.command);

  // Strip SELinux block do ssh_port quando inativo. Match heurístico:
  // remove o comentário "# N. SELinux …" + as 2 linhas seguintes (o `||` fallback).
  if (checkId === 'ssh_port' && osFamily === 'rhel') {
    const selinuxActive = selinux === 'enforcing' || selinux === 'permissive';
    if (!selinuxActive) {
      resolved = resolved
        // remove o bloco SELinux inteiro (comentário + comando semanage de 2 linhas)
        .replace(
          /\n# \d+\. SELinux[\s\S]*?semanage port -m -t ssh_port_t -p tcp \d+\n/,
          '\n',
        )
        // re-numera os passos remanescentes (`# 3.` vira `# 2.`, etc.) pra não
        // ficar "1, 3, 4".
        .replace(/^# 3\. /m, '# 2. ')
        .replace(/^# 4\. /m, '# 3. ');
    }
  }

  return {
    ...fix,
    note: fix.note ? tr(`${checkId}.note`, fix.note) : undefined,
    resolvedCommand: resolved,
    osLabel: perOs ? OS_LABEL[osFamily] : tr('os_unknown', OS_LABEL.unknown),
  };
}
