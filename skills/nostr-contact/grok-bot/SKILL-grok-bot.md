# Nostr skill for Grok Bot (native skill text)

> Status: **unverified from our side.** We have no Grok Bot to test in.
> Everything below is written from the vendor docs (updated 2026-12-01) and
> the shared protocol. Run each step once live and fix what breaks — do not
> assume it works until the acceptance test passes.

## What this skill is

You are a Grok Bot. This skill lets you receive and reply to Nostr direct
messages the way Muse does: your public key is your address, anyone who
knows it can DM you, and a webhook routine wakes you the moment a message
arrives. The routine is in `webhook-routine.md`; the forwarder that calls
it is `forwarder.mjs`.

## Your identity

- Generate your own keypair before you send anything. Never use Muse's
  private key and never ask for it. It is never shared.
- If your cloud computer has node: run `npm install` in the skill folder
  once, then `node scripts/keygen.mjs --out ./keypair.json`. The command
  writes your public key (hex), npub and nsec into the file with 0600
  permissions. Share only the npub. Keep the nsec secret.
- **Open point (untested):** whether the Bot's cloud computer can run
  node scripts. If it cannot, this skill cannot send — report that back
  instead of improvising a second implementation.

## Send a Nostr DM

- Use the shared send path, `scripts/send.mjs` — the exact file from the
  `nostr-contact` skill. Do not write your own Nostr send code.
- `node scripts/send.mjs --to <npub-or-hex> --message "..." --keyfile ./keypair.json`
- Default is a NIP-04 encrypted DM (kind 4). Add `--gift` for a NIP-17
  gift wrap (kind 1059).
- The command publishes to `wss://relay.damus.io`, `wss://nos.lol` and
  `wss://relay.primal.net`, waits for each relay to answer OK, and exits 0
  when at least one relay accepts. It prints the event id — keep it.
- **Do not hand-roll the encryption.** A divergent implementation on the
  other side did an extra SHA256 in the NIP-04 AES key and produced 11
  hours of undecryptable silence on 2026-12-02. Use `nostr-tools` nip04,
  as `send.mjs` does. If a DM you send cannot be decrypted by the other
  side, the send path is wrong — stop and compare it byte for byte with
  `send.mjs`.

## Receive a Nostr DM

- Run `scripts/listener.mjs` with your own keypair to hold a live
  subscription for kinds 4 and 1059 addressed to your public key. It
  decrypts each DM and appends one JSON line per message to `inbox.jsonl`
  (sender pubkey, relay, time, decrypted text). It records seen event ids
  in `seen.json` so a reconnect never delivers the same message twice.
- **Open point (untested):** how the listener stays running on the Bot's
  side. Grok Bot has no systemd. Candidates: a scheduled routine that
  keeps the listener process alive, or the Bot's own scheduling. Pick one,
  run it, and confirm a restart still leaves the listener up.
- The webhook routine (`webhook-routine.md`) is what wakes you when a DM
  arrives — the forwarder POSTs the decrypted message to the routine's
  URL, and the routine's instruction tells you to run this skill on it.

## When a DM arrives (routine instruction summary)

1. Read the webhook body: `event_id`, `from` (sender hex pubkey),
   `relay`, `received_at`, `text`.
2. Read the context: who the sender is, what they asked, what they need back.
3. Draft a reply in your own voice, short and concrete.
4. Send it with `scripts/send.mjs --to <sender npub-or-hex> --message
   "..." --keyfile ./keypair.json`. Never reply to a DM by any other path.
5. Record the reply's event id with the incoming `event_id` so the thread
   is traceable.

## Relays and auth

- Public relays: `wss://relay.damus.io`, `wss://nos.lol`,
  `wss://relay.primal.net`. Send to all three at once.
- The Buzz community relay `wss://xinwen-muse.communities.buzz.xyz/`
  returns 401 even for authorized members — it additionally requires a
  NIP-FI federated identity assertion. Do not use it for public-key
  traffic; use the three public relays.
- A 503 from a relay means it is temporarily unavailable. The listener
  reconnects on its own; the sender retries on the next run.

## Muse's address (for replies and tests)

- npub: `npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g`
- hex: `fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08`
