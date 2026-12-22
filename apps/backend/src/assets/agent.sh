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

AGENT_VERSION="0.13.0"
TOKEN_FILE=/etc/scenter/agent.token
BASE_FILE=/etc/scenter/base

# ─── Uninstall ─────────────────────────────────────────────────────────────
# Remove o agent por completo. Tratado ANTES do guard do token pra funcionar
# mesmo num install parcial (sem token/base) ou numa 2ª execução. Remove só o
# que o installer criou — pacotes de sistema (curl/cron/needrestart) ficam.
do_uninstall() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "[sCenter] --uninstall precisa rodar como root (sudo)" >&2
    exit 1
  fi
  echo "[sCenter] removendo o agent…"

  # Units systemd — para, desabilita, remove os arquivos e limpa estado de falha.
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now scenter-tick.timer     2>/dev/null || true
    systemctl disable --now scenter-worker.service 2>/dev/null || true
    systemctl stop          scenter-tick.service   2>/dev/null || true
    rm -f /etc/systemd/system/scenter-tick.service \
          /etc/systemd/system/scenter-tick.timer \
          /etc/systemd/system/scenter-worker.service
    systemctl daemon-reload 2>/dev/null || true
    systemctl reset-failed  scenter-tick.service scenter-tick.timer scenter-worker.service 2>/dev/null || true
  fi

  # Linha de cron (fallback em hosts sem systemd).
  if command -v crontab >/dev/null 2>&1; then
    ( crontab -u root -l 2>/dev/null | grep -v 'scenter/agent.sh' || true ) | crontab -u root - 2>/dev/null || true
  fi

  # Binário, config e estado.
  rm -rf /opt/scenter /etc/scenter /var/lib/scenter
  # Logs/lock/pid que o agent grava fora dos dirs acima — remoção completa.
  rm -f /var/log/scenter-agent-update.log /var/log/scenter-cpanel-upgrade.log \
        /run/scenter-agent-update.lock /var/run/scenter-cpanel-upgrade.pid

  echo "[sCenter] agent removido. O servidor sai do painel quando o heartbeat expirar."
  exit 0
}

# Roda cedo — não exige token/base (funciona em install parcial/repetido).
case "${1:-}" in
  --uninstall|uninstall) do_uninstall ;;
esac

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

# IP "primário" do servidor — o que ele usa pra sair pra internet. Pega via
# `ip route get` (kernel decide a rota); fallback pra `hostname -I` (1ª
# coluna). Vazio se nenhum dos dois funcionar (container sem rede).
probe_primary_ip() {
  local ip
  if command -v ip >/dev/null 2>&1; then
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null \
      | awk '{for (i=1;i<=NF;i++) if ($i=="src") {print $(i+1); exit}}')
    [ -n "$ip" ] && { printf '%s' "$ip"; return; }
  fi
  if command -v hostname >/dev/null 2>&1; then
    ip=$(hostname -I 2>/dev/null | awk '{print $1}')
    [ -n "$ip" ] && { printf '%s' "$ip"; return; }
  fi
}

# IP PÚBLICO (v4 + v6) — o primary_ip costuma ser privado (NAT). Perguntamos pro
# próprio backend do sCenter qual IP ele enxerga, forçando -4 e -6 separadamente
# (o Cloudflare repassa o CF-Connecting-IP). Cacheado ~6h (IP público muda raro)
# pra não fazer curl extra todo heartbeat. Saída: "v4|v6" (campos podem ser "").
PUBIP_STATE_FILE=/var/lib/scenter/pubip_ts
PUBIP_CACHE_FILE=/var/lib/scenter/pubip_cache
PUBIP_INTERVAL=21600 # 6h

probe_public_ips() {
  mkdir -p /var/lib/scenter 2>/dev/null || true
  local now last
  now=$(date +%s)
  last=0
  [ -r "$PUBIP_STATE_FILE" ] && last=$(cat "$PUBIP_STATE_FILE" 2>/dev/null || echo 0)
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  [ "$last" -gt "$now" ] && last=0 # relógio futuro → invalida
  if [ "$((now - last))" -lt "$PUBIP_INTERVAL" ] && [ -r "$PUBIP_CACHE_FILE" ]; then
    cat "$PUBIP_CACHE_FILE" 2>/dev/null
    return
  fi
  local v4 v6
  v4=$(curl -4 -fsS --max-time 6 "$BASE/api/agent/echo-ip" 2>/dev/null | tr -d '\r\n ' | head -c 45)
  v6=$(curl -6 -fsS --max-time 6 "$BASE/api/agent/echo-ip" 2>/dev/null | tr -d '\r\n ' | head -c 45)
  # Validação leve de formato (evita gravar lixo/HTML de erro).
  case "$v4" in *.*.*.*) ;; *) v4="" ;; esac
  case "$v6" in *:*:*) ;; *) v6="" ;; esac
  printf '%s|%s' "$v4" "$v6" > "$PUBIP_CACHE_FILE" 2>/dev/null || true
  echo "$now" > "$PUBIP_STATE_FILE" 2>/dev/null || true
  printf '%s|%s' "$v4" "$v6"
}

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

# Sessões ATIVAS (não histórico) — usuário, tty, origem e horário de login.
# Fonte: `who`. Saída do who no Linux: "NAME LINE YYYY-MM-DD HH:MM (HOST)".
# HOST entre parênteses só aparece em sessão remota (local fica vazio).
probe_active_sessions_json() {
  if ! command -v who >/dev/null 2>&1; then
    printf '[]'
    return
  fi
  local out="" first=1 line user tty d t from at_epoch at_iso
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    user=$(printf '%s' "$line" | awk '{print $1}')
    [ -z "$user" ] && continue
    tty=$(printf '%s' "$line" | awk '{print $2}')
    d=$(printf '%s' "$line" | awk '{print $3}')
    t=$(printf '%s' "$line" | awk '{print $4}')
    # Host (origem) entre parênteses, se houver.
    from=$(printf '%s' "$line" | sed -n 's/.*(\([^)]*\)).*/\1/p')
    at_epoch=$(date -d "$d $t" +%s 2>/dev/null || echo 0)
    if [ "$at_epoch" != "0" ]; then
      at_iso=$(date -u -d "@$at_epoch" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null)
    else
      at_iso=""
    fi
    if [ "$first" -eq 0 ]; then out="$out,"; fi
    first=0
    out="$out{\"user\":$(jstr "$user"),\"tty\":$(jstr "$tty"),\"from\":$(jstr "$from"),\"loginAt\":$(jstr "$at_iso")}"
  done < <(who 2>/dev/null | head -100)
  printf '[%s]' "$out"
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

# ─── Ensure reboot-detection tooling ─────────────────────────────────────
# Roda uma vez (controlado por marker) pra garantir que servidores já
# instalados antes da v0.7.2 tenham as ferramentas de detecção de reboot:
#   - Debian/Ubuntu → needrestart + update-notifier-common
#   - RHEL family   → dnf-utils (ou yum-utils legado)
#   - openSUSE      → zypper-needs-restarting
# Não é fatal se falhar — agent funciona sem isso, só não reporta o probe.
REBOOT_TOOLING_MARKER=/var/lib/scenter/reboot_tooling_ensured

ensure_reboot_tooling() {
  [ -f "$REBOOT_TOOLING_MARKER" ] && return 0
  mkdir -p "$(dirname "$REBOOT_TOOLING_MARKER")" 2>/dev/null || true

  if command -v apt-get >/dev/null 2>&1; then
    if ! dpkg -s needrestart >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
      DEBIAN_FRONTEND=noninteractive apt-get install -y \
        needrestart update-notifier-common >/dev/null 2>&1 || true
    fi
  elif command -v dnf >/dev/null 2>&1; then
    if ! command -v needs-restarting >/dev/null 2>&1; then
      dnf -y install dnf-utils >/dev/null 2>&1 || true
    fi
  elif command -v yum >/dev/null 2>&1; then
    if ! command -v needs-restarting >/dev/null 2>&1; then
      yum -y install yum-utils >/dev/null 2>&1 || true
    fi
  elif command -v zypper >/dev/null 2>&1; then
    if ! command -v needs-restarting >/dev/null 2>&1; then
      zypper --non-interactive install zypper-needs-restarting >/dev/null 2>&1 || true
    fi
  fi

  # Cria o marker mesmo se a instalação falhou — sem isso ficaríamos
  # tentando reinstalar a cada heartbeat numa distro sem o pacote.
  touch "$REBOOT_TOOLING_MARKER" 2>/dev/null || true
}

# ─── Reboot required ─────────────────────────────────────────────────────
# Detecta se o servidor pediu reboot (kernel/libs core atualizadas).
# Outputs: "true" ou "false" pra rebootRequired e a lista JSON dos pacotes.
#
#  • Ubuntu/Debian: existe /var/run/reboot-required; pkgs em
#    /var/run/reboot-required.pkgs (1 nome por linha)
#  • RHEL/Fedora/Rocky/Alma: `needs-restarting -r` (do yum-utils/dnf-utils)
#    retorna exit code 1 quando precisa de reboot
probe_reboot_required() {
  # Ubuntu/Debian — sinal mais confiável
  if [ -f /var/run/reboot-required ]; then
    printf 'true'
    return
  fi
  # RHEL family — needs-restarting -r exit 1 = reboot needed
  if command -v needs-restarting >/dev/null 2>&1; then
    if ! needs-restarting -r >/dev/null 2>&1; then
      printf 'true'
      return
    fi
  fi
  printf 'false'
}

probe_reboot_required_pkgs_json() {
  if [ -f /var/run/reboot-required.pkgs ]; then
    local first=1
    printf '['
    while IFS= read -r pkg; do
      [ -z "$pkg" ] && continue
      if [ "$first" -eq 0 ]; then printf ','; fi
      first=0
      printf '%s' "$(jstr "$pkg")"
    done < /var/run/reboot-required.pkgs
    printf ']'
    return
  fi
  printf '[]'
}

# ─── Root logins (feed de atividade) ─────────────────────────────────────
# Lê `last -F root` e reporta apenas entradas mais novas que o marker
# `/var/lib/scenter/last_login_seen` (epoch). O backend converte cada item
# numa Activity row e dispara SSE.
#
# Formato esperado de `last -F`:
#   root pts/0 1.2.3.4 Mon Nov 18 14:23:01 2025   still logged in
#   root pts/1 host    Mon Nov 18 09:00:00 2025 - Mon Nov 18 10:15:22 2025  (01:15)
#   root tty1         Sun Nov 17 18:00:00 2025 - Sun Nov 17 18:30:00 2025  (00:30)
#
# O 3º campo pode ser host/IP ou já o dia-da-semana (login local sem host).
LOGIN_STATE_FILE=/var/lib/scenter/last_login_seen

probe_root_logins_json() {
  if ! command -v last >/dev/null 2>&1; then
    printf '[]'
    return
  fi
  local last_seen
  if [ -f "$LOGIN_STATE_FILE" ]; then
    last_seen=$(cat "$LOGIN_STATE_FILE" 2>/dev/null || echo 0)
    case "$last_seen" in ''|*[!0-9]*) last_seen=0 ;; esac
  else
    # 1ª execução do probe — marca "agora" como ponto de corte. Sem isso o
    # agent faria backfill de TODO o histórico de `last -F root` (semanas/
    # meses), enchendo o feed com eventos pré-instalação.
    last_seen=$(date +%s 2>/dev/null || echo 0)
    mkdir -p "$(dirname "$LOGIN_STATE_FILE")" 2>/dev/null || true
    echo "$last_seen" > "$LOGIN_STATE_FILE" 2>/dev/null || true
    # Retorna vazio neste ciclo — próximos heartbeats reportam só novos.
    printf '[]'
    return
  fi
  local newest="$last_seen"
  local out="" first=1

  # `last -F` ordena do mais novo pro mais antigo. Iteramos com limit.
  local line user tty f3 at_str at_epoch from status
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    case "$line" in
      wtmp*|reboot*|''|'   '*) continue ;;
    esac
    user=$(printf '%s' "$line" | awk '{print $1}')
    [ "$user" != "root" ] && continue
    tty=$(printf '%s' "$line" | awk '{print $2}')
    f3=$(printf '%s' "$line" | awk '{print $3}')
    case "$f3" in
      Mon|Tue|Wed|Thu|Fri|Sat|Sun)
        from=""
        at_str=$(printf '%s' "$line" | awk '{print $3" "$4" "$5" "$6" "$7}')
        ;;
      *)
        from="$f3"
        at_str=$(printf '%s' "$line" | awk '{print $4" "$5" "$6" "$7" "$8}')
        ;;
    esac
    at_epoch=$(date -d "$at_str" +%s 2>/dev/null || echo 0)
    [ "$at_epoch" = "0" ] && continue
    [ "$at_epoch" -le "$last_seen" ] && continue
    if printf '%s' "$line" | grep -q "still logged in"; then
      status="still logged in"
    else
      status="logged in"
    fi
    local at_iso
    at_iso=$(date -u -d "@$at_epoch" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null)
    [ -z "$at_iso" ] && continue
    if [ "$first" -eq 0 ]; then out="$out,"; fi
    first=0
    out="$out{\"at\":$(jstr "$at_iso"),\"via\":$(jstr "$tty"),\"from\":$(jstr "$from"),\"status\":$(jstr "$status")}"
    [ "$at_epoch" -gt "$newest" ] && newest=$at_epoch
  done < <(last -F root 2>/dev/null | head -100)

  if [ "$newest" != "$last_seen" ]; then
    mkdir -p "$(dirname "$LOGIN_STATE_FILE")" 2>/dev/null || true
    echo "$newest" > "$LOGIN_STATE_FILE" 2>/dev/null || true
  fi
  printf '[%s]' "$out"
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

