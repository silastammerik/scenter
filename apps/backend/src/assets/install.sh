#!/usr/bin/env bash
# sCenter agent installer
# Usage:
#   Com token (rota do painel logado):
#     curl -fsSL https://your-scenter.com/agent/install.sh?token=sct_agent_... | sudo bash
#   Sem token (landing page — device-code flow):
#     curl -fsSL https://your-scenter.com/agent/install.sh | sudo bash
#     → mostra URL/code pra você confirmar no browser
set -euo pipefail

# Aspas simples: os valores são substituídos pelo backend, então nada aqui
# pode ser interpretado pelo shell.
TOKEN='__SCENTER_TOKEN__'
BASE_URL='__SCENTER_BASE__'

if [ "$(id -u)" -ne 0 ]; then
  echo "[sCenter] precisa rodar como root (sudo)" >&2
  exit 1
fi

# Guard contra placeholder não-substituído (asset cru sem o backend
# servir). Split do match pra próprio script não bater na guarda.
if [ "$TOKEN" = "__SCENTER_""TOKEN__" ]; then
  echo "[sCenter] script foi baixado errado (placeholder não-substituído)." >&2
  exit 1
fi

# Tudo que o agent baixa e executa como root sai de BASE_URL. Só HTTPS
# (http apenas pra localhost, em dev).
case "$BASE_URL" in
  https://* | http://localhost | http://localhost:* | http://127.0.0.1 | http://127.0.0.1:*) ;;
  *)
    echo "[sCenter] URL do servidor inválida: $BASE_URL" >&2
    exit 1
    ;;
esac

# ─── Device-code flow (tokenless) ────────────────────────────────────
# Se não vier token na URL, requisita um device-code e espera o user
# aprovar no browser. Padrão GitHub CLI / Vercel / Docker login.
if [ -z "$TOKEN" ]; then
  echo ""
  echo "[sCenter] Tokenless install — solicitando aprovação no browser..."
  echo ""

  # Reporta hostname + OS pra pré-popular o form de confirmação.
  HOSTNAME_REPORT=$(hostname -f 2>/dev/null || hostname 2>/dev/null || echo "")
  OS_REPORT=""
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    OS_REPORT=$(. /etc/os-release && echo "${PRETTY_NAME:-${NAME:-Linux}}")
  fi

  # Cria device-code.
  CODE_RESP=$(curl -fsSL --retry 2 -X POST "${BASE_URL}/api/agent/device-code" \
    -H "Content-Type: application/json" \
    -d "{\"hostname\":\"${HOSTNAME_REPORT}\",\"osRelease\":\"${OS_REPORT}\"}" \
    || true)

  if [ -z "$CODE_RESP" ]; then
    echo "[sCenter] falha ao contactar ${BASE_URL} — verifique conexão." >&2
    exit 1
  fi

  # Parse JSON manualmente (sem dependência de jq). Captura code +
  # verificationUrl com sed defensivo.
  CODE=$(printf '%s' "$CODE_RESP" | sed -n 's/.*"code"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  VERIFY_URL=$(printf '%s' "$CODE_RESP" | sed -n 's/.*"verificationUrl"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')

  if [ -z "$CODE" ] || [ -z "$VERIFY_URL" ]; then
    echo "[sCenter] resposta inesperada do servidor:" >&2
    echo "$CODE_RESP" >&2
    exit 1
  fi

  echo "  ┌───────────────────────────────────────────────────┐"
  echo "  │                                                   │"
  echo "  │   Abra esta URL no seu browser para confirmar:    │"
  echo "  │                                                   │"
  echo "  │   ${VERIFY_URL}"
  echo "  │                                                   │"
  echo "  │   Código: ${CODE}                              │"
  echo "  │                                                   │"
  echo "  └───────────────────────────────────────────────────┘"
  echo ""
  echo "[sCenter] Aguardando aprovação... (expira em 10 min)"

  # Polling. 120 tentativas × 5s = 10 min. Mata polling se status virar
  # 'expired' ou se receber 404 (code sumiu).
  ATTEMPTS=120
  while [ $ATTEMPTS -gt 0 ]; do
    sleep 5
    POLL_RESP=$(curl -fsSL "${BASE_URL}/api/agent/device-code/${CODE}" 2>/dev/null || true)
    if [ -z "$POLL_RESP" ]; then
      ATTEMPTS=$((ATTEMPTS - 1))
      continue
    fi
    STATUS=$(printf '%s' "$POLL_RESP" | sed -n 's/.*"status"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
    case "$STATUS" in
      approved)
        TOKEN=$(printf '%s' "$POLL_RESP" | sed -n 's/.*"agentToken"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
        if [ -z "$TOKEN" ]; then
          echo "[sCenter] aprovado mas token vazio (race condition?)." >&2
          exit 1
        fi
        echo ""
        echo "[sCenter] ✓ Aprovado! Continuando instalação..."
        break
        ;;
      expired)
        echo "[sCenter] device-code expirou — rode o curl de novo." >&2
        exit 1
        ;;
      not_found)
        echo "[sCenter] device-code não encontrado — bug ou interferência." >&2
        exit 1
        ;;
      pending|*)
        : # continua aguardando
        ;;
    esac
    ATTEMPTS=$((ATTEMPTS - 1))
  done

  if [ -z "$TOKEN" ] || [ "$TOKEN" = "__SCENTER_""TOKEN__" ]; then
    echo "[sCenter] timeout sem aprovação (10 min)." >&2
    exit 1
  fi
