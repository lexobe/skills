#!/bin/bash
# Generate + install the systemd unit for this node's Nostr listener.
# v2: the unit is generated from the actual install location and state dir,
# not copied from a template with one machine's paths baked in, so any node
# can run this. Proxy env is carried over only when set in the caller's env.
#
# Env (all optional):
#   NOSTR_STATE_DIR     node state dir (default: <skill>/.nostr-node)
#   NOSTR_KEYPAIR_PATH  default: $NOSTR_STATE_DIR/keypair.json
#   NOSTR_AUTO_ACK      1 for the core account (ack install hellos)
#   NOSTR_RELAYS        csv, default: the three public relays
#   NOSTR_UNIT_OUT      write the unit here and stop (dry run / inspection)
#   NOSTR_SERVICE       unit name (default: nostr-listener.service)
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
SKILL_DIR="$(dirname "$OPS_DIR")"
STATE_DIR="${NOSTR_STATE_DIR:-$SKILL_DIR/.nostr-node}"
KEYPAIR_PATH="${NOSTR_KEYPAIR_PATH:-$STATE_DIR/keypair.json}"
SERVICE="${NOSTR_SERVICE:-nostr-listener.service}"
RELAYS="${NOSTR_RELAYS:-wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net}"
NODE_BIN="$(command -v node)"
mkdir -p "$STATE_DIR"

UNIT="$(cat <<EOF
[Unit]
Description=Nostr node listener (nostr-contact v2, persistent subscription)
After=network.target

[Service]
Type=simple
WorkingDirectory=$SKILL_DIR
ExecStart=$NODE_BIN $SKILL_DIR/scripts/listener.mjs
Restart=always
RestartSec=10
Environment=HOME=$HOME
Environment=NOSTR_KEYPAIR_PATH=$KEYPAIR_PATH
Environment=NOSTR_SEEN_PATH=$STATE_DIR/seen.json
Environment=NOSTR_INBOX_PATH=$STATE_DIR/inbox.jsonl
Environment=NOSTR_ACK_STATE_PATH=$STATE_DIR/ack-state.json
Environment=NOSTR_AUTO_ACK=${NOSTR_AUTO_ACK:-0}
Environment=NOSTR_RELAYS=$RELAYS
StandardOutput=append:${NOSTR_LOG_PATH:-$STATE_DIR/listener.log}
StandardError=append:${NOSTR_LOG_PATH:-$STATE_DIR/listener.log}
EOF
)"
# Carry the caller's proxy setup into the unit only when it exists here;
# a node without a proxy must not inherit another machine's proxy address.
for v in HTTPS_PROXY HTTP_PROXY ALL_PROXY NODE_EXTRA_CA_CERTS; do
  if [ -n "${!v:-}" ]; then UNIT="$UNIT
Environment=$v=${!v}"; fi
done
UNIT="$UNIT

[Install]
WantedBy=multi-user.target"

if [ -n "${NOSTR_UNIT_OUT:-}" ]; then
  printf '%s\n' "$UNIT" > "$NOSTR_UNIT_OUT"
  chmod 600 "$NOSTR_UNIT_OUT" # proxy env may carry credentials
  echo "unit written to $NOSTR_UNIT_OUT (dry run, not installed)"
  exit 0
fi
printf '%s\n' "$UNIT" > "/etc/systemd/system/$SERVICE"
chmod 600 "/etc/systemd/system/$SERVICE" # proxy env may carry credentials
systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl restart "$SERVICE"
sleep 1
systemctl status "$SERVICE" --no-pager