probe_cpanel_backups_json() {
  # Coleta dados de backup do cPanel no host. NÃO depende de WHM token —
  # lê arquivos/diretórios locais + roda whmapi1 (que aceita root sem creds).
  #
  # Devolve JSON:
  #   {
  #     "config": {enabled, backupDir, type, daily, weekly, monthly, retention},
  #     "history":[{date,sizeBytes,itemsCount}],
  #     "lastSkipped":["user1","user2"],
  #     "lastLogTail":"...",
  #     "backupDir":"/var/cpanel/backups",
  #     "ageHours": N
  #   }
  # Null quando cPanel não está instalado (sem whmapi1 + sem dir default).
  if [ ! -d /var/cpanel/backups ] && [ ! -x /usr/local/cpanel/bin/whmapi1 ]; then
    printf 'null'
    return
  fi

  # backup_config_get → fonte de verdade pro path (`BACKUPDIR`), estado
  # (`BACKUPENABLE`) e schedule (DAILY/WEEKLY/MONTHLY).
  local backup_dir=/var/cpanel/backups
  local cfg_enabled='null' cfg_type='null'
  local cfg_daily='null' cfg_weekly='null' cfg_monthly='null'
  local cfg_retention_d='null' cfg_retention_w='null' cfg_retention_m='null'
  local cfg_raw=''
  if [ -x /usr/local/cpanel/bin/whmapi1 ]; then
    cfg_raw=$(timeout 5 /usr/local/cpanel/bin/whmapi1 --output=jsonpretty backup_config_get 2>/dev/null)
    if [ -n "$cfg_raw" ]; then
      local v
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUPDIR"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)
      [ -n "$v" ] && backup_dir="$v"
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUPENABLE"[[:space:]]*:[[:space:]]*"\?\([^",}]*\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_enabled=$(jstr "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUPTYPE"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_type=$(jstr "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUP_DAILY_ENABLE"[[:space:]]*:[[:space:]]*"\?\([^",}]*\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_daily=$(jstr "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUP_WEEKLY_ENABLE"[[:space:]]*:[[:space:]]*"\?\([^",}]*\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_weekly=$(jstr "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUP_MONTHLY_ENABLE"[[:space:]]*:[[:space:]]*"\?\([^",}]*\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_monthly=$(jstr "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUP_DAILY_RETENTION"[[:space:]]*:[[:space:]]*"\?\([0-9]\+\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_retention_d=$(jnum "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUP_WEEKLY_RETENTION"[[:space:]]*:[[:space:]]*"\?\([0-9]\+\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_retention_w=$(jnum "$v")
      v=$(printf '%s' "$cfg_raw" | sed -n 's/.*"BACKUP_MONTHLY_RETENTION"[[:space:]]*:[[:space:]]*"\?\([0-9]\+\)"\?.*/\1/p' | head -n1)
      [ -n "$v" ] && cfg_retention_m=$(jnum "$v")
    fi
  fi

  # Se o BACKUPDIR não existe no FS (ex.: backup desativado), retorna só
  # o config — não tem o que listar.
  if [ ! -d "$backup_dir" ]; then
    printf '{"config":{"enabled":%s,"backupDir":%s,"type":%s,"daily":%s,"weekly":%s,"monthly":%s,"retentionDays":%s,"retentionWeeks":%s,"retentionMonths":%s},"history":[],"lastSkipped":[],"lastLogTail":null,"backupDir":%s,"ageHours":null}' \
      "$cfg_enabled" "$(jstr "$backup_dir")" "$cfg_type" \
      "$cfg_daily" "$cfg_weekly" "$cfg_monthly" \
      "$cfg_retention_d" "$cfg_retention_w" "$cfg_retention_m" \
      "$(jstr "$backup_dir")"
    return
  fi

  local first=1
  local history='['

  # Lista diretórios YYYY-MM-DD ordenados desc — pega últimos 7. Cada dir
  # = 1 ciclo de backup. Conta arquivos .tar.gz em accounts/ pra estimar
  # contas backupadas; soma tamanho total via du -sb (bytes).
  local d size items
  while IFS= read -r d; do
    [ -z "$d" ] && continue
    size=$(du -sb "$backup_dir/$d" 2>/dev/null | awk '{print $1}')
    items=0
    if [ -d "$backup_dir/$d/accounts" ]; then
      items=$(find "$backup_dir/$d/accounts" -maxdepth 1 -type f \( -name '*.tar.gz' -o -name '*.tar' \) 2>/dev/null | wc -l)
    fi
    if [ "$first" -eq 0 ]; then history+=','; fi
    first=0
    history+=$(printf '{"date":%s,"sizeBytes":%s,"itemsCount":%s}' \
      "$(jstr "$d")" \
      "$(jnum "${size:-0}")" \
      "$(jnum "${items:-0}")")
  done < <(ls -1 "$backup_dir" 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort -r | head -n 7)
  history+=']'

  # Idade do diretório mais recente — pra detectar "backup atrasado".
  local newest age_hours
  newest=$(ls -1 "$backup_dir" 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort -r | head -n 1)
  age_hours='null'
  if [ -n "$newest" ]; then
    local newest_ts now_ts
    newest_ts=$(stat -c %Y "$backup_dir/$newest" 2>/dev/null)
    now_ts=$(date +%s)
    if [ -n "$newest_ts" ] && [ -n "$now_ts" ]; then
      age_hours=$(( (now_ts - newest_ts) / 3600 ))
    fi
  fi

  # Skipped users do último ciclo via whmapi1 (se whmapi1 acessível).
  local skipped_json='[]'
  if [ -x /usr/local/cpanel/bin/whmapi1 ]; then
    local sk_raw
    sk_raw=$(timeout 5 /usr/local/cpanel/bin/whmapi1 --output=jsonpretty backup_skipped_users 2>/dev/null)
    if [ -n "$sk_raw" ]; then
      # Reduz pra array de nomes — backend re-parseia se quiser mais detalhe.
      skipped_json=$(printf '%s' "$sk_raw" \
        | sed -n 's/.*"user"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/"\1"/p' \
        | paste -sd, - 2>/dev/null)
      skipped_json="[${skipped_json:-}]"
    fi
  fi

  # Tail do log de transporte — útil pra UI mostrar último erro.
  local log_tail=''
  if [ -f /usr/local/cpanel/logs/cpbackup_transporter.log ]; then
    log_tail=$(tail -n 50 /usr/local/cpanel/logs/cpbackup_transporter.log 2>/dev/null | tail -c 4000)
  fi

  printf '{"config":{"enabled":%s,"backupDir":%s,"type":%s,"daily":%s,"weekly":%s,"monthly":%s,"retentionDays":%s,"retentionWeeks":%s,"retentionMonths":%s},"history":%s,"lastSkipped":%s,"lastLogTail":%s,"backupDir":%s,"ageHours":%s}' \
    "$cfg_enabled" "$(jstr "$backup_dir")" "$cfg_type" \
    "$cfg_daily" "$cfg_weekly" "$cfg_monthly" \
    "$cfg_retention_d" "$cfg_retention_w" "$cfg_retention_m" \
    "$history" \
    "$skipped_json" \
    "$(jstr "$log_tail")" \
    "$(jstr "$backup_dir")" \
    "$age_hours"
}

probe_jetbackup_json() {
  # JetBackup 5 — plugin de backup popular pra cPanel/Plesk. CLI:
  # `jetbackup5api -F <FN> -O json [-D "k1=v1&k2=v2"]`. Versão fica no
  # campo `system.version` de qualquer resposta.
  #
  # Estratégia:
  #   1. `listBackupJobs`     → jobs (config + last_run + last_completed)
  #   2. `listDestinations`   → destinos remotos (S3, B2, FTP, etc.)
  #   3. `getStatistics`      → KPIs (total backups/accounts/disk usage)
  #   4. Pra CADA job não-disabled: `listBackups -D "type=T&contains=C&limit=50"`
  #      → backups efetivos (1 entrada = 1 backup individual). Backend
  #      agrupa por dia pra montar a matriz.
  #
  # Devolve null quando JB não instalado. Caso contrário: bags crus +
  # array de backupsRaw[] (1 entrada por job iterado).
  local jb5=/usr/bin/jetbackup5api
  if [ ! -x "$jb5" ]; then
    if [ -x /usr/local/jetapps/usr/bin/jetbackup5api ]; then
      jb5=/usr/local/jetapps/usr/bin/jetbackup5api
    else
      printf 'null'
      return
    fi
  fi

  # Helper interno: roda uma chamada e devolve `null` se não for JSON.
  local raw version='' jobs_raw='null' dest_raw='null' stats_raw='null'
  raw=$(timeout 8 "$jb5" -F listBackupJobs -O json 2>/dev/null)
  if [ -n "$raw" ] && [ "${raw:0:1}" = "{" ]; then jobs_raw="$raw"; fi
  raw=$(timeout 5 "$jb5" -F listDestinations -O json 2>/dev/null)
  if [ -n "$raw" ] && [ "${raw:0:1}" = "{" ]; then dest_raw="$raw"; fi
  raw=$(timeout 5 "$jb5" -F getStatistics -O json 2>/dev/null)
  if [ -n "$raw" ] && [ "${raw:0:1}" = "{" ]; then stats_raw="$raw"; fi

  # Versão: extrai do `system.version` da última resposta válida.
  if [ -n "$stats_raw" ] && [ "$stats_raw" != "null" ]; then
    version=$(printf '%s' "$stats_raw" \
      | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)
  fi

  # Itera jobs pra coletar backups efetivos. Extrai (type, contains) por
  # job (não é possível listBackups sem esses 2 params). Limitamos a 5
  # jobs por server pra não explodir o heartbeat — quem tem mais que isso
  # é raríssimo e o backend já tem o sumário via listBackupJobs.
  local backups_arr='[]' first=1
  if [ "$jobs_raw" != "null" ]; then
    local job_lines
    # Quebra o JSON em linhas separando por `},{` — regex bash. Mais
    # simples que parsear JSON propriamente; resultado é "good enough"
    # pra extrair type+contains por job.
    job_lines=$(printf '%s' "$jobs_raw" | tr '}' '\n' | head -n 5)
    backups_arr='['
    local job_idx=0
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      local jtype jcontains
      jtype=$(printf '%s' "$line" | sed -n 's/.*"type"[[:space:]]*:[[:space:]]*\([0-9]\+\).*/\1/p' | head -n1)
      jcontains=$(printf '%s' "$line" | sed -n 's/.*"contains"[[:space:]]*:[[:space:]]*\([0-9]\+\).*/\1/p' | head -n1)
      if [ -z "$jtype" ] || [ -z "$jcontains" ]; then continue; fi
      local bk_raw
      bk_raw=$(timeout 6 "$jb5" -F listBackups -O json -D "type=$jtype&contains=$jcontains&limit=50" 2>/dev/null)
      if [ -n "$bk_raw" ] && [ "${bk_raw:0:1}" = "{" ]; then
        if [ "$first" -eq 0 ]; then backups_arr+=','; fi
        first=0
        backups_arr+="$bk_raw"
        job_idx=$((job_idx + 1))
        [ "$job_idx" -ge 5 ] && break
      fi
    done <<< "$job_lines"
    backups_arr+=']'
  fi

  printf '{"variant":"jb5","version":%s,"jobsRaw":%s,"destinationsRaw":%s,"statisticsRaw":%s,"backupsRaw":%s}' \
    "$( [ -n "$version" ] && jstr "$version" || printf 'null' )" \
    "$jobs_raw" \
    "$dest_raw" \
    "$stats_raw" \
    "$backups_arr"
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
#
# Bug histórico (corrigido em 0.7.21): servidores com btrfs/zfs/nfs onde
# `df -P -i` reporta `-` no lugar de número faziam `jnum -` cuspir `-`
# (token JSON inválido). O backend rejeitava o snapshot inteiro com 422
# e o último válido — geralmente um com 1 só disco — ficava de pé na
# UI. Resultado: servidores com mais de um HD apareciam só com o /.
#
# Fix:
#   1. Validar que cada coluna numérica casa com `^[0-9]+$` antes de
#      passar pro JSON. Não-numéricos viram `null`.
#   2. Sair do pipe-subshell usando `< <(...)` (process substitution).
#      Mais idiomático e evita pegadinhas de `local` em subshells.
probe_filesystems_json() {
  local first=1
  printf '['
  local src fstype total used avail pct mount
  while read -r src fstype total used avail pct mount; do
    case "$fstype" in
      tmpfs|devtmpfs|squashfs|overlay|fuse.lxcfs|cgroup|cgroup2|proc|sysfs|efivarfs|none|nodev) continue;;
    esac
    # `mount` precisa estar setado — defensivo contra wrap raríssimo em
    # `df` antigo (pré-coreutils 5.x) que ignora -P.
    [ -z "$mount" ] && continue
    local inodes_used inodes_total
    inodes_used=$(df -P -i "$mount" 2>/dev/null | tail -n 1 | awk '{print $3}')
    inodes_total=$(df -P -i "$mount" 2>/dev/null | tail -n 1 | awk '{print $2}')
    # btrfs/zfs/fuse podem retornar "-" — só passa pro JSON se for inteiro
    # positivo. Senão vira null.
    case "$inodes_used" in *[!0-9]*|'') inodes_used='';; esac
    case "$inodes_total" in *[!0-9]*|'') inodes_total='';; esac
    case "$total" in *[!0-9]*|'') total='0';; esac
    case "$used" in *[!0-9]*|'') used='0';; esac
    if [ "$first" -eq 0 ]; then printf ','; fi
    first=0
    printf '{"mount":%s,"fs":%s,"totalKB":%s,"usedKB":%s,"inodesTotal":%s,"inodesUsed":%s}' \
      "$(jstr "$mount")" "$(jstr "$fstype")" "$(jnum "$total")" "$(jnum "$used")" \
      "$(jnum "$inodes_total")" "$(jnum "$inodes_used")"
  done < <(df -P -k -T 2>/dev/null | tail -n +2)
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
  # `without-password` é o nome legado de `prohibit-password` no openssh —
  # mesma semântica: permite root SÓ via chave, bloqueia senha. Ambos são
  # aceitos como práticas seguras (CIS Benchmark e Mozilla SSH guidelines
  # tratam como configuração válida). `forced-commands-only` é mais restrito
  # ainda, também passa. Só `yes` (senha permitida) é falha real.
  case "$val" in
    no|prohibit-password|without-password|forced-commands-only)
                         status=pass ;;
    yes)                 status=fail; detail="root pode logar com senha — use 'prohibit-password' ou 'no'" ;;
    "")                  status=unknown; detail="sshd não detectado" ;;
    *)                   status=unknown; detail="valor inesperado: $val" ;;
  esac
  # Expected value: `no` é o ideal absoluto, mas `prohibit-password` é
  # universalmente aceito. Mostra os dois pra deixar claro pro user que
  # não precisa zerar.
  checks+=("$(emit_check ssh_root_login "SSH: login do root" high "$status" "${val:-?}" "no | prohibit-password" "${detail:-}")")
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

  # 6) Anti-brute-force (fail2ban ou cPHulk no cPanel)
  # cPanel já vem com cphulkd, que cobre o mesmo papel do fail2ban — exigir
  # fail2ban num cPanel duplica função e gera ruído. Detecta cPanel primeiro;
  # se presente, checa cphulkd; só cai pro check de fail2ban em servidores
  # sem cPanel.
  if [ -x /usr/local/cpanel/bin/whmapi1 ] || [ -f /usr/local/cpanel/version ]; then
    # Servidor cPanel — usa cPHulk.
    if systemctl is-active --quiet cphulkd 2>/dev/null; then
      status=pass; val=cphulk
    elif [ -f /var/cpanel/hulkd/conf ] && grep -q '^is_enabled=1' /var/cpanel/hulkd/conf 2>/dev/null; then
      status=pass; val=cphulk
      detail="cPHulk habilitado (config)"
    else
      status=fail; val=missing
      detail="cPHulk desabilitado — habilite em WHM › Security Center › cPHulk Brute Force Protection"
    fi
    checks+=("$(emit_check fail2ban_active "Anti-brute-force (cPHulk)" medium "$status" "$val" "ativo" "${detail:-}")")
  else
    # Servidor sem cPanel — fallback fail2ban.
    if systemctl is-active --quiet fail2ban 2>/dev/null; then
      status=pass; val=active
    elif command -v fail2ban-client >/dev/null 2>&1; then
      status=warn; val=installed; detail="fail2ban instalado mas serviço inativo"
    else
      status=fail; val=missing; detail="fail2ban não instalado"
    fi
    checks+=("$(emit_check fail2ban_active "fail2ban" medium "$status" "$val" "ativo" "${detail:-}")")
  fi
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
  # Hints sobre o ambiente — usados pelo frontend pra montar comandos de fix
  # condicionais (ex.: só mostrar `semanage` se SELinux estiver ativo).
  local selinux_state="n/a"
  if command -v getenforce >/dev/null 2>&1; then
    # getenforce retorna Enforcing / Permissive / Disabled
    selinux_state=$(getenforce 2>/dev/null | tr '[:upper:]' '[:lower:]' || echo "n/a")
    [ -z "$selinux_state" ] && selinux_state="n/a"
  fi
  printf '{"collectedAt":%s,"version":%d,"selinux":%s,"checks":[%s]}' \
    "$(jstr "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" "$SECURITY_VERSION" \
    "$(jstr "$selinux_state")" "$joined"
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

  # /version devolve {"version":"x.y.z","sha256":"<hash do agent.sh>"}.
  # O sha256 é o hash ESPERADO do script: depois do download, confere o
  # arquivo baixado contra ele e aborta o update se não bater (a
  # integridade por cima do HTTPS — um download adulterado nunca vira
  # o binário em produção).
  local version_resp
  version_resp=$(curl -fsS --max-time 5 \
    -H "X-Scenter-Agent: $TOKEN" \
    "$BASE/agent/version" 2>/dev/null)

  local remote remote_sha
  remote=$(printf '%s' "$version_resp" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  remote_sha=$(printf '%s' "$version_resp" | sed -n 's/.*"sha256"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')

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

  # Integridade PRIMEIRA: hash do arquivo baixado vs. hash esperado que o
  # /version enviou. Servidor sem o campo (backend antigo) = aborta —
  # melhor ficar sem a atualização do que executar script não verificado.
  if [ -z "$remote_sha" ]; then
    log_update "ERRO: servidor não enviou sha256 do script (backend desatualizado?) — abortando update"
    rm -f "$tmp"
    return 0
  fi
  local actual_sha
  actual_sha=$(sha256sum "$tmp" 2>/dev/null | awk '{print $1}')
  if [ -z "$actual_sha" ] || [ "$actual_sha" != "$(printf '%s' "$remote_sha" | tr '[:upper:]' '[:lower:]')" ]; then
    log_update "ERRO: sha256 do script baixado não confere com o do servidor — abortando update"
    rm -f "$tmp"
    return 0
  fi
  log_update "integridade verificada (sha256)"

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
  local out sec_set inst
  out=$(dnf -q check-update 2>/dev/null || true)
  sec_set=$(dnf -q updateinfo list security 2>/dev/null | awk 'NF>=3 {print $3}' | sort -u)
  # Versão instalada por pacote (#4): check-update não traz o "current". Lemos
  # via rpm (local, rápido) e injetamos no awk pra preencher installedVersion.
  inst=$(rpm -qa --qf '%{NAME}\t%{VERSION}-%{RELEASE}\n' 2>/dev/null || true)
  printf '%s\n' "$out" | awk -v sec="$sec_set" -v inst="$inst" '
    BEGIN {
      n=split(sec, arr, "\n"); for(i=1;i<=n;i++) if(arr[i]!="") S[arr[i]]=1;
      m=split(inst, irows, "\n");
      for(i=1;i<=m;i++){ if(irows[i]=="") continue; split(irows[i], kv, "\t"); if(kv[1]!="") I[kv[1]]=kv[2]; }
    }
    NF==3 && $1 ~ /\./ && $2 ~ /^[0-9]/ {
      name=$1; sub(/\.[^.]+$/, "", name);
      cur=(name in I) ? I[name] : "";
      issec=(S[$1]) ? 1 : 0;
      printf "%s\t%s\t%s\t%s\t%d\n", name, cur, $2, $3, issec
    }'
}

pkg_list_yum() {
  local out inst
  out=$(yum -q check-update 2>/dev/null || true)
  inst=$(rpm -qa --qf '%{NAME}\t%{VERSION}-%{RELEASE}\n' 2>/dev/null || true)
  printf '%s\n' "$out" | awk -v inst="$inst" '
    BEGIN {
      m=split(inst, irows, "\n");
      for(i=1;i<=m;i++){ if(irows[i]=="") continue; split(irows[i], kv, "\t"); if(kv[1]!="") I[kv[1]]=kv[2]; }
    }
    NF==3 && $1 ~ /\./ && $2 ~ /^[0-9]/ {
      name=$1; sub(/\.[^.]+$/, "", name);
      cur=(name in I) ? I[name] : "";
      printf "%s\t%s\t%s\t%s\t0\n", name, cur, $2, $3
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
  # Robustez (#5): pkg_ts corrompido/no futuro congelaria o scan por dias —
  # (now - futuro) fica < intervalo eternamente e o report sai sempre null.
  # Sanitiza: não-numérico OU no futuro → zera (força rebuild imediato).
  case "$last" in
    ''|*[!0-9]*) last=0 ;;
  esac
  if [ "$last" -gt "$now" ]; then last=0; fi
  # Cache de 1h evita martelar apt/dnf, MAS se o pacote DB do sistema
  # mudou desde o último refresh (ex.: user rodou `apt-get upgrade`
  # direto via SSH, sem passar pelo sCenter), invalida o cache pra
  # refletir o estado atual no próximo heartbeat. Sem isso, findings
  # ficavam até 1h "fantasmas" depois do user patchear manualmente.
  local pkg_db_mtime=0 pkg_db
  for pkg_db in /var/lib/dpkg/status /var/lib/rpm/rpmdb.sqlite /var/lib/rpm/Packages; do
    if [ -r "$pkg_db" ]; then
      pkg_db_mtime=$(stat -c %Y "$pkg_db" 2>/dev/null || echo 0)
      break
    fi
  done
  if [ "$pkg_db_mtime" -gt "$last" ]; then
    # DB foi tocado depois do último refresh — força.
    last=0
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

  local fs_json if_json proc_json ds_json md_json panels_json whm_json plesk_json sec_json pkg_json svc_json cpanel_backups_json jetbackup_json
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
  logins_json=$(probe_root_logins_json)
  reboot_required=$(probe_reboot_required)
  reboot_pkgs_json=$(probe_reboot_required_pkgs_json)
  primary_ip=$(probe_primary_ip)
  local public_ips public_ip4 public_ip6
  public_ips=$(probe_public_ips)
  public_ip4=${public_ips%%|*}
  public_ip6=${public_ips##*|}
  cpanel_backups_json=$(probe_cpanel_backups_json)
  jetbackup_json=$(probe_jetbackup_json)

  local cpu_pct conn_count ssh_sessions ping_ms sessions_json
  cpu_pct=$(probe_cpu_pct)
  conn_count=$(probe_conn_count)
  ssh_sessions=$(probe_ssh_sessions)
  sessions_json=$(probe_active_sessions_json)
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
  "activeSessions": ${sessions_json},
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
  "systemdServices": ${svc_json},
  "recentRootLogins": ${logins_json},
  "rebootRequired": ${reboot_required},
  "rebootRequiredPkgs": ${reboot_pkgs_json},
  "primaryIp": $(jstr "${primary_ip:-}"),
  "publicIp4": $(jstr "${public_ip4:-}"),
  "publicIp6": $(jstr "${public_ip6:-}"),
  "cpanelBackups": ${cpanel_backups_json},
  "jetBackup": ${jetbackup_json}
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

# Package inventory ───────────────────────────────────────────────────────
#
# Lista COMPLETA de pacotes instalados (nome, versão, arquitetura e pacote-
# fonte), usada pelo backend pra cruzar com bases de vulnerabilidade. O
# heartbeat só leva os updates pendentes; o inventário vai num POST à parte
# (/api/agent/inventory) porque é grande demais pra um argumento do curl.
#
# Custo controlado:
#   • só recalcula quando o banco de pacotes mudou (mtime) ou 1×/dia;
#   • só envia quando o hash da lista difere do último que o backend aceitou
#     (reenvio forçado a cada 7 dias, pra recuperar um backend restaurado);
#   • corpo em arquivo temporário, gzip quando disponível;
#   • envio que falhou é tentado de novo no máximo a cada 30 min.
# Nenhum dado além da lista de pacotes e do ID/versão do sistema sai daqui.

INV_STATE_DIR=/var/lib/scenter
INV_TS_FILE="$INV_STATE_DIR/inv_ts"            # última coleta
INV_HASH_FILE="$INV_STATE_DIR/inv_hash"        # hash aceito pelo backend
INV_SENT_FILE="$INV_STATE_DIR/inv_sent_ts"     # quando foi aceito
INV_PENDING_FILE="$INV_STATE_DIR/inv_pending"  # último envio falhou (epoch)
INV_CHECK_INTERVAL=86400
INV_RESEND_INTERVAL=604800
INV_RETRY_INTERVAL=1800
INV_MAX_BYTES=8388608

inv_manager() {
  if command -v dpkg-query >/dev/null 2>&1 && [ -r /var/lib/dpkg/status ]; then
    printf 'dpkg'; return
  fi
  if command -v rpm >/dev/null 2>&1 && [ -d /var/lib/rpm ]; then
    printf 'rpm'; return
  fi
  if [ -r /lib/apk/db/installed ]; then
    printf 'apk'; return
  fi
  printf 'unknown'
}

# Lê um arquivo de estado com epoch; vazio/corrompido/no futuro → 0.
inv_read_ts() {
  local v=0 now="$2"
  if [ -r "$1" ]; then v=$(cat "$1" 2>/dev/null || echo 0); fi
  case "$v" in ''|*[!0-9]*) v=0 ;; esac
  if [ "$v" -gt "$now" ]; then v=0; fi
  printf '%s' "$v"
}

# Emite uma linha por pacote: nome<tab>versão<tab>arch<tab>fonte<tab>versãoFonte
# (fonte/versãoFonte vazios quando iguais aos do binário). Ordenado, pra o
# hash ser estável.
inv_list() {
  case "$1" in
    dpkg)
      # shellcheck disable=SC2016
      dpkg-query -W -f='${db:Status-Abbrev}\t${Package}\t${Version}\t${Architecture}\t${source:Package}\t${source:Version}\n' 2>/dev/null \
        | awk -F'\t' 'substr($1,1,2)=="ii" && $2!="" && $3!="" {
            src=$5; sv=$6
            if (src==$2) src=""
            if (sv==$3) sv=""
            print $2 "\t" $3 "\t" $4 "\t" src "\t" sv
          }'
      ;;
    rpm)
      rpm -qa --qf '%{NAME}\t%|EPOCH?{%{EPOCH}:}:{}|%{VERSION}-%{RELEASE}\t%{ARCH}\t%{SOURCERPM}\n' 2>/dev/null \
        | awk -F'\t' '$1!="" && $1!="gpg-pubkey" && $2!="" {
            src=$4
            if (src=="(none)") src=""
            sub(/\.(no)?src\.rpm$/, "", src)
            # nome-versão-release → tira os dois últimos campos
            n=split(src, parts, "-")
            if (n>=3) { src=parts[1]; for (i=2; i<=n-2; i++) src=src "-" parts[i] } else src=""
            if (src==$1) src=""
            print $1 "\t" $2 "\t" $3 "\t" src "\t"
          }'
      ;;
    apk)
      awk '
        function flush() { if (p!="" && v!="") print p "\t" v "\t" a "\t" (o==p ? "" : o) "\t"; p=""; v=""; a=""; o="" }
        /^P:/ { p=substr($0,3) }
        /^V:/ { v=substr($0,3) }
        /^A:/ { a=substr($0,3) }
        /^o:/ { o=substr($0,3) }
        /^$/  { flush() }
        END   { flush() }
      ' /lib/apk/db/installed 2>/dev/null
      ;;
  esac | LC_ALL=C sort -u
}

