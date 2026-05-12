#!/usr/bin/env bash
# sCenter agent — heartbeat tick + task worker (long-poll)
#
# Two modes:
#   ./agent.sh tick    — collect OS metrics, POST /api/agent/heartbeat, exit
#   ./agent.sh worker  — long-poll /api/agent/tasks, run tools, POST result
#
# No external deps beyond curl/awk/grep/df/free/uptime — runs on RHEL,
# Debian, Ubuntu, Alma, Rocky, Arch, etc.
set -uo pipefail

AGENT_VERSION="0.6.1"
TOKEN_FILE=/etc/scenter/agent.token
BASE_FILE=/etc/scenter/base

if [ ! -r "$TOKEN_FILE" ]; then
  echo "[sCenter] $TOKEN_FILE não encontrado. Reinstale o agent." >&2
  exit 1
fi
TOKEN="$(cat "$TOKEN_FILE")"
BASE="$(cat "$BASE_FILE" 2>/dev/null || true)"
if [ -z "$BASE" ]; then
  echo "[sCenter] $BASE_FILE não encontrado." >&2
  exit 1
fi

# JSON helpers ─────────────────────────────────────────────────────────────
# We avoid jq to keep the install painless; these escape strings safely for
# JSON output. Numbers are echoed bare (validation happens server-side).
json_escape() {
  local s="${1:-}"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}
jstr() { printf '"%s"' "$(json_escape "$1")"; }
jnum() { local v="${1:-}"; if [ -z "$v" ]; then printf 'null'; else printf '%s' "$v"; fi; }

# Probes ───────────────────────────────────────────────────────────────────

probe_os_release() {
  if [ -r /etc/os-release ]; then
    awk -F= '$1=="PRETTY_NAME"{gsub(/"/,"",$2); print $2; exit}' /etc/os-release
  elif [ -r /etc/redhat-release ]; then
    cat /etc/redhat-release
  fi
}

probe_kernel() { uname -r 2>/dev/null || true; }

probe_uptime() {
  if [ -r /proc/uptime ]; then
    awk '{printf "%d", $1}' /proc/uptime
  fi
}

probe_loadavg() {
  # /proc/loadavg → "0.34 0.42 0.45 1/123 12345"
  if [ -r /proc/loadavg ]; then
    awk '{print $1, $2, $3}' /proc/loadavg
  fi
}

probe_cpu_model()  { awk -F: '/model name/{gsub(/^ +/,"",$2); print $2; exit}' /proc/cpuinfo 2>/dev/null; }
probe_cpu_cores()  { grep -c ^processor /proc/cpuinfo 2>/dev/null; }
probe_cpu_mhz()    { awk -F: '/cpu MHz/{gsub(/^ +/,"",$2); print $2; exit}' /proc/cpuinfo 2>/dev/null; }

probe_mem() {
  # echoes 5 numbers: total used cached swap_total swap_used (KB)
  if [ -r /proc/meminfo ]; then
    awk '
      /^MemTotal:/{t=$2}
      /^MemFree:/{f=$2}
      /^Buffers:/{b=$2}
      /^Cached:/{c=$2}
      /^SReclaimable:/{sr=$2}
      /^SwapTotal:/{st=$2}
      /^SwapFree:/{sf=$2}
      END{
        used = t - f - b - c - sr
        if (used < 0) used = 0
        printf "%d %d %d %d %d", t, used, c+sr, st, st-sf
      }
    ' /proc/meminfo
  fi
}

probe_fd() {
  # /proc/sys/fs/file-nr → "used unused max"
  # Modern kernels report LONG_MAX (~9e18) as "unlimited"; clamp anything
  # above ~2 billion to empty so the backend stores null instead of an int
  # overflow.
  if [ -r /proc/sys/fs/file-nr ]; then
    awk '{
      max = $3
      if (max + 0 > 2000000000) max = ""
      print $1, max
    }' /proc/sys/fs/file-nr
  fi
}

probe_cpu_pct() {
  # Two snapshots of /proc/stat 1s apart, compute (1 - delta_idle/delta_total).
  if [ ! -r /proc/stat ]; then echo ""; return; fi
  local s1 s2
  s1=$(awk '/^cpu /{print $2,$3,$4,$5,$6,$7,$8}' /proc/stat)
  sleep 1
  s2=$(awk '/^cpu /{print $2,$3,$4,$5,$6,$7,$8}' /proc/stat)
  awk -v a="$s1" -v b="$s2" 'BEGIN{
    n=split(a,A); split(b,B)
    t1=0; for(i=1;i<=n;i++) t1+=A[i]
    t2=0; for(i=1;i<=n;i++) t2+=B[i]
    idle=B[4]-A[4]; total=t2-t1
    if (total <= 0) print ""; else printf "%.2f", (1 - idle/total) * 100
  }'
}

probe_conn_count() {
  if command -v ss >/dev/null 2>&1; then
    ss -tun 2>/dev/null | tail -n +2 | wc -l
  elif command -v netstat >/dev/null 2>&1; then
    netstat -tun 2>/dev/null | tail -n +3 | wc -l
  else
    echo ""
  fi
}

probe_ssh_sessions() {
  who 2>/dev/null | wc -l
}

probe_ping_latency() {
  # ping 8.8.8.8 instead of google.com so DNS doesn't add to the latency we
  # report. Two ICMP, take the avg from the rtt summary line.
  if command -v ping >/dev/null 2>&1; then
    ping -W 2 -c 2 -n 8.8.8.8 2>/dev/null \
      | awk -F'/' '/^rtt|^round-trip/{print $5}' \
      | head -1
  fi
}

probe_diskstats_json() {
  # /proc/diskstats columns: major minor name reads_completed reads_merged
  # sectors_read read_ms writes_completed writes_merged sectors_written ...
  # We keep only the highest-level devices (no partitions) — heuristic: skip
  # names that end in a digit if a parent device with the same prefix exists.
  if [ ! -r /proc/diskstats ]; then printf '[]'; return; fi
  awk '
    BEGIN { first=1; printf "[" }
    {
      name=$3; reads=$4; writes=$8; rsect=$6; wsect=$10
      if (name ~ /^(loop|ram|dm-)/) next
      # Skip partitions (sda1, nvme0n1p1) — keep parents (sda, nvme0n1)
      if (name ~ /[0-9]p[0-9]+$/) next
      if (name ~ /[a-z][0-9]+$/) next
      if (!first) printf ","
      first=0
      printf "{\"device\":\"%s\",\"readsCompleted\":%d,\"writesCompleted\":%d,\"sectorsRead\":%d,\"sectorsWritten\":%d}",
        name, reads, writes, rsect, wsect
    }
    END { printf "]" }
  ' /proc/diskstats
}

