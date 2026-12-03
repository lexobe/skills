#!/usr/bin/env bash
# Nostr listener watchdog check — standalone form of the 15-minute watchdog
# cron. It checks whether the systemd-managed listener is alive and restores
# it if it is not.
#
# Exit 0: listener alive, or was dead and recovered.
# Exit 1: recovery failed — a human needs to look at it.
#
# It never starts node directly. The listener is systemd-managed; a direct
# start would run a second listener and deliver every DM twice.
#
# Env overrides (defaults are the deployed paths):
#   NOSTR_UNIT_FILE       /etc/systemd/system/nostr-listener.service
#   NOSTR_SERVICE         nostr-listener.service
#   NOSTR_INSTALL_SCRIPT  $HOME/workspace/nostr/install-service.sh
#   NOSTR_LOG_FILE        $HOME/workspace/nostr/listener-skill.log
set -uo pipefail

UNIT_FILE="${NOSTR_UNIT_FILE:-/etc/systemd/system/nostr-listener.service}"
SERVICE="${NOSTR_SERVICE:-nostr-listener.service}"
INSTALL_SCRIPT="${NOSTR_INSTALL_SCRIPT:-$HOME/workspace/nostr/install-service.sh}"
LOG_FILE="${NOSTR_LOG_FILE:-$HOME/workspace/nostr/listener-skill.log}"

alive() { pgrep -af 'listener[.]mjs' >/dev/null 2>&1; }

if alive; then
  echo "listener alive"
  exit 0
fi

echo "listener dead — recovering"
if [ ! -f "$UNIT_FILE" ]; then
  # The unit file lives in /etc and does NOT survive a VM replacement.
  echo "unit file missing (VM replacement?) — reinstalling via $INSTALL_SCRIPT"
  bash "$INSTALL_SCRIPT" || { echo "install-service.sh failed"; exit 1; }
elif ! systemctl is-active --quiet "$SERVICE"; then
  echo "unit present but service not active — restarting"
  systemctl restart "$SERVICE" || { echo "systemctl restart failed"; exit 1; }
fi

sleep 5
if alive && tail -n 30 "$LOG_FILE" 2>/dev/null | grep -Eq 'subscribed|EOSE'; then
  echo "listener recovered and connected"
  exit 0
fi
if alive; then
  echo "listener process is up but no subscribed/EOSE line in recent log — check $LOG_FILE"
  exit 1
fi
echo "listener still not running after recovery"
exit 1