inv_hash() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print $1}'
  elif command -v md5sum >/dev/null 2>&1; then
    md5sum | awk '{print $1}'
  fi
}

inventory_tick() {
  local now mgr db db_mtime=0 last pending need=0
  now=$(date +%s)
  mgr=$(inv_manager)
  [ "$mgr" = "unknown" ] && return 0
  mkdir -p "$INV_STATE_DIR" 2>/dev/null || return 0

  for db in /var/lib/dpkg/status /var/lib/rpm/rpmdb.sqlite /var/lib/rpm/Packages /var/lib/rpm/Packages.db /lib/apk/db/installed; do
    if [ -r "$db" ]; then
      db_mtime=$(stat -c %Y "$db" 2>/dev/null || echo 0)
      break
    fi
  done
  case "$db_mtime" in ''|*[!0-9]*) db_mtime=0 ;; esac
  last=$(inv_read_ts "$INV_TS_FILE" "$now")
  if [ "$db_mtime" -gt "$last" ]; then need=1; fi
  if [ "$((now - last))" -ge "$INV_CHECK_INTERVAL" ]; then need=1; fi
  if [ -f "$INV_PENDING_FILE" ]; then
    pending=$(inv_read_ts "$INV_PENDING_FILE" "$now")
    if [ "$((now - pending))" -ge "$INV_RETRY_INTERVAL" ]; then need=1; fi
  fi
  [ "$need" -eq 0 ] && return 0

  local tmp os_id os_ver hash sent_hash sent_ts
  tmp=$(mktemp -d /tmp/.scenter-inv.XXXXXX 2>/dev/null) || return 0
  inv_list "$mgr" > "$tmp/list" 2>/dev/null
  if [ ! -s "$tmp/list" ]; then rm -rf "$tmp"; return 0; fi
  os_id=$(awk -F= '$1=="ID"{gsub(/"/,"",$2); print $2; exit}' /etc/os-release 2>/dev/null || echo "")
  os_ver=$(awk -F= '$1=="VERSION_ID"{gsub(/"/,"",$2); print $2; exit}' /etc/os-release 2>/dev/null || echo "")
  hash=$( { printf '%s\n%s\n%s\n' "$mgr" "$os_id" "$os_ver"; cat "$tmp/list"; } | inv_hash )
  if [ -z "$hash" ]; then rm -rf "$tmp"; return 0; fi
  echo "$now" > "$INV_TS_FILE" 2>/dev/null || true

  sent_hash=""
  if [ -r "$INV_HASH_FILE" ]; then sent_hash=$(cat "$INV_HASH_FILE" 2>/dev/null || echo ""); fi
  sent_ts=$(inv_read_ts "$INV_SENT_FILE" "$now")
  if [ "$hash" = "$sent_hash" ] && [ "$((now - sent_ts))" -lt "$INV_RESEND_INTERVAL" ]; then
    rm -f "$INV_PENDING_FILE" 2>/dev/null
    rm -rf "$tmp"
    return 0
  fi

  # JSON compacto: packages = [[nome,versão,arch,fonte?,versãoFonte?],…].
  # Nomes e versões de pacote não levam aspas/barra invertida; por
  # garantia, esses caracteres (e os de controle) são descartados.
  {
    printf '{"hash":%s,"manager":%s,"osId":%s,"osVersionId":%s,"osPrettyName":%s,"packages":[' \
      "$(jstr "$hash")" "$(jstr "$mgr")" "$(jstr "$os_id")" "$(jstr "$os_ver")" "$(jstr "$(probe_os_release)")"
    awk -F'\t' '
      function esc(s) { gsub(/["\\]/, "", s); gsub(/[[:cntrl:]]/, "", s); return s }
      $1!="" && $2!="" {
        row="[\"" esc($1) "\",\"" esc($2) "\",\"" esc($3) "\""
        if ($4!="" || $5!="") {
          row=row ",\"" esc($4) "\""
          if ($5!="") row=row ",\"" esc($5) "\""
        }
        printf "%s%s]", (n++ ? "," : ""), row
      }' "$tmp/list"
    printf ']}'
  } > "$tmp/body.json" 2>/dev/null

  local size code
  size=$(wc -c < "$tmp/body.json" 2>/dev/null | tr -d ' ')
  case "$size" in ''|*[!0-9]*) size=0 ;; esac
  if [ "$size" -eq 0 ] || [ "$size" -gt "$INV_MAX_BYTES" ]; then
    echo "$now" > "$INV_PENDING_FILE" 2>/dev/null || true
    rm -rf "$tmp"
    return 0
  fi

  if command -v gzip >/dev/null 2>&1 && gzip -c "$tmp/body.json" > "$tmp/body.json.gz" 2>/dev/null; then
    code=$(curl -sS --max-time 60 -o /dev/null -w '%{http_code}' \
      -X POST \
      -H "Content-Type: application/json" \
      -H "Content-Encoding: gzip" \
      -H "X-Scenter-Agent: $TOKEN" \
      --data-binary "@$tmp/body.json.gz" \
      "$BASE/api/agent/inventory" 2>/dev/null || echo 000)
  else
    code=$(curl -sS --max-time 60 -o /dev/null -w '%{http_code}' \
      -X POST \
      -H "Content-Type: application/json" \
      -H "X-Scenter-Agent: $TOKEN" \
      --data-binary "@$tmp/body.json" \
      "$BASE/api/agent/inventory" 2>/dev/null || echo 000)
  fi
  rm -rf "$tmp"

  case "$code" in
    2??)
      echo "$hash" > "$INV_HASH_FILE" 2>/dev/null || true
      echo "$now" > "$INV_SENT_FILE" 2>/dev/null || true
      rm -f "$INV_PENDING_FILE" 2>/dev/null
      ;;
    *)
      # Backend antigo (404), rede fora, etc: tenta de novo mais tarde.
      echo "$now" > "$INV_PENDING_FILE" 2>/dev/null || true
      ;;
  esac
  return 0
}