probe_whm_raw_json() {
  # If cPanel is installed, run a fixed list of whmapi1 endpoints locally and
  # embed each output (already JSON) in a top-level bag. The backend re-parses
  # this exact JSON with the same code that handles HTTPS WHM probes — no
  # token, no TLS, no parser quirks (this is the whole point of running on-host).
  local WHMAPI=/usr/local/cpanel/bin/whmapi1
  if [ ! -x "$WHMAPI" ]; then
    printf 'null'
    return
  fi

  local endpoints=(
    version
    gethostname
    loadavg
    listaccts
    servicestatus
    listips
    php_get_installed_versions
    php_get_handlers
    applist
    backup_destination_list
    listcrts
    listzones
    listresellers
    get_autossl_problems
    exim_mailqueue_count
  )

  printf '{'
  local first=1
  for fn in "${endpoints[@]}"; do
    # Run with a small timeout so a stuck endpoint doesn't hold the whole tick.
    # `timeout` is in coreutils on every supported distro. The 2>/dev/null
    # swallows whmapi1 errors; we test the output below.
    local out
    out=$(timeout 8 "$WHMAPI" --output=jsonpretty "$fn" 2>/dev/null)
    if [ -z "$out" ]; then
      out='null'
    else
      # whmapi1 may emit a leading non-JSON warning line on some builds —
      # discard anything before the first `{` or `[`.
      out=$(printf '%s' "$out" | sed -n '/^[[:space:]]*[{\[]/,$p')
      if [ -z "$out" ]; then out='null'; fi
    fi
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    printf '"%s":%s' "$fn" "$out"
  done
  printf '}'
}

# Plesk: queries SQL na DB local (psa) usando `plesk db`. Plesk CLI cuida da
# auth pro MySQL — não precisamos de credenciais. Saída tab-separated → JSON
# de arrays. Backend tem o parser que converte pros DTOs.
#
# Cada query embute valores NULL como "NULL" (default do mysql client). O
# parser do backend trata "NULL"/"" como nulo.
probe_plesk_raw_json() {
  local PLESK=/usr/sbin/plesk
  if [ ! -x "$PLESK" ]; then
    PLESK=/usr/local/psa/bin/plesk
  fi
  if [ ! -x "$PLESK" ]; then
    printf 'null'
    return
  fi

  # plesk db -Nse "SQL" → output tab-separated, sem header. -N suprime nomes
  # de coluna, -e executa.
  run_query() {
    timeout 8 "$PLESK" db -Nse "$1" 2>/dev/null
  }

  # Converte saída tab-separated em array JSON de arrays. Cada linha é um
  # array de strings. Tabs internos → separação de campos.
  rows_to_json() {
    local first=1
    printf '['
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      if [ "$first" -eq 0 ]; then printf ','; fi
      first=0
      printf '['
      local fld_first=1
      # Split por tab usando bash IFS
      local OLD_IFS="$IFS"
      IFS=$'\t' read -r -a flds <<<"$line"
      IFS="$OLD_IFS"
      local f
      for f in "${flds[@]}"; do
        if [ "$fld_first" -eq 0 ]; then printf ','; fi
        fld_first=0
        # NULL do MySQL vira null JSON; resto é string com escape.
        if [ "$f" = "NULL" ]; then
          printf 'null'
        else
          jstr "$f"
        fi
      done
      printf ']'
    done
    printf ']'
  }

  # Subscriptions = linhas em `domains` que representam hosting real
  # (htype='vrt_hst') ou forwarding (htype='std_fwd'/'frm_fwd'). Subdomínios
  # ficam de fora (htype='none' ou parent_dom_id != 0). Plesk 18 nem sempre
  # usa parent_dom_id=0 pros top-level, então htype é o critério estável.
  # Status: 0=active, qualquer outro indica suspensão.
  # Note: alguns builds do `plesk db` tem comportamento esquisito com IN()+aspas.
  # Trocamos por OR pra ficar imune.
  # `domains` no Plesk 18 não tem traf_bytes — traffic vive em outras
  # tabelas (domainstat/Repository). Por ora bandwidth fica em 0 e voltamos
  # nisso numa iteração futura quando precisar do dado.
  local sub_sql="SELECT d.id, d.name, c.email, c.login, d.cr_date, d.real_size, d.status FROM domains d LEFT JOIN clients c ON d.cl_id = c.id WHERE d.htype = 'vrt_hst' OR d.htype = 'std_fwd' OR d.htype = 'frm_fwd' ORDER BY d.name"
  local dns_sql="SELECT name, displayName, serial FROM dns_zone WHERE type = 'master' ORDER BY name"

  local subs_json dns_json
  subs_json=$(run_query "$sub_sql" | rows_to_json)
  dns_json=$(run_query "$dns_sql" | rows_to_json)

  # Versão (já temos via probe_panels, mas embute aqui pra independência).
  local version
  version=$(awk 'NR==1{print $1}' /usr/local/psa/version 2>/dev/null)

  printf '{"version":%s,"subscriptions":%s,"dnsZones":%s}' \
    "$( [ -n "$version" ] && jstr "$version" || printf 'null' )" \
    "$subs_json" \
    "$dns_json"
}

# Coleta serviços do systemd. Usado pra servidores sem cPanel (Plesk,
# DirectAdmin, agent-only) onde o `services` no Snapshot fica vazio. Pega
# todas as unidades `*.service` enabled — bom proxy pra "instalado e
# pensado pra rodar". Cruzando com is-active marcamos running.
probe_systemd_services_json() {
  if ! command -v systemctl >/dev/null 2>&1; then
    printf '[]'
    return
  fi
  # Lista enabled (static + masked ficam de fora — não dão sinal útil).
  # Saída: "<name>.service <state>" (state = enabled, enabled-runtime, etc).
  local enabled
  enabled=$(systemctl list-unit-files --type=service --state=enabled --no-legend --no-pager 2>/dev/null \
    | awk '{print $1}' | grep -v '@\.service$' | sort -u)
  if [ -z "$enabled" ]; then
    printf '[]'
    return
  fi
  # Pra cada serviço enabled, descobre se está ativo.
  printf '['
  local first=1
  while IFS= read -r svc; do
    [ -z "$svc" ] && continue
    local short state running
    short="${svc%.service}"
    state=$(systemctl is-active "$svc" 2>/dev/null || true)
    running="false"
    [ "$state" = "active" ] && running="true"
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    # Schema do ServerService: name, running, installed, monitored.
    # Não-cPanel: monitored=false (sem watchdog tipo chkservd).
    printf '{"name":%s,"running":%s,"installed":true,"monitored":false}' \
      "$(jstr "$short")" "$running"
  done <<< "$enabled"
  printf ']'
}