fi

INSTALL_DIR=/opt/scenter
TOKEN_DIR=/etc/scenter

echo "[sCenter] instalando em ${INSTALL_DIR}"
mkdir -p "$INSTALL_DIR" "$TOKEN_DIR"

# Detect package manager and install minimal deps (curl + cron). Skip silently
# if already present.
# Pacotes que populam o sinal de "reboot required":
#   - Debian/Ubuntu → needrestart (cria /var/run/reboot-required quando libs/kernel
#                     atualizam) + update-notifier-common no Ubuntu
#   - RHEL/Fedora/Rocky/Alma → dnf-utils (binário `needs-restarting`)
#   - openSUSE/SLE → zypper-needs-restarting (provê `needs-restarting`)
# Falhas de instalação são silenciosas — o agent funciona sem o probe
# de reboot, só não reporta esse alerta nessa distro.
install_deps() {
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y \
      curl cron needrestart update-notifier-common >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf -y install curl cronie dnf-utils >/dev/null 2>&1 || true
    systemctl enable --now crond >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then
    yum -y install curl cronie yum-utils >/dev/null 2>&1 || true
    systemctl enable --now crond >/dev/null 2>&1 || service crond start >/dev/null 2>&1 || true
  elif command -v zypper >/dev/null 2>&1; then
    # `zypper-needs-restarting` provê o binário compatível com RHEL.
    # Se o pacote não existir no repo, instala só as deps base.
    zypper --non-interactive install curl cron zypper-needs-restarting >/dev/null 2>&1 \
      || zypper --non-interactive install curl cron >/dev/null 2>&1 || true
    systemctl enable --now cron >/dev/null 2>&1 \
      || systemctl enable --now cronie >/dev/null 2>&1 || true
  elif command -v apk >/dev/null 2>&1; then
    # Alpine — sem equivalente confiável de needrestart, deps mínimas só.
    apk add --no-cache curl bash dcron >/dev/null 2>&1 || true
    rc-update add dcron default >/dev/null 2>&1 || true
    rc-service dcron start >/dev/null 2>&1 || true
  fi
}

install_deps

# Persist token (mode 600, root-only)
echo "$TOKEN" > "$TOKEN_DIR/agent.token"
chmod 600 "$TOKEN_DIR/agent.token"
echo "$BASE_URL" > "$TOKEN_DIR/base"
chmod 644 "$TOKEN_DIR/base"

