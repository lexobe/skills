#!/usr/bin/env bash
# Muse/Hatch inbox hook. Only pass counts to the host.
set -euo pipefail
umask 077
source "${HATCH_HOOK_RUNTIME:?set HATCH_HOOK_RUNTIME to the hook runtime}"
skill_dir="$(cd "$(dirname "$0")/../.." && pwd)"
state_dir="${NOSTR_STATE_DIR:-$skill_dir/.nostr-node}"
inbox="${NOSTR_INBOX_PATH:-$state_dir/inbox.jsonl}"
watermark="$state_dir/hook-count"
last=0
if [ -f "$watermark" ]; then
  last="$(cat "$watermark")"
  [[ "$last" =~ ^[0-9]+$ ]] || { echo 'invalid hook watermark' >&2; exit 1; }
fi
count=0
if [ -f "$inbox" ]; then count="$(wc -l < "$inbox" | tr -d ' ')"; fi
if (( count < last )); then last=0; fi
if (( count > last )); then
  (wake "new Nostr DMs" "{\"new\": $((count - last)), \"total\": $count}")
else
  (silent "no new Nostr DMs" "{\"total\": $count}")
fi
if [[ "${HATCH_HOOK_DRY_RUN:-0}" != 1 ]]; then
  mkdir -p "$state_dir"
  printf '%s\n' "$count" > "$watermark.$$"
  mv "$watermark.$$" "$watermark"
fi