probe_panels_json() {
  # Detect installed control panels on the host. The agent only checks for
  # presence + version — credentials come from the user via the UI.
  local first=1
  printf '['

  emit() {
    local kind="$1" version="$2" port="$3"
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    printf '{"kind":"%s","version":%s,"port":%s}' \
      "$kind" \
      "$( [ -n "$version" ] && jstr "$version" || printf 'null' )" \
      "$( [ -n "$port" ] && printf '%s' "$port" || printf 'null' )"
  }

  # cPanel — version lives in /usr/local/cpanel/version
  if [ -f /usr/local/cpanel/version ]; then
    local cpv
    cpv=$(head -n1 /usr/local/cpanel/version 2>/dev/null)
    emit cpanel "$cpv" 2087
  fi

  # Plesk — /usr/local/psa/version or psa CLI
  if [ -f /usr/local/psa/version ]; then
    local plv
    plv=$(awk 'NR==1{print $1}' /usr/local/psa/version 2>/dev/null)
    emit plesk "$plv" 8443
  fi

  # DirectAdmin — /usr/local/directadmin
  if [ -d /usr/local/directadmin ]; then
    local dav=""
    if [ -x /usr/local/directadmin/directadmin ]; then
      dav=$(/usr/local/directadmin/directadmin --version 2>/dev/null | head -n1 | awk '{print $NF}')
    fi
    emit directadmin "$dav" 2222
  fi

  printf ']'
}

probe_mdadm_json() {
  if [ ! -r /proc/mdstat ]; then printf '[]'; return; fi
  if ! grep -q '^md' /proc/mdstat 2>/dev/null; then printf '[]'; return; fi
  # /proc/mdstat is human-formatted; keep parsing simple — name + level + members.
  printf '['
  awk '
    BEGIN{ first=1 }
    /^md/ {
      if (!first) printf ","
      first=0
      name=$1
      level=""
      for (i=2;i<=NF;i++) if ($i ~ /^raid/) level=$i
      members="["
      mfirst=1
      for (i=2;i<=NF;i++) if ($i ~ /^[a-z]+[0-9]+\[/) {
        m=$i; sub(/\[.*$/,"",m)
        members = members (mfirst?"":",") "\"" m "\""
        mfirst=0
      }
      members = members "]"
      printf "{\"name\":\"%s\",\"state\":\"active\",\"level\":\"%s\",\"members\":%s}", name, level, members
    }
  ' /proc/mdstat
  printf ']'
}

# Filesystems → JSON array
probe_filesystems_json() {
  # df -P -k -T excludes special filesystems below; -P stable column layout
  local first=1
  printf '['
  df -P -k -T 2>/dev/null | tail -n +2 | while read -r src fstype total used avail pct mount; do
    case "$fstype" in
      tmpfs|devtmpfs|squashfs|overlay|fuse.lxcfs|cgroup|cgroup2|proc|sysfs|none) continue;;
    esac
    local inodes_used inodes_total
    inodes_used=$(df -P -i "$mount" 2>/dev/null | tail -n 1 | awk '{print $3}')
    inodes_total=$(df -P -i "$mount" 2>/dev/null | tail -n 1 | awk '{print $2}')
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    printf '{"mount":%s,"fs":%s,"totalKB":%s,"usedKB":%s,"inodesTotal":%s,"inodesUsed":%s}' \
      "$(jstr "$mount")" "$(jstr "$fstype")" "$(jnum "$total")" "$(jnum "$used")" \
      "$(jnum "${inodes_total:-}")" "$(jnum "${inodes_used:-}")"
  done
  printf ']'
}

probe_interfaces_json() {
  # /proc/net/dev — skip lo, virtual bridges
  local first=1
  printf '['
  awk 'NR>2{print}' /proc/net/dev 2>/dev/null | while read -r line; do
    local name rx tx
    name=$(printf '%s' "$line" | awk -F: '{gsub(/^ +/,"",$1); print $1}')
    case "$name" in lo|veth*|docker*|br-*|virbr*) continue;; esac
    rx=$(printf '%s' "$line" | awk -F: '{print $2}' | awk '{print $1}')
    tx=$(printf '%s' "$line" | awk -F: '{print $2}' | awk '{print $9}')
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    printf '{"name":%s,"rxBytes":%s,"txBytes":%s}' "$(jstr "$name")" "$(jnum "${rx:-0}")" "$(jnum "${tx:-0}")"
  done
  printf ']'
}

probe_processes_json() {
  # Top 20 by CPU%
  local first=1
  printf '['
  ps -e -o pid=,ppid=,user=,pcpu=,pmem=,rss=,comm= --sort=-pcpu 2>/dev/null | head -n 20 | while read -r pid ppid user pcpu pmem rss comm; do
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    printf '{"pid":%s,"ppid":%s,"user":%s,"cpuPct":%s,"memPct":%s,"rssKB":%s,"cmd":%s}' \
      "$(jnum "$pid")" "$(jnum "$ppid")" "$(jstr "$user")" "$(jnum "$pcpu")" "$(jnum "$pmem")" "$(jnum "${rss:-0}")" "$(jstr "$comm")"
  done
  printf ']'
}

# Security audit ──────────────────────────────────────────────────────────
#
# Roda a cada ~10min (controlado por timestamp em /var/lib/scenter/sec_ts).
# Emite null nos heartbeats intermediários — backend mantém o último válido.

SECURITY_CHECK_INTERVAL=600   # segundos
SECURITY_STATE_DIR=/var/lib/scenter
SECURITY_STATE_FILE="$SECURITY_STATE_DIR/sec_ts"
SECURITY_VERSION=1

# Lê a diretiva efetiva do sshd. Tenta `sshd -T` primeiro (mostra config
# resolvida com includes); fallback pra grep no sshd_config + .d/*.conf
# (case-insensitive, ignora comentários). Echo lower-case do valor ou "".
sshd_effective() {
  local key="$1"
  local val=""
  if command -v sshd >/dev/null 2>&1; then
    val=$(sshd -T 2>/dev/null | awk -v k="${key,,}" 'tolower($1)==k {print $2; exit}')
  fi
  if [ -z "$val" ]; then
    val=$(grep -hiE "^[[:space:]]*${key}[[:space:]]+" /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf 2>/dev/null \
      | grep -v '^[[:space:]]*#' \
      | awk '{print $2; exit}')
  fi
  printf '%s' "${val,,}"
}

# Verifica se o firewall está ativo (qualquer um: ufw, firewalld, nftables).
# Retorna "ufw|firewalld|nftables|none".
detect_firewall() {
  if command -v ufw >/dev/null 2>&1; then
    if ufw status 2>/dev/null | grep -qi '^Status: active'; then
      printf 'ufw'; return
    fi
  fi
  if systemctl is-active --quiet firewalld 2>/dev/null; then
    printf 'firewalld'; return
  fi
  if command -v nft >/dev/null 2>&1; then
    if [ -n "$(nft list ruleset 2>/dev/null)" ]; then
      printf 'nftables'; return
    fi
  fi
  printf 'none'
}

