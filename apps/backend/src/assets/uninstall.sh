#!/usr/bin/env bash
# Uninstall sCenter agent
set -uo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "[sCenter] precisa rodar como root (sudo)" >&2
  exit 1
fi

echo "[sCenter] removendo agent"

# systemd units
if command -v systemctl >/dev/null 2>&1; then
  systemctl disable --now scenter-tick.timer 2>/dev/null || true
  systemctl disable --now scenter-worker.service 2>/dev/null || true
  rm -f /etc/systemd/system/scenter-tick.service \
        /etc/systemd/system/scenter-tick.timer \
        /etc/systemd/system/scenter-worker.service
  systemctl daemon-reload 2>/dev/null || true
fi

# Cron fallback line
if command -v crontab >/dev/null 2>&1; then
  ( crontab -u root -l 2>/dev/null | grep -v 'scenter/agent.sh' || true ) | crontab -u root -
fi

rm -rf /opt/scenter
rm -rf /etc/scenter

echo "[sCenter] removido"
