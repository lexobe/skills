#!/usr/bin/env bash
# Nostr DM inbox watcher: wakes an agent when listener.mjs appends new
# decrypted DMs to ~/workspace/nostr/inbox.jsonl.
# Watermark is the inbox line count, kept under ~/hooks/state/nostr-dm/.
# Dry runs (HATCH_HOOK_DRY_RUN=1) never write state.
set -euo pipefail
source "$HATCH_HOOK_RUNTIME"

INBOX="$HOME/workspace/nostr/inbox.jsonl"
STATE_DIR="$HOME/hooks/state/nostr-dm"
STATE_FILE="$STATE_DIR/last_count"
mkdir -p "$STATE_DIR"

last=0
if [ -f "$STATE_FILE" ]; then
  last=$(cat "$STATE_FILE" 2>/dev/null || echo 0)
  [ -z "$last" ] && last=0
fi

count=0
if [ -f "$INBOX" ]; then
  count=$(wc -l < "$INBOX" | tr -d ' ')
  [ -z "$count" ] && count=0
fi

if [ "$count" -gt "$last" ]; then
  if [ "$HATCH_HOOK_DRY_RUN" = "1" ]; then
    wake "new Nostr DMs (dry run)" "{\"new\": $((count - last)), \"total\": $count}"
  else
    echo "$count" > "$STATE_FILE"
    wake "new Nostr DMs" "{\"new\": $((count - last)), \"total\": $count}"
  fi
else
  silent "no new Nostr DMs" "{\"total\": $count}"
fi