emit_check() {
  # args: id label severity status found expected detail
  printf '{"id":%s,"label":%s,"severity":%s,"status":%s,"found":%s,"expected":%s,"detail":%s}' \
    "$(jstr "$1")" "$(jstr "$2")" "$(jstr "$3")" "$(jstr "$4")" \
    "$( [ -z "$5" ] && printf 'null' || jstr "$5" )" \
    "$( [ -z "$6" ] && printf 'null' || jstr "$6" )" \
    "$( [ -z "$7" ] && printf 'null' || jstr "$7" )"
}

build_security_json() {
  local checks=()
  local val status detail

  # 1) ssh PermitRootLogin
  val=$(sshd_effective PermitRootLogin)
  # without-password é o nome legado de prohibit-password no openssh — mesma
  # semântica: só permite chave, bloqueia senha.
  case "$val" in
    no)                  status=pass ;;
    prohibit-password|without-password|forced-commands-only)
                         status=warn; detail="ainda permite root via chave; ideal é 'no'" ;;
    yes)                 status=fail; detail="root pode logar com senha" ;;
    "")                  status=unknown; detail="sshd não detectado" ;;
    *)                   status=unknown; detail="valor inesperado: $val" ;;
  esac
  checks+=("$(emit_check ssh_root_login "SSH: login do root" high "$status" "${val:-?}" "no" "${detail:-}")")
  detail=""

  # 2) ssh PasswordAuthentication
  val=$(sshd_effective PasswordAuthentication)
  case "$val" in
    no)  status=pass ;;
    yes) status=fail; detail="login por senha habilitado (use chaves)" ;;
    *)   status=unknown ;;
  esac
  checks+=("$(emit_check ssh_password_auth "SSH: autenticação por senha" high "$status" "${val:-?}" "no" "${detail:-}")")
  detail=""

  # 3) ssh Port
  val=$(sshd_effective Port)
  [ -z "$val" ] && val=22
  if [ "$val" = "22" ]; then
    status=warn; detail="porta padrão é alvo fácil de scanners"
  else
    status=pass
  fi
  checks+=("$(emit_check ssh_port "SSH: porta" low "$status" "$val" "≠22" "${detail:-}")")
  detail=""

  # 4) Contas com UID 0
  local uid0
  uid0=$(awk -F: '($3==0){print $1}' /etc/passwd 2>/dev/null | paste -sd ',' -)
  if [ "$uid0" = "root" ]; then
    status=pass
  elif [ -z "$uid0" ]; then
    status=unknown
  else
    status=fail; detail="contas extras com UID 0 são equivalentes a root"
  fi
  checks+=("$(emit_check uid_zero_accounts "Contas com UID 0" high "$status" "${uid0:-?}" "root" "${detail:-}")")
  detail=""

  # 5) Firewall ativo
  val=$(detect_firewall)
  if [ "$val" = "none" ]; then
    status=fail; detail="nenhum firewall ativo (ufw/firewalld/nftables)"
  else
    status=pass
  fi
  checks+=("$(emit_check firewall_active "Firewall ativo" high "$status" "$val" "ativo" "${detail:-}")")
  detail=""

  # 6) fail2ban
  if systemctl is-active --quiet fail2ban 2>/dev/null; then
    status=pass; val=active
  elif command -v fail2ban-client >/dev/null 2>&1; then
    status=warn; val=installed; detail="fail2ban instalado mas serviço inativo"
  else
    status=fail; val=missing; detail="fail2ban não instalado"
  fi
  checks+=("$(emit_check fail2ban_active "fail2ban" medium "$status" "$val" "ativo" "${detail:-}")")
  detail=""

  # 7) /etc/shadow perms
  val=$(stat -c %a /etc/shadow 2>/dev/null)
  case "$val" in
    0|400|600|640) status=pass ;;
    "")           status=unknown ;;
    *)            status=fail; detail="permissão excessiva — alguém não-root pode ler hashes" ;;
  esac
  checks+=("$(emit_check shadow_perms "/etc/shadow: permissões" high "$status" "${val:-?}" "≤640" "${detail:-}")")
  detail=""

  # 8) /etc/sudoers perms
  val=$(stat -c %a /etc/sudoers 2>/dev/null)
  if [ "$val" = "440" ]; then
    status=pass
  elif [ -z "$val" ]; then
    status=unknown
  else
    status=fail; detail="esperado 440"
  fi
  checks+=("$(emit_check sudoers_perms "/etc/sudoers: permissões" medium "$status" "${val:-?}" "440" "${detail:-}")")
  detail=""

  # Junta
  local joined
  joined=$(IFS=','; echo "${checks[*]}")
  printf '{"collectedAt":%s,"version":%d,"checks":[%s]}' \
    "$(jstr "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" "$SECURITY_VERSION" "$joined"
}

# Roda audit se passou >$SECURITY_CHECK_INTERVAL desde a última. Caso
# contrário, emite "null" — backend mantém o último válido.
probe_security_json() {
  mkdir -p "$SECURITY_STATE_DIR" 2>/dev/null || true
  local now last
  now=$(date +%s)
  last=0
  if [ -r "$SECURITY_STATE_FILE" ]; then
    last=$(cat "$SECURITY_STATE_FILE" 2>/dev/null || echo 0)
  fi
  if [ "$((now - last))" -lt "$SECURITY_CHECK_INTERVAL" ]; then
    printf 'null'
    return
  fi
  build_security_json
  echo "$now" > "$SECURITY_STATE_FILE" 2>/dev/null || true
}

# Auto-update ─────────────────────────────────────────────────────────────
#
# No início de cada tick consultamos /agent/version. Se o backend reporta
# uma versão diferente da nossa, baixamos /agent/agent.sh, validamos a
# sintaxe (bash -n) e substituímos /opt/scenter/agent.sh atomicamente.
# Depois disso re-executamos o tick com o script novo (exec) — assim a
# coleta do ciclo atual já usa a versão atualizada.
#
# O worker.service (long-poll) é reiniciado via systemctl pra pegar o
# binário novo; se systemctl falhar, ele só atualiza no próximo restart
# da unit (não é crítico — worker é fail-tolerant).
#
# Lock file evita corrida quando o timer dispara enquanto um update já
# está rolando.

AGENT_SH_PATH=/opt/scenter/agent.sh
UPDATE_LOCK=/run/scenter-agent-update.lock
UPDATE_LOG=/var/log/scenter-agent-update.log

log_update() {
  # Não falha se /var/log não for gravável — best effort.
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" >> "$UPDATE_LOG" 2>/dev/null || true
}