# Worker — long-poll for tasks and run tools ──────────────────────────────

# Streaming helpers — usados por tasks que rodam comandos longos e querem
# que o frontend veja a saída ao vivo (apt upgrade, instalar fail2ban etc).
# A primeira função fica num background loop empurrando chunks pelo
# endpoint /tasks/:id/append; a segunda força um flush final.

stream_log_to_task() {
  local task_id="$1" logfile="$2"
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
}

# Aguarda o stream pegar o último chunk antes de finalizar a task. O loop
# do streamer roda a cada 1.5s — sleep 2 garante ≥1 ciclo.
flush_log_to_task() {
  sleep 2
}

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
          # Estratégia em 2 passes:
          #   1) apt-get upgrade — seguro, nunca instala pacotes novos nem remove.
          #   2) Se "kept back" apareceu (caso típico: kernel meta-packages
          #      como linux-generic que dependem de um linux-image-X.Y.Z novo),
          #      faz segundo passe com dist-upgrade pra destravar.
          # Mantemos upgrade primeiro pra que cenários "limpos" não rodem
          # dist-upgrade (que pode remover pacotes em conflito raro).
          DEBIAN_FRONTEND=noninteractive timeout 1800 apt-get -y \
            -o Dpkg::Options::='--force-confdef' \
            -o Dpkg::Options::='--force-confold' \
            upgrade >"$logfile" 2>&1 || exit_code=$?
          if grep -q "kept back" "$logfile" 2>/dev/null; then
            {
              echo
              echo "── pacotes mantidos retidos detectados (kept back) ──"
              echo "    rodando 'apt-get dist-upgrade' pra destravar deps novas (kernel etc.)…"
              echo
            } >>"$logfile"
            DEBIAN_FRONTEND=noninteractive timeout 1800 apt-get -y \
              -o Dpkg::Options::='--force-confdef' \
              -o Dpkg::Options::='--force-confold' \
              dist-upgrade >>"$logfile" 2>&1 || exit_code=$?
          fi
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
    package_apply_one)
      # Upgrade alvo: aplica fix em UM pacote específico (usado pelo botão
      # "Aplicar fix" na página de Vulnerabilidades). Mais rápido e seguro
      # que rodar `package_apply_updates` quando o usuário só quer fechar
      # um CVE específico.
      #
      # Streaming + invalidação de cache idênticos ao apply_updates.
      local mgr exit_code task_id logfile watch_pid pkg
      mgr=$(detect_pkg_manager)
      task_id="${SCENTER_TASK_ID:-}"
      pkg=$(printf '%s' "$params" | sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
      # Whitelist nome do pacote — debian/rpm allow [a-zA-Z0-9_+.-]
      if [ -z "$pkg" ] || ! printf '%s' "$pkg" | grep -qE '^[a-zA-Z0-9_+.\-]+$'; then
        printf '{"error":"nome de pacote inválido"}'
        return
      fi
      if [ "$mgr" = "unknown" ]; then
        printf '{"error":"nenhum gerenciador suportado"}'
        return
      fi
      logfile="/tmp/.scenter-apply-one-${task_id:-$$}.log"
      : > "$logfile"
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

      # simulate=true → só DRY-RUN técnico (apt-get -s / tsflags=test / --dry-run):
      # mostra o que aplicaria e o exit code, sem alterar nada. Caso contrário,
      # primeiro VALIDA com a simulação e só aplica se ela passar (exit 0); se a
      # simulação falhar, aborta sem tocar no sistema.
      local simulate sim_code
      simulate=$(printf '%s' "$params" | sed -n 's/.*"simulate"[[:space:]]*:[[:space:]]*\(true\).*/\1/p')

      # apt: refresh do índice antes de simular/aplicar (precisão).
      if [ "$mgr" = "apt" ]; then
        DEBIAN_FRONTEND=noninteractive timeout 600 apt-get update -y >"$logfile" 2>&1 || true
      else
        : > "$logfile"
      fi

      _scenter_pkg_sim() {
        case "$mgr" in
          apt) DEBIAN_FRONTEND=noninteractive timeout 600 apt-get -s install --only-upgrade "$pkg" ;;
          dnf) timeout 900 dnf -y upgrade "$pkg" --setopt tsflags=test ;;
          yum) timeout 900 yum -y update "$pkg" --setopt tsflags=test ;;
          zypper) timeout 900 zypper --non-interactive update --dry-run "$pkg" ;;
        esac
      }
      _scenter_pkg_apply() {
        case "$mgr" in
          apt) DEBIAN_FRONTEND=noninteractive timeout 1200 apt-get -y \
                 -o Dpkg::Options::='--force-confdef' \
                 -o Dpkg::Options::='--force-confold' \
                 install --only-upgrade "$pkg" ;;
          dnf) timeout 1200 dnf -y upgrade "$pkg" ;;
          yum) timeout 1200 yum -y update "$pkg" ;;
          zypper) timeout 1200 zypper --non-interactive update "$pkg" ;;
        esac
      }

      if [ "$simulate" = "true" ]; then
        echo "== DRY-RUN (simulação) do upgrade de '$pkg' — nada será alterado ==" >>"$logfile"
        _scenter_pkg_sim >>"$logfile" 2>&1 || exit_code=$?
      else
        echo "== validação (dry-run) antes de aplicar '$pkg' ==" >>"$logfile"
        _scenter_pkg_sim >>"$logfile" 2>&1
        sim_code=$?
        if [ "$sim_code" != "0" ]; then
          echo "== simulação FALHOU (exit $sim_code) — abortando, sistema NÃO foi alterado ==" >>"$logfile"
          exit_code=$sim_code
        else
          echo "== simulação OK — aplicando '$pkg' ==" >>"$logfile"
          _scenter_pkg_apply >>"$logfile" 2>&1 || exit_code=$?
        fi
      fi
      exit_code=${exit_code:-0}

      sleep 2
      if [ -n "${watch_pid:-}" ]; then
        kill "$watch_pid" 2>/dev/null || true
        wait "$watch_pid" 2>/dev/null || true
      fi

      local head_out tail_out
      head_out=$(head -c 2000 "$logfile" 2>/dev/null)
      tail_out=$(tail -c 6000 "$logfile" 2>/dev/null)
      rm -f "$logfile"

      rm -f "$PKG_STATE_FILE" 2>/dev/null || true
      date +%s > "$PKG_REFRESH_FILE" 2>/dev/null || true

      printf '{"ok":%s,"simulated":%s,"manager":%s,"package":%s,"exitCode":%s,"head":%s,"tail":%s}' \
        "$( [ "$exit_code" = "0" ] && printf 'true' || printf 'false' )" \
        "$( [ "$simulate" = "true" ] && printf 'true' || printf 'false' )" \
        "$(jstr "$mgr")" \
        "$(jstr "$pkg")" \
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

    # ── SSH: trocar porta (cross-distro, SELinux + firewall) ─────────────
    #
    # Params: { "port": <1024..65535> }
    #
    # Pipeline (defensivo, idempotente):
    #   1. Valida porta (range + diferente da atual + livre).
    #   2. Drop-in `/etc/ssh/sshd_config.d/99-scenter-port.conf` com a nova porta
    #      (mantém o arquivo principal intocado — convenção do RHEL/Debian moderno).
    #   3. Em RHEL/Rocky/Alma/Fedora: instala `policycoreutils-python-utils`
    #      se faltar e roda `semanage port` (try add → modify se já existe).
    #   4. Firewall: firewalld (RHEL) OU ufw (Debian/Ubuntu) — abre a nova
    #      porta. Não fecha a 22 (segurança em camadas — user decide).
    #   5. `sshd -t` valida config; se falhar, REVERTE o drop-in e aborta.
    #   6. `systemctl reload sshd` (não restart — evita derrubar sessões).
    #   7. Invalida cache de audit pro próximo heartbeat refletir.
    #
    # Retorno: { ok, port, before, os, selinux, firewall, hint, error? }
    # Falhas em ETAPAS opcionais (firewall não detectado, SELinux disabled)
    # NÃO abortam — só são reportadas no JSON.
    sec_change_ssh_port)
      local new_port current_port drop_in os_family pkg_mgr fw_mode
      local selinux_status semanage_action firewall_action err

      new_port=$(printf '%s' "$params" | sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\([0-9]\+\).*/\1/p')
      if [ -z "$new_port" ] || [ "$new_port" -lt 1024 ] || [ "$new_port" -gt 65535 ]; then
        printf '{"ok":false,"error":"porta inválida — informe um inteiro 1024..65535"}'
        return
      fi

      # Porta atual via sshd -T (resolve includes); fallback grep.
      current_port=$(sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}')
      [ -z "$current_port" ] && current_port=22
      if [ "$current_port" = "$new_port" ]; then
        printf '{"ok":true,"port":%d,"hint":"sshd já está em %d, nada a fazer"}' "$new_port" "$new_port"
        return
      fi

      # Conflito de porta? (já em uso por outro serviço)
      if command -v ss >/dev/null 2>&1 && ss -tlnH 2>/dev/null | awk -v p="$new_port" '$4 ~ ":"p"$"' | grep -q .; then
        printf '{"ok":false,"error":"porta %d já está em uso por outro serviço","before":%d}' "$new_port" "$current_port"
        return
      fi

      # Detecta família do OS (rhel|debian|other) + pkg mgr.
      os_family=other
      pkg_mgr=
      if [ -r /etc/os-release ]; then
        # shellcheck disable=SC1091
        . /etc/os-release
        case "${ID_LIKE:-} ${ID:-}" in
          *rhel*|*fedora*|*centos*|*rocky*|*almalinux*|*ol*)
            os_family=rhel; command -v dnf >/dev/null 2>&1 && pkg_mgr=dnf || pkg_mgr=yum ;;
          *debian*|*ubuntu*)
            os_family=debian; pkg_mgr=apt ;;
        esac
      fi

      # Escreve drop-in. Backup do existente pra rollback.
      drop_in=/etc/ssh/sshd_config.d/99-scenter-port.conf
      mkdir -p /etc/ssh/sshd_config.d 2>/dev/null || true
      local prev_content=""
      [ -f "$drop_in" ] && prev_content=$(cat "$drop_in")
      printf '# Gerenciado pelo sCenter — não editar manualmente.\nPort %d\n' "$new_port" > "$drop_in"

      # ── SELinux (RHEL/Rocky/Alma/Fedora) ──────────────────────────────
      selinux_status="n/a"
      semanage_action="skipped"
      if [ "$os_family" = "rhel" ] && command -v getenforce >/dev/null 2>&1; then
        selinux_status=$(getenforce 2>/dev/null || echo "unknown")
        if [ "$selinux_status" != "Disabled" ]; then
          # Instala semanage se não tem (idempotente).
          if ! command -v semanage >/dev/null 2>&1; then
            "$pkg_mgr" install -y policycoreutils-python-utils >/dev/null 2>&1 \
              || "$pkg_mgr" install -y policycoreutils-python >/dev/null 2>&1
          fi
          if command -v semanage >/dev/null 2>&1; then
            # Idempotência: se a porta já está labeled como ssh_port_t, skip.
            # Senão tenta -a; se -a falhar com "already defined", tenta -m.
            if semanage port -l 2>/dev/null | awk '$1=="ssh_port_t"' | grep -qE "(^|[, ])${new_port}([, ]|$)"; then
              semanage_action="already_labeled"
            elif semanage port -a -t ssh_port_t -p tcp "$new_port" 2>/tmp/.sem_err; then
              semanage_action="added"
            elif semanage port -m -t ssh_port_t -p tcp "$new_port" 2>>/tmp/.sem_err; then
              semanage_action="modified"
            else
              err=$(head -c 300 /tmp/.sem_err 2>/dev/null || echo)
              # Rollback do drop-in e aborta — sshd não vai conseguir bindar.
              if [ -n "$prev_content" ]; then
                printf '%s' "$prev_content" > "$drop_in"
              else
                rm -f "$drop_in"
              fi
              rm -f /tmp/.sem_err
              printf '{"ok":false,"error":"semanage falhou: %s","before":%d,"selinux":%s}' \
                "$(printf '%s' "$err" | sed 's/"/\\"/g')" "$current_port" "$(jstr "$selinux_status")"
              return
            fi
            rm -f /tmp/.sem_err
          else
            semanage_action="semanage_unavailable"
          fi
        else
          semanage_action="selinux_disabled"
        fi
      fi

      # ── Firewall ─────────────────────────────────────────────────────
      firewall_action="none_detected"
      fw_mode=""
      if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
        fw_mode=firewalld
        if firewall-cmd --quiet --permanent --add-port="${new_port}/tcp" 2>/dev/null \
           && firewall-cmd --quiet --reload 2>/dev/null; then
          firewall_action="firewalld_opened"
        else
          firewall_action="firewalld_failed"
        fi
      elif command -v ufw >/dev/null 2>&1; then
        # ufw pode estar inactive — comando ainda registra rule pra quando ativar.
        fw_mode=ufw
        if ufw allow "${new_port}/tcp" >/dev/null 2>&1; then
          firewall_action="ufw_allowed"
        else
          firewall_action="ufw_failed"
        fi
      fi

      # ── Valida config + reload ───────────────────────────────────────
      if ! sshd -t 2>/tmp/.sshd_err; then
        err=$(head -c 300 /tmp/.sshd_err 2>/dev/null || echo "sshd -t falhou")
        rm -f /tmp/.sshd_err
        # Rollback do drop-in pra não deixar sshd quebrado.
        if [ -n "$prev_content" ]; then
          printf '%s' "$prev_content" > "$drop_in"
        else
          rm -f "$drop_in"
        fi
        printf '{"ok":false,"error":"sshd -t rejeitou config: %s","before":%d}' \
          "$(printf '%s' "$err" | sed 's/"/\\"/g')" "$current_port"
        return
      fi
      rm -f /tmp/.sshd_err

      # Reload preserva sessões em andamento (vs restart). Em distros que
      # só têm sshd via socket, systemctl reload-or-restart.
      local svc reload_out reload_rc
      svc=sshd
      systemctl list-unit-files 2>/dev/null | grep -q '^ssh\.service' && svc=ssh
      reload_out=$(systemctl reload-or-restart "$svc" 2>&1)
      reload_rc=$?
      if [ "$reload_rc" -ne 0 ]; then
        # Última cartada: restart explícito.
        reload_out=$(systemctl restart "$svc" 2>&1)
        reload_rc=$?
      fi
      if [ "$reload_rc" -ne 0 ]; then
        printf '{"ok":false,"error":"falha ao reiniciar %s: %s","before":%d}' \
          "$svc" "$(printf '%s' "$reload_out" | head -c 200 | sed 's/"/\\"/g')" "$current_port"
        return
      fi

      # Invalida audit cache.
      rm -f "$SECURITY_STATE_FILE" 2>/dev/null || true

      printf '{"ok":true,"port":%d,"before":%d,"os":%s,"selinux":%s,"semanage":%s,"firewall":%s,"hint":%s}' \
        "$new_port" "$current_port" \
        "$(jstr "$os_family")" "$(jstr "$selinux_status")" "$(jstr "$semanage_action")" \
        "$(jstr "$firewall_action")" \
        "$(jstr "Conecte na nova porta antes de fechar essa sessão!")"
      ;;

    # ── Security audit refresh (força re-avaliação no próximo heartbeat) ─
    security_refresh)
      # Apaga o timestamp de cache. O próximo `probe_security_json` (no
      # heartbeat seguinte, ≤60s) detecta que não há cache válido e roda
      # o checklist inteiro. Operação instantânea — devolve só ack.
      rm -f "$SECURITY_STATE_FILE" 2>/dev/null || true
      printf '{"ok":true,"hint":"audit roda no próximo heartbeat (≤60s)"}'
      ;;

    # ── Security fixes (tier 1 — safe, no lockout risk) ──────────────────
    sec_fix_shadow_perms)
      # /etc/shadow deve ser 640 root:shadow (Debian) ou 000 root:root (RHEL).
      # 640 funciona universalmente — root lê via syscall, shadow group nada.
      local before after err
      before=$(stat -c '%a %U:%G' /etc/shadow 2>/dev/null)
      if ! chmod 640 /etc/shadow 2>/tmp/.sec_err; then
        err=$(head -c 300 /tmp/.sec_err 2>/dev/null || echo)
        rm -f /tmp/.sec_err
        printf '{"ok":false,"error":%s,"before":%s}' "$(jstr "$err")" "$(jstr "$before")"
        return
      fi
      rm -f /tmp/.sec_err
      after=$(stat -c '%a %U:%G' /etc/shadow 2>/dev/null)
      # Invalida o cache do audit pra próximo heartbeat re-rodar o checklist
      # (sem isso, o user veria "VULNERÁVEL" por até 10min depois do fix).
      rm -f "$SECURITY_STATE_FILE" 2>/dev/null || true
      printf '{"ok":true,"before":%s,"after":%s,"cmd":%s}' \
        "$(jstr "$before")" "$(jstr "$after")" "$(jstr "chmod 640 /etc/shadow")"
      ;;

    sec_fix_sudoers_perms)
      # /etc/sudoers deve ser 440 root:root. `visudo -c` valida sintaxe antes.
      local before after err
      before=$(stat -c '%a %U:%G' /etc/sudoers 2>/dev/null)
      if ! visudo -c -q 2>/tmp/.sec_err; then
        err=$(head -c 300 /tmp/.sec_err 2>/dev/null || echo)
        rm -f /tmp/.sec_err
        printf '{"ok":false,"error":%s,"phase":"validate"}' "$(jstr "$err")"
        return
      fi
      if ! chmod 440 /etc/sudoers 2>/tmp/.sec_err; then
        err=$(head -c 300 /tmp/.sec_err 2>/dev/null || echo)
        rm -f /tmp/.sec_err
        printf '{"ok":false,"error":%s,"before":%s}' "$(jstr "$err")" "$(jstr "$before")"
        return
      fi
      rm -f /tmp/.sec_err
      after=$(stat -c '%a %U:%G' /etc/sudoers 2>/dev/null)
      rm -f "$SECURITY_STATE_FILE" 2>/dev/null || true
      printf '{"ok":true,"before":%s,"after":%s,"cmd":%s}' \
        "$(jstr "$before")" "$(jstr "$after")" "$(jstr "chmod 440 /etc/sudoers")"
      ;;

    sec_install_fail2ban)
      # Instala fail2ban via package manager da distro + enable + start.
      # Streaming de log igual ao apply_updates (caller seta SCENTER_TASK_ID).
      # Em servidor cPanel, recusa — cPHulk já cobre o papel, instalar fail2ban
      # em paralelo gera conflito de iptables + duplica regras.
      if [ -x /usr/local/cpanel/bin/whmapi1 ] || [ -f /usr/local/cpanel/version ]; then
        printf '{"error":"servidor cPanel — use cPHulk em vez de fail2ban (WHM › Security Center › cPHulk Brute Force Protection)"}'
        return
      fi
      local mgr task_id logfile watch_pid exit_code
      task_id="${SCENTER_TASK_ID:-}"
      logfile="/tmp/.scenter-sec-${task_id:-$$}.log"
      : > "$logfile"
      if [ -n "$task_id" ]; then
        ( stream_log_to_task "$task_id" "$logfile" ) &
        watch_pid=$!
      fi
      mgr=$(detect_pkg_manager)
      {
        echo "[sCenter] instalando fail2ban via $mgr…"
        case "$mgr" in
          apt)
            DEBIAN_FRONTEND=noninteractive apt-get update -y 2>&1
            DEBIAN_FRONTEND=noninteractive apt-get install -y fail2ban 2>&1
            ;;
          dnf) dnf -y install fail2ban 2>&1 ;;
          yum) yum -y install epel-release 2>&1 ; yum -y install fail2ban 2>&1 ;;
          zypper) zypper --non-interactive install fail2ban 2>&1 ;;
          *) echo "[sCenter] gerenciador não suportado: $mgr"; exit 1 ;;
        esac
      } >> "$logfile" 2>&1
      exit_code=$?
      if [ "$exit_code" = "0" ]; then
        echo "[sCenter] habilitando e iniciando o serviço…" >> "$logfile"
        systemctl enable --now fail2ban >> "$logfile" 2>&1 || exit_code=$?
      fi
      [ -n "$task_id" ] && flush_log_to_task
      [ -n "$watch_pid" ] && kill "$watch_pid" 2>/dev/null
      [ -n "$watch_pid" ] && wait "$watch_pid" 2>/dev/null
      rm -f "$logfile"
      # Invalida o audit pra próximo heartbeat refletir o serviço já ativo.
      rm -f "$SECURITY_STATE_FILE" 2>/dev/null || true
      printf '{"ok":%s,"exitCode":%s,"manager":%s}' \
        "$( [ "$exit_code" = "0" ] && echo true || echo false )" \
        "$(jnum "$exit_code")" "$(jstr "$mgr")"
      ;;

    sec_install_unattended_upgrades)
      # Apt-only (Debian/Ubuntu). Em outras distros falha clean.
      local task_id logfile watch_pid exit_code
      task_id="${SCENTER_TASK_ID:-}"
      logfile="/tmp/.scenter-sec-${task_id:-$$}.log"
      : > "$logfile"
      if [ -n "$task_id" ]; then
        ( stream_log_to_task "$task_id" "$logfile" ) &
        watch_pid=$!
      fi
      if ! command -v apt-get >/dev/null 2>&1; then
        echo "[sCenter] unattended-upgrades é apt-only — distro não suportada" >> "$logfile"
        [ -n "$task_id" ] && flush_log_to_task
        [ -n "$watch_pid" ] && kill "$watch_pid" 2>/dev/null
        rm -f "$logfile"
        printf '{"ok":false,"error":"apt-only"}'
        return
      fi
      {
        echo "[sCenter] instalando unattended-upgrades…"
        DEBIAN_FRONTEND=noninteractive apt-get update -y 2>&1
        DEBIAN_FRONTEND=noninteractive apt-get install -y unattended-upgrades 2>&1
        echo "[sCenter] habilitando configuração padrão (prioridade low)…"
        # Reconfigure sem prompt (low priority = aceita defaults).
        echo 'unattended-upgrades unattended-upgrades/enable_auto_updates boolean true' \
          | debconf-set-selections 2>&1
        dpkg-reconfigure -fnoninteractive -plow unattended-upgrades 2>&1 || true
      } >> "$logfile" 2>&1
      exit_code=$?
      [ -n "$task_id" ] && flush_log_to_task
      [ -n "$watch_pid" ] && kill "$watch_pid" 2>/dev/null
      [ -n "$watch_pid" ] && wait "$watch_pid" 2>/dev/null
      rm -f "$logfile"
      rm -f "$SECURITY_STATE_FILE" 2>/dev/null || true
      printf '{"ok":%s,"exitCode":%s}' \
        "$( [ "$exit_code" = "0" ] && echo true || echo false )" \
        "$(jnum "$exit_code")"
      ;;

    run_shell)
      # Roda comando custom via `bash -lc`. Stream live de stdout+stderr
      # pro task log. Timeout configurável via params.timeoutSec (default
      # 300s, máximo 7200s). Use com cuidado — é RCE no servidor, mas a
      # comunicação só passa pelo token assinado do agent, então só quem
      # tem acesso ao workspace consegue disparar.
      local task_id logfile watch_pid exit_code raw_cmd cmd_b64 cmd timeout_sec
      task_id="${SCENTER_TASK_ID:-}"
      logfile="/tmp/.scenter-shell-${task_id:-$$}.log"
      : > "$logfile"

      # Extrai params:
      #   • commandB64 (base64 do comando) — preferido, sobrevive a qualquer
      #     caractere especial sem quoting hell.
      #   • command (string bruta) — fallback, mas backend manda sempre b64.
      cmd_b64=$(printf '%s' "$params" | sed -n 's/.*"commandB64"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
      if [ -n "$cmd_b64" ]; then
        cmd=$(printf '%s' "$cmd_b64" | base64 -d 2>/dev/null)
      else
        # Fallback string crua — limitação: não suporta aspas dentro do JSON.
        raw_cmd=$(printf '%s' "$params" | sed -n 's/.*"command"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
        cmd="$raw_cmd"
      fi
      timeout_sec=$(printf '%s' "$params" | sed -n 's/.*"timeoutSec"[[:space:]]*:[[:space:]]*\([0-9]\+\).*/\1/p')
      [ -z "$timeout_sec" ] && timeout_sec=300
      # Clamp: 1..7200
      [ "$timeout_sec" -lt 1 ] && timeout_sec=1
      [ "$timeout_sec" -gt 7200 ] && timeout_sec=7200

      if [ -z "$cmd" ]; then
        echo "[sCenter] params.command vazio" >> "$logfile"
        printf '{"ok":false,"error":"command vazio"}'
        return
      fi

      if [ -n "$task_id" ]; then
        ( stream_log_to_task "$task_id" "$logfile" ) &
        watch_pid=$!
      fi
      {
        echo "[sCenter] timeout: ${timeout_sec}s · uid: $(id -un)@$(hostname)"
        echo "[sCenter] \$ $cmd"
        echo "----- output -----"
        # `bash -lc` pra carregar PATH/login env. timeout duro pra não pendurar.
        timeout "$timeout_sec" bash -lc "$cmd" 2>&1
      } >> "$logfile" 2>&1
      exit_code=$?
      {
        echo "----- fim -----"
        if [ "$exit_code" = "124" ]; then
          echo "[sCenter] TIMEOUT atingido (${timeout_sec}s) — comando interrompido."
        fi
        echo "[sCenter] exit code: $exit_code"
      } >> "$logfile" 2>&1
      [ -n "$task_id" ] && flush_log_to_task
      [ -n "$watch_pid" ] && kill "$watch_pid" 2>/dev/null
      [ -n "$watch_pid" ] && wait "$watch_pid" 2>/dev/null
      rm -f "$logfile"
      printf '{"ok":%s,"exitCode":%s,"timeoutSec":%s}' \
        "$( [ "$exit_code" = "0" ] && echo true || echo false )" \
        "$(jnum "$exit_code")" "$(jnum "$timeout_sec")"
      ;;

    cpanel_upgrade)
      # Roda /scripts/upcp pra trazer o cPanel pra última versão patch do
      # major instalado. Usa --force pra pular checks que param o upgrade
      # quando o servidor está atrasado (default da operação manual via
      # WHM).
      #
      # Design "sobrevive a restart do agent":
      #   - upcp é spawneado com `setsid nohup` em sessão própria, escrevendo
      #     pra um log e PID file fixos (`/var/log/scenter-cpanel-upgrade.log`,
      #     `/var/run/scenter-cpanel-upgrade.pid`).
      #   - Se o agent morrer (ex.: cpsrvd reinicia e quebra outbound), o upcp
      #     continua. Quando o user dispara `cpanel_upgrade` de novo, esta
      #     tool detecta o PID vivo e faz REATTACH: streama o log existente
      #     pro novo task e aguarda o PID sair.
      #   - Marker `___SCENTER_UPCP_EXIT=N___` no fim do log carrega o exit
      #     code de volta pra dentro da bash (impossível recuperar `$?` de
      #     processo detached).
      local task_id logfile pidfile watch_pid exit_code before_ver after_ver upcp upcp_pid mode
      task_id="${SCENTER_TASK_ID:-}"
      logfile="/var/log/scenter-cpanel-upgrade.log"
      pidfile="/var/run/scenter-cpanel-upgrade.pid"
      upcp="/usr/local/cpanel/scripts/upcp"

      if [ ! -x "$upcp" ]; then
        printf '{"ok":false,"error":"upcp não encontrado"}'
        return
      fi

      mode="spawn"
      # Reattach? Só vale se PID file existe E processo vivo.
      if [ -f "$pidfile" ]; then
        upcp_pid=$(cat "$pidfile" 2>/dev/null | head -n1)
        if [ -n "$upcp_pid" ] && kill -0 "$upcp_pid" 2>/dev/null; then
          mode="reattach"
        else
          # PID file stale — processo já saiu. Limpa e segue pra spawn.
          rm -f "$pidfile" 2>/dev/null
        fi
      fi

      if [ "$mode" = "spawn" ]; then
        : > "$logfile"
        before_ver=$(head -n1 /usr/local/cpanel/version 2>/dev/null)
        {
          echo "[sCenter] versão atual: ${before_ver:-?}"
          echo "[sCenter] iniciando upcp --force (detached, pode levar 15-60 min)…"
          echo "[sCenter] timeout 7200 $upcp --force"
          echo "----- upcp output -----"
        } >> "$logfile"
        # setsid + nohup: roda upcp em sessão própria, sobrevive a HUP/EXIT
        # do parent. Redireciona TODOS os fds pra desacoplar do agent.
        setsid nohup bash -c "
          timeout 7200 '$upcp' --force >> '$logfile' 2>&1
          ec=\$?
          {
            echo
            echo '----- fim do upcp -----'
            echo \"[sCenter] versão depois: \$(head -n1 /usr/local/cpanel/version 2>/dev/null)\"
            echo \"[sCenter] exit code: \$ec\"
            echo \"___SCENTER_UPCP_EXIT=\$ec___\"
          } >> '$logfile'
          rm -f '$pidfile'
        " </dev/null >/dev/null 2>&1 &
        upcp_pid=$!
        # `$!` é o PID do `setsid nohup bash` — o `timeout`/`upcp` reais
        # ficam em filhos. Isso ainda funciona pra `kill -0` (a sessão
        # inteira segue viva até o bash externo terminar).
        echo "$upcp_pid" > "$pidfile"
      else
        before_ver=$(grep -m1 'versão atual:' "$logfile" 2>/dev/null | sed 's/.*versão atual: //' | head -c 50)
        {
          echo
          echo "──────────────────────────────────────"
          echo "[sCenter] REATTACH: já há upcp em execução (PID=$upcp_pid)"
          echo "[sCenter] continuando streaming do log existente…"
          echo "──────────────────────────────────────"
        } >> "$logfile"
      fi

      # Stream o log (do começo — nova task recebe contexto inteiro).
      if [ -n "$task_id" ]; then
        ( stream_log_to_task "$task_id" "$logfile" ) &
        watch_pid=$!
      fi

      # Espera o PID detached terminar. Poll de 5s — upcp não vale mais
      # que isso de latência. Sai por timeout absoluto de 2h pra evitar
      # bug onde o PID file ficou e o processo sumiu sem limpar.
      local waited=0
      local max_wait=$((2 * 60 * 60 + 60)) # 7260s = 2h + 1min slack
      while kill -0 "$upcp_pid" 2>/dev/null; do
        sleep 5
        waited=$((waited + 5))
        if [ "$waited" -ge "$max_wait" ]; then
          echo "[sCenter] watchdog: PID $upcp_pid não saiu em 2h, abandonando wait" >> "$logfile"
          break
        fi
      done

      # Lê exit code do marker no log.
      exit_code=$(grep '___SCENTER_UPCP_EXIT=' "$logfile" 2>/dev/null | tail -n1 | sed 's/.*___SCENTER_UPCP_EXIT=\([0-9]\+\)___.*/\1/')
      [ -z "$exit_code" ] && exit_code=1
      after_ver=$(head -n1 /usr/local/cpanel/version 2>/dev/null)

      [ -n "$task_id" ] && flush_log_to_task
      [ -n "$watch_pid" ] && kill "$watch_pid" 2>/dev/null
      [ -n "$watch_pid" ] && wait "$watch_pid" 2>/dev/null

      # NÃO removemos o logfile — mantém pra inspeção pós-mortem e pra
      # reattach detectar histórico se for o caso. Rotação fica a cargo
      # do próximo spawn (que faz `: > logfile`).

      printf '{"ok":%s,"exitCode":%s,"beforeVersion":%s,"afterVersion":%s,"mode":%s}' \
        "$( [ "$exit_code" = "0" ] && echo true || echo false )" \
        "$(jnum "$exit_code")" \
        "$( [ -n "$before_ver" ] && jstr "$before_ver" || printf 'null' )" \
        "$( [ -n "$after_ver" ] && jstr "$after_ver" || printf 'null' )" \
        "$(jstr "$mode")"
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
    # Garante tooling de detecção de reboot uma vez (marker em /var/lib/scenter).
    # No-op em servidores que já têm. Não bloqueia o tick se falhar.
    ensure_reboot_tooling
    # Auto-recover do worker — se a service `scenter-worker` morreu (sem
    # restart pelo systemd porque exit code foi 0, ou crash entre upcp +
    # reinício de cpanel), o tick acorda ela. Idempotente:
    #   • Active → no-op
    #   • Failed/dead → start
    # Roda 1×/min no tick, então a janela de "worker morto" max ~60s.
    if command -v systemctl >/dev/null 2>&1; then
      if ! systemctl is-active --quiet scenter-worker.service 2>/dev/null; then
        systemctl start scenter-worker.service 2>/dev/null || true
      fi
    fi
    post_heartbeat
    hb_rc=$?
    # Inventário completo de pacotes — só coleta/envia quando mudou. Nunca
    # derruba o tick: o código de saída continua sendo o do heartbeat.
    inventory_tick || true
    exit "$hb_rc"
    ;;
  worker) worker_loop ;;
  *)      echo "uso: $0 {tick|worker|--uninstall}" >&2; exit 2 ;;
esac
