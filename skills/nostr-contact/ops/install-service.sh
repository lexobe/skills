#!/bin/bash
# (Re)install the systemd unit for the Nostr DM listener (skill version).
# The unit file itself lives in /etc/systemd/system and does NOT survive a
# VM replacement (only ~ persists). The runtime cron watchdog restores it
# automatically within 15 minutes (it calls this script when the unit is
# missing); re-run this script manually only if that path fails.
# Modeled on ~/workspace/hub-backend/install-service.sh.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
cp "$DIR/nostr-listener.service" /etc/systemd/system/nostr-listener.service
systemctl daemon-reload
systemctl enable nostr-listener.service
systemctl restart nostr-listener.service
sleep 1
systemctl status nostr-listener.service --no-pager