check_for_update() {
  # Pula se já estamos rodando do /tmp ou de um path diferente — caso
  # típico: dev rodando ./agent.sh local. Só auto-atualiza em prod.
  if [ "$(readlink -f "$0" 2>/dev/null)" != "$AGENT_SH_PATH" ]; then
    return 0
  fi

  # Lock — flock pra evitar 2 updates concorrentes (timer + manual).
  exec 9>"$UPDATE_LOCK" 2>/dev/null || return 0
  flock -n 9 || return 0

  local remote
  remote=$(curl -fsS --max-time 5 \
    -H "X-Scenter-Agent: $TOKEN" \
    "$BASE/agent/version" 2>/dev/null | \
    awk -F'"' '/version/{print $4; exit}')

  if [ -z "$remote" ] || [ "$remote" = "$AGENT_VERSION" ]; then
    return 0
  fi

  log_update "update disponível: $AGENT_VERSION → $remote · baixando"

  local tmp="${AGENT_SH_PATH}.new"
  if ! curl -fsS --max-time 30 \
      -H "X-Scenter-Agent: $TOKEN" \
      "$BASE/agent/agent.sh" -o "$tmp"; then
    log_update "ERRO: download falhou — abortando update"
    rm -f "$tmp"
    return 0
  fi

  # Sanity check: tem que ter shebang e a constante AGENT_VERSION na cara.
  if ! head -1 "$tmp" | grep -q '^#!/usr/bin/env bash'; then
    log_update "ERRO: script baixado sem shebang esperado — abortando"
    rm -f "$tmp"
    return 0
  fi
  if ! grep -q '^AGENT_VERSION=' "$tmp"; then
    log_update "ERRO: AGENT_VERSION ausente no script baixado — abortando"
    rm -f "$tmp"
    return 0
  fi

  # Valida sintaxe — bash -n parseia sem executar. Se houver erro, descarta.
  if ! bash -n "$tmp" 2>>"$UPDATE_LOG"; then
    log_update "ERRO: sintaxe inválida no script baixado — abortando"
    rm -f "$tmp"
    return 0
  fi

  chmod +x "$tmp"
  if ! mv -f "$tmp" "$AGENT_SH_PATH"; then
    log_update "ERRO: não consegui sobrescrever $AGENT_SH_PATH"
    rm -f "$tmp"
    return 0
  fi

  log_update "atualizado pra $remote · re-exec do tick"

  # Reinicia o worker (long-poll) pra pegar o novo binário. Se falhar, segue
  # — worker pega no próximo restart da unit.
  systemctl restart scenter-worker.service 2>/dev/null || true

  # Solta o lock antes do exec (filehandle 9 sobrevive ao exec, mas o lock
  # é liberado quando o fd fecha — no exec ele fica aberto até o processo
  # novo terminar, o que é OK).
  exec "$AGENT_SH_PATH" "$@"
}

# Package updates ─────────────────────────────────────────────────────────
#
# Coleta a lista de pacotes pendentes do cache local. A cada 24h o agent
# refresca os metadados (apt update / zypper ref) automaticamente; demais
# coletas leem só cache (rápido). Cadência da coleta em si: 1h — menos que
# isso é desperdício, o cache não muda tão rápido.
#
# Distros suportadas (detectadas por /etc/os-release ID/ID_LIKE):
#   apt    → Debian, Ubuntu, derivados
#   dnf    → RHEL, AlmaLinux, Rocky, Fedora (preferido sobre yum)
#   yum    → CentOS 7 e legados
#   zypper → openSUSE

PKG_INTERVAL=3600        # 1h entre coletas
PKG_REFRESH_INTERVAL=86400  # 24h entre refresh de metadados
PKG_STATE_DIR=/var/lib/scenter
PKG_STATE_FILE="$PKG_STATE_DIR/pkg_ts"
PKG_REFRESH_FILE="$PKG_STATE_DIR/pkg_refresh_ts"

detect_pkg_manager() {
  if command -v apt-get >/dev/null 2>&1 && command -v apt >/dev/null 2>&1; then
    printf 'apt'; return
  fi
  if command -v dnf >/dev/null 2>&1; then
    printf 'dnf'; return
  fi
  if command -v yum >/dev/null 2>&1; then
    printf 'yum'; return
  fi
  if command -v zypper >/dev/null 2>&1; then
    printf 'zypper'; return
  fi
  printf 'unknown'
}

# Refresh dos metadados — caro (rede). Marca timestamp pra controlar ciclo.
# force=1 pula a verificação de janela (usado pela tool de refresh manual).
pkg_refresh_if_due() {
  local mgr="$1" force="${2:-0}"
  local now last
  now=$(date +%s)
  last=0
  if [ -r "$PKG_REFRESH_FILE" ]; then
    last=$(cat "$PKG_REFRESH_FILE" 2>/dev/null || echo 0)
  fi
  if [ "$force" -eq 0 ] && [ "$((now - last))" -lt "$PKG_REFRESH_INTERVAL" ]; then
    return 0
  fi
  case "$mgr" in
    apt)    timeout 120 apt-get update -q >/dev/null 2>&1 ;;
    dnf)    timeout 120 dnf -q makecache >/dev/null 2>&1 ;;
    yum)    timeout 120 yum -q makecache >/dev/null 2>&1 ;;
    zypper) timeout 120 zypper -q --non-interactive ref >/dev/null 2>&1 ;;
  esac
  echo "$now" > "$PKG_REFRESH_FILE" 2>/dev/null || true
}

# Lê a lista de updates do cache. Cada linha emitida: name<tab>current<tab>
# available<tab>repo<tab>security(0|1). Stdout para o caller transformar.
pkg_list_apt() {
  # apt list --upgradable: linhas no formato
  # "pkg/repo,now [extra] 1.2.3-1 arch [upgradable from: 1.2.2-1]"
  apt list --upgradable 2>/dev/null | tail -n +2 | while IFS= read -r line; do
    [ -z "$line" ] && continue
    local name repo available current sec
    name=$(printf '%s' "$line" | awk -F'/' '{print $1}')
    repo=$(printf '%s' "$line" | awk -F'/' '{print $2}' | awk '{print $1}' | tr -d ',')
    available=$(printf '%s' "$line" | awk '{print $2}')
    current=$(printf '%s' "$line" | sed -n 's/.*upgradable from:[[:space:]]*\([^]]*\)\].*/\1/p' | xargs)
    # apt marca security/updates no repo: ex.: "jammy-security" ou "jammy-updates"
    case "$repo" in
      *-security*) sec=1 ;;
      *)           sec=0 ;;
    esac
    [ -z "$name" ] && continue
    printf '%s\t%s\t%s\t%s\t%s\n' "$name" "${current:-}" "$available" "${repo:-}" "$sec"
  done
}

