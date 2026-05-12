#!/usr/bin/env bash
# sCenter agent installer
# Usage: curl -fsSL https://your-scenter.com/agent/install.sh?token=sct_agent_... | sudo bash
set -euo pipefail

TOKEN="__SCENTER_TOKEN__"
BASE_URL="__SCENTER_BASE__"

if [ "$(id -u)" -ne 0 ]; then
  echo "[sCenter] precisa rodar como root (sudo)" >&2
  exit 1
fi

if [ "$TOKEN" = "__SCENTER_""TOKEN__" ] || [ -z "$TOKEN" ]; then
  echo "[sCenter] token não substituído. Gere a URL pelo painel sCenter." >&2
  exit 1
fi

INSTALL_DIR=/opt/scenter
TOKEN_DIR=/etc/scenter

echo "[sCenter] instalando em ${INSTALL_DIR}"
mkdir -p "$INSTALL_DIR" "$TOKEN_DIR"

# Detect package manager and install minimal deps (curl + cron). Skip silently
# if already present.
install_deps() {
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y curl cron >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then
    yum -y install curl cronie >/dev/null 2>&1 || true
    systemctl enable --now crond >/dev/null 2>&1 || service crond start >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf -y install curl cronie >/dev/null 2>&1 || true
    systemctl enable --now crond >/dev/null 2>&1 || true
  fi
}

install_deps

# Persist token (mode 600, root-only)
echo "$TOKEN" > "$TOKEN_DIR/agent.token"
chmod 600 "$TOKEN_DIR/agent.token"
echo "$BASE_URL" > "$TOKEN_DIR/base"
chmod 644 "$TOKEN_DIR/base"

# Fetch agent.sh from the same backend that issued the install URL
curl -fsSL --retry 3 "${BASE_URL}/agent/agent.sh" -o "$INSTALL_DIR/agent.sh"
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
Restart=on-failure
RestartSec=5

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
