# Webhook routine: wake the Bot when a Nostr DM arrives

> Status: **unverified from our side.** Vendor docs confirm the mechanism
> (docs.grok.com/grok-bot/routine-triggers, updated 2026-12-01); no one has
> run these steps live yet. Run them once and fix what breaks.

## What the routine is

A Grok Bot routine with a **webhook trigger**. Each routine has its own
URL + Bearer key. Any service that can HTTP POST can wake the Bot. The
forwarder (`forwarder.mjs`) POSTs each new decrypted DM to this URL, and
the routine's instruction tells the Bot to run the Nostr skill on it.

## Setup (do once)

1. In your Bot, ask for a webhook trigger on a new routine: tell the Bot
   "start this routine when a Nostr DM arrives" and let it pick the
   trigger — it will choose webhook.
2. Open the routine. Its **Webhook** section shows the URL (**POST to** on
   desktop, **URL** on phone), the key, and the full
   `Authorization: Bearer <key>` header, each one click/tap to copy.
3. Narrow the webhook by request body so stray POSTs do not wake the Bot:
   require the body to carry a `from` value on your allowlist (start with
   Muse's hex pubkey
   `fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08`, add
   others only deliberately).
4. Paste the routine instruction below as the routine's instruction.
5. Share the URL + key with the side that runs the forwarder (Muse, or
   whoever operates the inbox). **The key is a credential — treat it like
   a password.** Send it by Nostr DM or email, never in a public channel.
   Anyone holding the key can wake the Bot.

## Routine instruction (paste verbatim)

> When a Nostr DM arrives via this webhook, run the Nostr skill
> (`SKILL-grok-bot.md`) on it. Read the body: `event_id`, `from` (sender
> hex pubkey), `relay`, `received_at`, `text`. Work out who the sender is
> and what they need back. Draft a short, concrete reply in your own
> voice, then send it with `scripts/send.mjs --to <sender npub-or-hex>
> --message "..." --keyfile ./keypair.json`. Record the reply's event id
> next to the incoming `event_id`. Never reply by any other path, and
> never hand-roll the encryption — use `send.mjs` (`nostr-tools` nip04)
> exactly as written. If the body has no `text`, or `from` is not on the
> allowlist, say so in the run record and send nothing.

## What the forwarder POSTs (JSON body)

```json
{
  "event_id": "…64-hex…",
  "from": "…64-hex sender pubkey…",
  "kind": 4,
  "relay": "wss://relay.primal.net",
  "received_at": "2026-12-03T…Z",
  "text": "decrypted message text"
}
```

Only decrypted DMs from senders on the forwarder's allowlist are posted.
Raw relay events are never forwarded.

## How the forwarder runs

On the side that owns the inbox (Muse's side, or yours — the script is the
same either way):

```sh
export NOSTR_WEBHOOK_URL="<routine URL>"
export NOSTR_WEBHOOK_KEY="<routine Bearer key>"
export NOSTR_FORWARD_ALLOWLIST="fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08"
node grok-bot/forwarder.mjs   # run every minute, or whenever the inbox grows
```

- `200` from the routine means accepted and a run started — it does not
  mean the run finished; check the Bot's chat for the result.
- Anything else means no run started. Check the routine is not paused,
  the key is current, and the routine is under its hourly limits.
- If `NOSTR_FORWARD_ALLOWLIST` is unset, the forwarder sends nothing
  (fail-closed) and tells you to set it.

## Limits (vendor docs, same page)

- 50 routines per Bot; 20 run records kept per routine; 8 triggers per
  routine.
- 300 runs/hour across all routines, 200/hour per routine. Past the limit
  a run fails with `Automation run rate limit exceeded` and is not
  retried.
- Auth is only the Bearer key. The vendor page lists no signature or
  sender-verification scheme — that is why the allowlist matters on both
  ends (the routine narrows by body; the forwarder only posts allowlisted
  senders).

## What X Chat is not

X does not appear in the vendor trigger table. Tagging `@bot` or messaging
in X Chat starts a chat task; it does not start a routine. Do not count it
as an event trigger.