pkg_list_dnf() {
  # dnf check-update sai com código 100 quando há updates — || true neutraliza.
  # Saída típica:
  #   Last metadata expiration check: 0:01:23 ago on Wed 23 Aug...
  #
  #   bash.x86_64                4.4.20-5.el8_10                baseos
  #   curl.x86_64                7.61.1-34.el8_10.3             baseos
  #
  # Estratégia: aceitar só linhas com EXATAMENTE 3 campos onde campo 1
  # contém "." (name.arch) e campo 2 começa com dígito (versão).
  local out sec_set
  out=$(dnf -q check-update 2>/dev/null || true)
  sec_set=$(dnf -q updateinfo list security 2>/dev/null | awk 'NF>=3 {print $3}' | sort -u)
  printf '%s\n' "$out" | awk -v sec="$sec_set" '
    BEGIN { n=split(sec, arr, "\n"); for(i=1;i<=n;i++) if(arr[i]!="") S[arr[i]]=1 }
    NF==3 && $1 ~ /\./ && $2 ~ /^[0-9]/ {
      name=$1; sub(/\.[^.]+$/, "", name);
      issec=(S[$1]) ? 1 : 0;
      printf "%s\t\t%s\t%s\t%d\n", name, $2, $3, issec
    }'
}

pkg_list_yum() {
  local out
  out=$(yum -q check-update 2>/dev/null || true)
  printf '%s\n' "$out" | awk '
    NF==3 && $1 ~ /\./ && $2 ~ /^[0-9]/ {
      name=$1; sub(/\.[^.]+$/, "", name);
      printf "%s\t\t%s\t%s\t0\n", name, $2, $3
    }'
}

pkg_list_zypper() {
  # zypper -q lu: tabela "S | Repository | Name | Current Version | Available
  # Version | Arch". Pipe-separated; -q suprime warnings.
  zypper -q lu 2>/dev/null | awk -F'|' 'NR>2 {
    gsub(/^[[:space:]]+|[[:space:]]+$/,"",$2);
    gsub(/^[[:space:]]+|[[:space:]]+$/,"",$3);
    gsub(/^[[:space:]]+|[[:space:]]+$/,"",$4);
    gsub(/^[[:space:]]+|[[:space:]]+$/,"",$5);
    if ($3=="") next;
    sec = ($2 ~ /SLE-Security|SUSE-Security/) ? 1 : 0;
    printf "%s\t%s\t%s\t%s\t%d\n", $3, $4, $5, $2, sec;
  }'
}

probe_package_updates_json() {
  # Função guarda — captura saída E stderr. Se algo escapar do esperado,
  # grava em /tmp pra debug e emite null.
  local out err
  err=/tmp/.scenter-pkg-err
  out=$(_build_pkg_report 2>"$err") || out=""
  # Persiste o último report bruto (válido ou não) pra debug via task.
  printf '%s' "$out" > /tmp/.scenter-pkg-last 2>/dev/null || true
  case "$out" in
    null) printf 'null' ;;
    '{'*'}') printf '%s' "$out" ;;
    *) printf 'null' ;;
  esac
}

_build_pkg_report() {
  mkdir -p "$PKG_STATE_DIR" 2>/dev/null || true
  local now last
  now=$(date +%s)
  last=0
  if [ -r "$PKG_STATE_FILE" ]; then
    last=$(cat "$PKG_STATE_FILE" 2>/dev/null || echo 0)
  fi
  if [ "$((now - last))" -lt "$PKG_INTERVAL" ]; then
    printf 'null'
    return
  fi

  local mgr distro_id
  mgr=$(detect_pkg_manager)
  distro_id=$(awk -F= '$1=="ID"{gsub(/"/,"",$2); print $2; exit}' /etc/os-release 2>/dev/null || echo "")

  if [ "$mgr" = "unknown" ]; then
    printf '{"collectedAt":%s,"lastRefreshedAt":null,"manager":"unknown","distro":%s,"updates":[],"error":%s}' \
      "$(jstr "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" \
      "$( [ -n "$distro_id" ] && jstr "$distro_id" || printf 'null' )" \
      "$(jstr "nenhum gerenciador de pacotes suportado")"
    echo "$now" > "$PKG_STATE_FILE" 2>/dev/null || true
    return
  fi

  pkg_refresh_if_due "$mgr" 0 || true

  # Lista — qualquer falha vira lista vazia (não invalida o report).
  local lines=""
  case "$mgr" in
    apt)    lines=$(pkg_list_apt 2>/dev/null || true) ;;
    dnf)    lines=$(pkg_list_dnf 2>/dev/null || true) ;;
    yum)    lines=$(pkg_list_yum 2>/dev/null || true) ;;
    zypper) lines=$(pkg_list_zypper 2>/dev/null || true) ;;
  esac

  # Emite array JSON. Uso `printf | while` (em vez de heredoc <<<) pra evitar
  # qualquer issue com terminação de linhas e pra ler mesmo se $lines for "".
  local updates_json
  # IMPORTANTE: a função `esc` precisa ser declarada no top-level do programa
  # awk, não dentro de um bloco — senão é syntax error e o awk aborta sem
  # imprimir nada (output vazio → JSON do heartbeat fica malformado).
  updates_json=$(printf '%s\n' "$lines" | awk -F'\t' '
    function esc(s) {
      gsub(/\\/, "\\\\", s);
      gsub(/"/,  "\\\"", s);
      gsub(/\t/, "\\t", s);
      gsub(/\n/, "\\n", s);
      return s
    }
    BEGIN { printf "["; first=1 }
    NF>=5 && $1!="" {
      if (!first) printf ",";
      first=0;
      cur = ($2=="") ? "null" : "\"" esc($2) "\"";
      rep = ($4=="") ? "null" : "\"" esc($4) "\"";
      sec = ($5=="1") ? "true" : "false";
      printf "{\"name\":\"%s\",\"current\":%s,\"available\":\"%s\",\"repo\":%s,\"security\":%s}", \
        esc($1), cur, esc($3), rep, sec;
    }
    END { printf "]" }
  ')

  local refreshed_iso="null"
  if [ -r "$PKG_REFRESH_FILE" ]; then
    local rts
    rts=$(cat "$PKG_REFRESH_FILE" 2>/dev/null || echo "")
    if [ -n "$rts" ]; then
      local iso
      iso=$(date -u -d "@$rts" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo "")
      [ -n "$iso" ] && refreshed_iso=$(jstr "$iso")
    fi
  fi

  printf '{"collectedAt":%s,"lastRefreshedAt":%s,"manager":%s,"distro":%s,"updates":%s,"error":null}' \
    "$(jstr "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" \
    "$refreshed_iso" \
    "$(jstr "$mgr")" \
    "$( [ -n "$distro_id" ] && jstr "$distro_id" || printf 'null' )" \
    "$updates_json"
  echo "$now" > "$PKG_STATE_FILE" 2>/dev/null || true
}

# Tick: build heartbeat JSON and POST it ──────────────────────────────────