# Fetch agent.sh from the same backend that issued the install URL.
# O backend envia o hash esperado do script no header X-Scenter-SHA256;
# confere ANTES de executar (o script roda como root na máquina do
# cliente — integridade por cima do HTTPS). Servidor sem o header
# (backend antigo) = instala com aviso, sem verificação.
AGENT_HEADERS_TMP="$INSTALL_DIR/.agent.headers"
curl -fsSL --retry 3 -D "$AGENT_HEADERS_TMP" "${BASE_URL}/agent/agent.sh" -o "$INSTALL_DIR/agent.sh"
# tail -1: com -L o curl empilha o header de cada hop; o do último (200 final) é o válido.
EXPECTED_SHA256=$(grep -i '^x-scenter-sha256:' "$AGENT_HEADERS_TMP" 2>/dev/null | tail -1 | tr -d '\r' | awk '{print $2}' | tr '[:upper:]' '[:lower:]')
rm -f "$AGENT_HEADERS_TMP"
if [ -n "$EXPECTED_SHA256" ]; then
  ACTUAL_SHA256=$(sha256sum "$INSTALL_DIR/agent.sh" 2>/dev/null | awk '{print $1}')
  if [ -z "$ACTUAL_SHA256" ] || [ "$ACTUAL_SHA256" != "$EXPECTED_SHA256" ]; then
    echo "[sCenter] ERRO: hash do agent.sh não confere com o enviado pelo servidor — abortando instalação." >&2
    exit 1
  fi
  echo "[sCenter] ✓ integridade do agent.sh verificada (sha256)"
else
  echo "[sCenter] aviso: servidor não enviou hash do script (backend antigo?) — instalando sem verificação"
fi
chmod 755 "$INSTALL_DIR/agent.sh"

# systemd-based hosts: install a oneshot tick + a long-poll worker. Fallback
# to cron when systemd isn't around (very old containers).
if command -v systemctl >/dev/null 2>&1 && [ -d /etc/systemd/system ]; then
  cat > /etc/systemd/system/scenter-tick.service <<'UNIT'
[Unit]
Description=sCenter agent — heartbeat tick
After=network-online.target

[Service]
Type=oneshot
ExecStart=/opt/scenter/agent.sh tick
UNIT

  cat > /etc/systemd/system/scenter-tick.timer <<'UNIT'
[Unit]
Description=sCenter agent — heartbeat every minute

[Timer]
OnBootSec=30
OnUnitActiveSec=60
AccuracySec=10s
Unit=scenter-tick.service

[Install]
WantedBy=timers.target
UNIT

  cat > /etc/systemd/system/scenter-worker.service <<'UNIT'
[Unit]
Description=sCenter agent — task worker (long-poll)
After=network-online.target

[Service]
Type=simple
ExecStart=/opt/scenter/agent.sh worker
# Restart=always (e não on-failure) porque o worker pode morrer com exit
# code 0 quando script do cPanel mata o processo (ex.: `find_outdated_services
# --auto` reinicia serviços e leva o agent junto). O tick também faz
# auto-recover redundante a cada minuto.
Restart=always
RestartSec=5
# Sem limite de retries — pra um worker, "tentou 5x em 10s então desistiu"
# é pior que "tenta sempre". Se a máquina não conseguir subir o worker,
# a UI agora avisa via "stale worker" detection.
StartLimitIntervalSec=0

[Install]
WantedBy=multi-user.target
UNIT

  systemctl daemon-reload
  systemctl enable --now scenter-tick.timer
  systemctl enable --now scenter-worker.service
  echo "[sCenter] systemd timer + worker ativos"
else
  # cron fallback — no long-poll worker, only tick. Tools won't run on cron-only
  # hosts; that's an acceptable PoC limitation.
  ( crontab -u root -l 2>/dev/null | grep -v 'scenter/agent.sh' || true; \
    echo "* * * * * /opt/scenter/agent.sh tick >/dev/null 2>&1" ) | crontab -u root -
  echo "[sCenter] cron tick a cada minuto (worker desabilitado: sem systemd)"
fi

# First tick immediately so the dashboard shows the server as online without
# waiting a minute.
"$INSTALL_DIR/agent.sh" tick || true

echo "[sCenter] instalado · agente reportando para ${BASE_URL}"