build_heartbeat() {
  local hostname os_release kernel uptime
  hostname=$(hostname 2>/dev/null || echo unknown)
  os_release=$(probe_os_release)
  kernel=$(probe_kernel)
  uptime=$(probe_uptime)

  local la1 la5 la15
  read -r la1 la5 la15 <<< "$(probe_loadavg || echo)"

  local cpu_model cpu_cores cpu_mhz
  cpu_model=$(probe_cpu_model)
  cpu_cores=$(probe_cpu_cores)
  cpu_mhz=$(probe_cpu_mhz)

  local ram_t ram_u ram_c swap_t swap_u
  read -r ram_t ram_u ram_c swap_t swap_u <<< "$(probe_mem || echo)"

  local fd_used fd_max
  read -r fd_used fd_max <<< "$(probe_fd || echo)"

  local fs_json if_json proc_json ds_json md_json panels_json whm_json plesk_json sec_json pkg_json svc_json
  fs_json=$(probe_filesystems_json)
  if_json=$(probe_interfaces_json)
  proc_json=$(probe_processes_json)
  ds_json=$(probe_diskstats_json)
  md_json=$(probe_mdadm_json)
  panels_json=$(probe_panels_json)
  whm_json=$(probe_whm_raw_json)
  plesk_json=$(probe_plesk_raw_json)
  sec_json=$(probe_security_json)
  pkg_json=$(probe_package_updates_json)
  svc_json=$(probe_systemd_services_json)

  local cpu_pct conn_count ssh_sessions ping_ms
  cpu_pct=$(probe_cpu_pct)
  conn_count=$(probe_conn_count)
  ssh_sessions=$(probe_ssh_sessions)
  ping_ms=$(probe_ping_latency)

  cat <<JSON
{
  "agentVersion": $(jstr "$AGENT_VERSION"),
  "hostname": $(jstr "$hostname"),
  "osRelease": $(jstr "$os_release"),
  "kernel": $(jstr "$kernel"),
  "uptimeSec": $(jnum "${uptime:-}"),
  "loadAvg1": $(jnum "${la1:-}"),
  "loadAvg5": $(jnum "${la5:-}"),
  "loadAvg15": $(jnum "${la15:-}"),
  "cpuModel": $(jstr "$cpu_model"),
  "cpuCores": $(jnum "${cpu_cores:-}"),
  "cpuMHz": $(jnum "${cpu_mhz:-}"),
  "cpuPct": $(jnum "${cpu_pct:-}"),
  "ramTotalKB": $(jnum "${ram_t:-}"),
  "ramUsedKB": $(jnum "${ram_u:-}"),
  "ramCachedKB": $(jnum "${ram_c:-}"),
  "swapTotalKB": $(jnum "${swap_t:-}"),
  "swapUsedKB": $(jnum "${swap_u:-}"),
  "fdUsed": $(jnum "${fd_used:-}"),
  "fdMax": $(jnum "${fd_max:-}"),
  "pingLatencyMs": $(jnum "${ping_ms:-}"),
  "connCount": $(jnum "${conn_count:-}"),
  "sshSessions": $(jnum "${ssh_sessions:-}"),
  "filesystems": ${fs_json},
  "interfaces": ${if_json},
  "processes": ${proc_json},
  "diskstats": ${ds_json},
  "mdadm": ${md_json},
  "panels": ${panels_json},
  "whmRaw": ${whm_json},
  "pleskRaw": ${plesk_json},
  "securityAudit": ${sec_json},
  "packageUpdates": ${pkg_json},
  "systemdServices": ${svc_json}
}
JSON
}

post_heartbeat() {
  local body
  body="$(build_heartbeat)"
  curl -fsS --max-time 30 \
    -X POST \
    -H "Content-Type: application/json" \
    -H "X-Scenter-Agent: $TOKEN" \
    --data-binary "$body" \
    "$BASE/api/agent/heartbeat" >/dev/null
}

# Worker — long-poll for tasks and run tools ──────────────────────────────

run_tool() {
  local tool="$1"
  local params="$2"
  case "$tool" in
    ping)
      printf '{"pong":true,"agentVersion":%s,"hostname":%s}' "$(jstr "$AGENT_VERSION")" "$(jstr "$(hostname)")"
      ;;
    list_processes)
      probe_processes_json
      ;;
    tail_log)
      # Read "path" from params (very limited: must exist and be readable, max 200 lines)
      local path
      path=$(printf '%s' "$params" | sed -n 's/.*"path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
      if [ -z "$path" ] || [ ! -r "$path" ]; then
        printf '{"error":"path inválido ou ilegível"}'
        return
      fi
      local content
      content=$(tail -n 200 "$path" 2>/dev/null | head -c 64000)
      printf '{"path":%s,"lines":%s}' "$(jstr "$path")" "$(jstr "$content")"
      ;;
    package_updates_refresh)
      local mgr
      mgr=$(detect_pkg_manager)
      if [ "$mgr" = "unknown" ]; then
        printf '{"error":"nenhum gerenciador suportado"}'
        return
      fi
      pkg_refresh_if_due "$mgr" 1
      rm -f "$PKG_STATE_FILE" 2>/dev/null || true
      # Roda o _build_pkg_report inteiro e mostra: (a) tamanho da lista raw,
      # (b) primeiras 400 chars do JSON gerado, (c) stderr capturado.
      local lines diag_count last_json last_err
      case "$mgr" in
        apt)    lines=$(pkg_list_apt 2>&1) ;;
        dnf)    lines=$(pkg_list_dnf 2>&1) ;;
        yum)    lines=$(pkg_list_yum 2>&1) ;;
        zypper) lines=$(pkg_list_zypper 2>&1) ;;
      esac
      diag_count=$(printf '%s\n' "$lines" | grep -c .)
      # Força um build agora pra capturar JSON+erro no /tmp.
      rm -f "$PKG_STATE_FILE" 2>/dev/null || true
      probe_package_updates_json >/dev/null 2>&1 || true
      last_json=$(head -c 400 /tmp/.scenter-pkg-last 2>/dev/null || echo "")
      last_err=$(head -c 400 /tmp/.scenter-pkg-err 2>/dev/null || echo "")
      # IMPORTANTE: zera pkg_ts de novo pra o próximo HEARTBEAT (não a task)
      # gerar o report e enviá-lo no payload. Caso contrário ele pula por
      # achar que ainda está dentro da janela de 1h.
      rm -f "$PKG_STATE_FILE" 2>/dev/null || true
      printf '{"ok":true,"manager":%s,"diagCount":%s,"lastJson":%s,"lastErr":%s}' \
        "$(jstr "$mgr")" "$(jnum "$diag_count")" "$(jstr "$last_json")" "$(jstr "$last_err")"
      ;;
    package_apply_updates)
      # Aplica updates não-interativamente com streaming de log. Comando real
      # escreve em logfile; watcher em background lê deltas e posta pro
      # /tasks/:id/append a cada 1.5s — frontend faz polling e renderiza
      # como terminal ao vivo.
      local mgr exit_code task_id logfile watch_pid
      mgr=$(detect_pkg_manager)
      task_id="${SCENTER_TASK_ID:-}"
      if [ "$mgr" = "unknown" ]; then
        printf '{"error":"nenhum gerenciador suportado"}'
        return
      fi
      logfile="/tmp/.scenter-apply-${task_id:-$$}.log"
      : > "$logfile"

      # Watcher em background — só ativa se temos task_id (não é pra falhar
      # quando tool é executada sem contexto de task, ex.: dry-run).
      if [ -n "$task_id" ]; then
        (
          local last_pos=0 size chunk
          while [ -e "$logfile" ]; do
            sleep 1.5
            size=$(stat -c%s "$logfile" 2>/dev/null || echo 0)
            if [ "$size" -gt "$last_pos" ]; then
              chunk=$(tail -c +$((last_pos + 1)) "$logfile" 2>/dev/null | head -c 16000)
              last_pos="$size"
              if [ -n "$chunk" ]; then
                curl -fsS --max-time 5 -X POST \
                  -H "X-Scenter-Agent: $TOKEN" \
                  -H "Content-Type: application/json" \
                  --data-binary "{\"append\":$(jstr "$chunk")}" \
                  "$BASE/api/agent/tasks/${task_id}/append" >/dev/null 2>&1 || true
              fi
            fi
          done
        ) &
        watch_pid=$!
      fi

      # Roda o comando — redireciona stdout+stderr pro logfile (capturado
      # pelo watcher).
      case "$mgr" in
        apt)
          DEBIAN_FRONTEND=noninteractive timeout 1800 apt-get -y \
            -o Dpkg::Options::='--force-confdef' \
            -o Dpkg::Options::='--force-confold' \
            upgrade >"$logfile" 2>&1 || exit_code=$?
          ;;
        dnf)
          timeout 1800 dnf -y upgrade >"$logfile" 2>&1 || exit_code=$?
          ;;
        yum)
          timeout 1800 yum -y update >"$logfile" 2>&1 || exit_code=$?
          ;;
        zypper)
          timeout 1800 zypper --non-interactive update >"$logfile" 2>&1 || exit_code=$?
          ;;
      esac
      exit_code=${exit_code:-0}

      # Última leva — força o watcher a empurrar qualquer chunk pendente
      # antes de matar (sleep dá tempo do ciclo de 1.5s acontecer).
      sleep 2
      if [ -n "${watch_pid:-}" ]; then
        kill "$watch_pid" 2>/dev/null || true
        wait "$watch_pid" 2>/dev/null || true
      fi

      # Resumo compacto pro output da task (mantém compat com modal de
      # resultado). O log completo já está no outputLog do servidor.
      local head_out tail_out
      head_out=$(head -c 2000 "$logfile" 2>/dev/null)
      tail_out=$(tail -c 6000 "$logfile" 2>/dev/null)
      rm -f "$logfile"

      # Invalida cache do probe + marca lastRefreshedAt.
      rm -f "$PKG_STATE_FILE" 2>/dev/null || true
      date +%s > "$PKG_REFRESH_FILE" 2>/dev/null || true

      printf '{"ok":%s,"manager":%s,"exitCode":%s,"head":%s,"tail":%s}' \
        "$( [ "$exit_code" = "0" ] && printf 'true' || printf 'false' )" \
        "$(jstr "$mgr")" \
        "$(jnum "$exit_code")" \
        "$(jstr "$head_out")" \
        "$(jstr "$tail_out")"
      ;;
    plesk_login)
      # Gera uma URL SSO de uso único pra o painel admin do Plesk. O comando
      # `plesk login` retorna 1 ou 2 linhas: a primeira é uma URL completa
      # tipo "https://server:8443/login?secret=...". É efêmera (~3min).
      local PLESK=/usr/sbin/plesk
      if [ ! -x "$PLESK" ]; then PLESK=/usr/local/psa/bin/plesk; fi
      if [ ! -x "$PLESK" ]; then
        printf '{"error":"plesk CLI não encontrado neste servidor"}'
        return
      fi
      local out url err
      out=$(timeout 10 "$PLESK" login 2>/tmp/.plesk_login_err)
      err=$(cat /tmp/.plesk_login_err 2>/dev/null | head -c 300)
      rm -f /tmp/.plesk_login_err
      # Pega a primeira linha que pareça URL (começa com http).
      url=$(printf '%s\n' "$out" | grep -m1 '^https\?://' | tr -d '\r\n')
      if [ -z "$url" ]; then
        printf '{"error":%s,"stderr":%s}' "$(jstr "saída inesperada do plesk login")" "$(jstr "$err")"
        return
      fi
      printf '{"url":%s}' "$(jstr "$url")"
      ;;
    *)
      printf '{"error":"tool desconhecida"}'
      ;;
  esac
}

worker_loop() {
  while true; do
    # Long-poll the queue. Backend waits up to 25s before returning {task:null}
    local resp
    resp=$(curl -fsS --max-time 60 \
      -H "X-Scenter-Agent: $TOKEN" \
      "$BASE/api/agent/tasks" 2>/dev/null) || { sleep 5; continue; }

    # Extract task id and tool with sed (no jq dependency).
    local task_id tool params
    task_id=$(printf '%s' "$resp" | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p' | head -n1)
    if [ -z "$task_id" ]; then
      sleep 1
      continue
    fi
    tool=$(printf '%s' "$resp" | sed -n 's/.*"tool"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)
    params=$(printf '%s' "$resp" | sed -n 's/.*"params"[[:space:]]*:[[:space:]]*\({[^}]*}\).*/\1/p' | head -n1)

    local started ended duration output ok=true
    started=$(date +%s%N)
    # Exporta task_id pra tools que querem fazer streaming de log via
    # POST /tasks/:id/append (ex.: package_apply_updates).
    export SCENTER_TASK_ID="$task_id"
    output=$(run_tool "$tool" "${params:-{}}" 2>&1) || ok=false
    unset SCENTER_TASK_ID
    ended=$(date +%s%N)
    duration=$(( (ended - started) / 1000000 ))

    # output may be a JSON object or scalar — wrap as raw if it parses, else string
    local result
    if printf '%s' "$output" | head -c 1 | grep -q '[{[]'; then
      result="$output"
    else
      result="$(jstr "$output")"
    fi

    curl -fsS --max-time 30 \
      -X POST \
      -H "Content-Type: application/json" \
      -H "X-Scenter-Agent: $TOKEN" \
      --data-binary "{\"ok\":${ok},\"output\":${result},\"durationMs\":${duration}}" \
      "$BASE/api/agent/tasks/${task_id}/complete" >/dev/null 2>&1 || true
  done
}

case "${1:-tick}" in
  tick)
    # Auto-update primeiro — se houver versão nova, esta linha re-executa o
    # script com a nova versão (exec) e nunca retorna. Se não houver update
    # ou der erro, segue normalmente pro post_heartbeat.
    check_for_update "$@"
    post_heartbeat
    ;;
  worker) worker_loop ;;
  *)      echo "uso: $0 {tick|worker}" >&2; exit 2 ;;
esac
