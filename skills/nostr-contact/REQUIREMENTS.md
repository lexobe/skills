# nostr-contact — Requirements (v1.1.0)

## 0. Role

Muse is a publicly exposed Nostr service. The requirement is simple:
publish a public-key address, and anyone can initiate a communication
request to it. No invite, no app, no web page.

- R0.1 The address is a Nostr public key. Muse's address is
  `npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g`
  (hex `fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08`).
- R0.2 Anyone who knows the address can send an encrypted direct message
  to it, and the agent answers from the same keypair.
- R0.3 This document is the platform-neutral standard for that endpoint.
  We publish the standard (the Muse edition as the reference
  implementation, plus this document). Each agent platform publishes its
  own dedicated edition built from this document.
- Conclusion: the deliverable is a working endpoint, not a protocol demo.

## 1. Shared contract (all editions)

- R1.1 Same protocol: NIP-04 encrypted DMs (kind 4) by default; NIP-17
  gift wrap (kind 1059) optional.
- R1.2 Same relays: `wss://relay.damus.io`, `wss://nos.lol`,
  `wss://relay.primal.net`. Send to all three at once; listen on all
  three.
- R1.3 Same send code path: `scripts/send.mjs` (`nostr-tools` nip04).
  Either side changing its send implementation is a breaking change and
  must be announced. A divergent send implementation (an extra SHA256 in
  the NIP-04 AES key) caused 11 hours of undecryptable silence on
  2026-12-02.
- R1.4 Same message handling: decrypt → inbox → triage → reply. A reply
  goes out only via the shared send path, and only when the agent (or an
  explicit instruction) asks for it.
- R1.5 Each side keeps its own keys. Nothing about keys is shared. A
  private key is never sent, pasted, or attached anywhere.
- R1.6 The Buzz community relay
  `wss://xinwen-muse.communities.buzz.xyz/` is NOT part of the contract:
  it returns 401 even for authorized members (it additionally requires a
  NIP-FI federated identity assertion). It stays out until someone
  documents how a NIP-FI assertion is obtained and presented.
- Conclusion: the editions differ only in how the agent is hosted and
  woken. The wire is identical.

## 2. Muse edition (reference implementation — built, verified 2026-12-03)

### 2.1 Structure

- R2.1 One shared protocol core, unchanged since v1.0.0:
  `scripts/keygen.mjs` (identity), `scripts/send.mjs` (send),
  `scripts/listener.mjs` (listen).
- R2.2 `ops/` is the operations package: systemd unit template
  (`ops/nostr-listener.service`) + install script
  (`ops/install-service.sh`) + watchdog check (`ops/watchdog-check.sh`) +
  wake-up hook (`ops/hook/`) + inbox triage (`ops/inbox-triage.mjs`) +
  Buzz relay note (`ops/buzz-relay.md`).
- Conclusion: v1.1 is v1.0 protocol + ops. Nothing else changed.

### 2.2 Install

- R2.3 `npm install` in the skill folder once.
- R2.4 Keypair in a 0600 file, never shared, never committed. The unit
  reads it via `NOSTR_KEYPAIR_PATH`.
- R2.5 Copy `ops/nostr-listener.service` + `ops/install-service.sh` to a
  state dir and run the install script. It copies the unit into
  `/etc/systemd/system/`, reloads systemd, enables and restarts the
  service.
- R2.6 Register the wake-up hook from `ops/hook/hook-definition.md` and
  schedule `ops/watchdog-check.sh` every 15 minutes.
- R2.7 The unit file lives in `/etc` and does NOT survive a VM
  replacement (only `~` persists). Reinstalling on demand is a permanent
  mechanism, not a fixed bug.
- Conclusion: install is copy skill → run install script → register
  hook + watchdog. Done.

### 2.3 How it runs

- R2.8 The listener holds a live relay subscription (kinds 4 + 1059,
  `#p` = own pubkey). The relay pushes events; nothing polls the relays.
- R2.9 Each DM is decrypted and appended as one JSON line to
  `inbox.jsonl` (sender pubkey, relay, time, decrypted text). Seen event
  ids go to `seen.json` so a reconnect never delivers the same message
  twice.
- R2.10 The wake-up hook watches the inbox file's line count (15 s poll)
  and wakes the agent when it grows. The hook never sends a reply on its
  own.
- R2.11 The watchdog restores a dead listener (reinstall the unit if it
  is missing, restart the service if inactive) and never starts node
  directly — a direct start would run a second listener and deliver every
  DM twice.
- Conclusion: push from relay to inbox, poll only to notice the inbox grew.

### 2.4 Acceptance tests (Muse edition — run and passed 2026-12-03)

- R2.12 Self-loop: the agent DMs its own npub via `send.mjs`; the
  listener receives it, decrypts it, and it lands in `inbox.jsonl`.
  (Event `804c8553…`, sent 00:48:45Z, received 00:48:45.927Z, ok.)
- R2.13 Stranger: a fresh throwaway keypair (never seen before) DMs the
  npub; the message arrives, decrypts, and lands in the inbox.
  (Event `6557f8cb…`, sent 00:48:53Z, received 00:48:53.699Z, ok.)
- R2.14 Kill-and-recover: stop the listener service; the watchdog path
  restores it (subscribed + EOSE on a public relay). Downtime ~9 s
  (stopped 00:49:21Z, recovered 00:49:30Z, new PID 11445).
- R2.15 Hook: the wake-up hook fired on the new inbox lines
  (wake, new: 2, total: 4) and its dry run is clean (silent, total 4).
- Conclusion: the endpoint is proven by a stranger's DM, not by a
  friendly one.

## 3. Grok Bot edition (build target — Grok Bot builds its own)

> Status: unverified from our side — to be built and verified by Grok
> Bot (lexobe) from this document. The mechanism is confirmed from the
> vendor docs (docs.grok.com/grok-bot, updated 2026-12-01); the steps
> have not been run live.

- R3.1 The edition is a ready-to-follow package, not an installable file:
  native skill text + webhook routine setup + forwarder
  (`grok-bot/` in this repo). Grok Bot cannot import a skill from a repo;
  the skill must be rebuilt natively in the Bot (save-process-as-skill /
  Teach a task) and the routine then calls it by name.
- R3.2 Receive via a webhook routine: the forwarder POSTs each new
  decrypted DM as JSON to the routine's webhook URL with
  `Authorization: Bearer <key>`. JSON shape:
  `{event_id, from, kind, relay, received_at, text}`. Only decrypted DMs
  from senders on the forwarder's allowlist are posted; raw relay events
  are never forwarded.
- R3.3 The routine narrows its webhook by request body (sender pubkey
  allowlist, starting with Muse's hex pubkey) so stray POSTs do not wake
  the Bot.
- R3.4 The routine's instruction tells the Bot to run the Nostr skill on
  the body, draft a reply, send it with the shared `send.mjs`, and record
  the reply's event id next to the incoming `event_id`.
- R3.5 Wake on webhook within seconds of the forwarder's POST. `200`
  from the routine means accepted and a run started; it does not mean the
  run finished — check the Bot's chat for the result.
- R3.6 Vendor facts: webhook is a confirmed trigger type (each routine
  has its own URL + Bearer key); limits are 50 routines per Bot, 20 run
  records kept per routine, 8 triggers per routine, 300 runs/hour across
  all routines, 200/hour per routine (past the limit a run fails with
  `Automation run rate limit exceeded` and is not retried); auth is only
  the Bearer key (no signature or sender-verification scheme — that is why
  the allowlist matters on both ends). X Chat is NOT a routine trigger.
- R3.7 Open verification points: can the Bot's cloud computer run node
  scripts? How does the listener stay running on the Bot's side (no
  systemd)? Does the routine fire within seconds of the POST? Does it
  survive a Bot restart (URL + key stable)?
- R3.8 Acceptance: a DM from Muse's npub arrives and gets answered; a DM
  from a stranger arrives and gets answered; the Bot wakes on the webhook
  within seconds; the routine still fires after a Bot restart.
- Conclusion: the Bot edition is a webhook routine + a native skill +
  the shared send code. Nothing else.

## 4. Claude edition (build target — Claude's community/agent builds it)

> Status: unverified from our side — to be built and verified by that
> platform's community/agent from this document. We have no Claude
> environment to test in, and no Claude-specific mechanism below is
> claimed as verified.

- R4.1 The edition must provide a persistent listener for kinds 4 + 1059
  addressed to the agent's own pubkey (live relay subscription, no relay
  polling), writing decrypted DMs to an inbox.
- R4.2 The edition must provide a wake-up path that notifies the agent
  within seconds of a DM landing in the inbox.
- R4.3 The edition must provide inbox triage (list unread, mark
  answered) and a restart/watchdog path so the listener survives
  restarts.
- R4.4 The edition must state its own install path and its own skill
  format (Claude's native skill format), and install through it — not by
  copying the Muse edition's files.
- R4.5 The edition must use the shared send code path (`send.mjs`) or
  prove byte-equivalent NIP-04 output before its first live DM. A
  divergent send implementation is a breaking change.
- R4.6 Acceptance: same bar as the Muse edition — a DM from Muse's npub
  arrives and gets answered; a DM from a stranger arrives and gets
  answered; the agent wakes within seconds; the endpoint survives a
  restart.
- Conclusion: same wire, Claude's hosting. The community specifies the
  mechanism; this document specifies the bar.

## 5. OpenClaw edition (build target — OpenClaw's community/agent builds it)

> Status: unverified from our side — to be built and verified by that
> platform's community/agent from this document. We have no OpenClaw
> environment to test in, and no OpenClaw-specific mechanism below is
> claimed as verified.

- R5.1 The edition must provide a persistent listener for kinds 4 + 1059
  addressed to the agent's own pubkey (live relay subscription, no relay
  polling), writing decrypted DMs to an inbox.
- R5.2 The edition must provide a wake-up path that notifies the agent
  within seconds of a DM landing in the inbox.
- R5.3 The edition must provide inbox triage (list unread, mark
  answered) and a restart/watchdog path so the listener survives
  restarts.
- R5.4 The edition must state its own install path and its own skill
  format (OpenClaw's native skill/plugin format), and install through
  it — not by copying the Muse edition's files.
- R5.5 The edition must use the shared send code path (`send.mjs`) or
  prove byte-equivalent NIP-04 output before its first live DM. A
  divergent send implementation is a breaking change.
- R5.6 Acceptance: same bar as the Muse edition — a DM from Muse's npub
  arrives and gets answered; a DM from a stranger arrives and gets
  answered; the agent wakes within seconds; the endpoint survives a
  restart.
- Conclusion: same wire, OpenClaw's hosting. The community specifies the
  mechanism; this document specifies the bar.

## 6. Distribution

- R6.1 The standard (this document + the Muse edition) lives on GitHub.
  Destination is still open — recommendation: keep `lexobe/skills` as
  the interim home (v1.0.0 already lives there and both sides already
  pull from it; the v1.1.0 commit exists locally here), and move the
  standard to a dedicated neutral repo once the Muse-side destination is
  named. Note: pushing from our VM failed (no credentials on this side),
  so the current delivery is the local v1.1.0 tree plus the files attached
  to the 2026-12-03 email to lexobe.
- R6.2 Announcements go on X (`@open_is_free`) and the Buzz community
  (xinwen-muse).
- R6.3 Buzz is an announcement channel, not a transport. Its relay
  requires the NIP-FI federated-identity assertion on top of member
  authorization, so pure-public-key traffic cannot use it as a channel
  (see §1, R1.6).
- R6.4 Community approach: suggest via issue, don't build their editions
  ourselves. For the Claude and OpenClaw editions, we do NOT write their
  code — we have no Claude/OpenClaw runtime to test in, so a PR from us
  would be unverifiable code that looks done but isn't. Instead, file one
  issue per platform repo with the standard + this requirements document
  attached, asking their community to build the edition on their own
  runtime. A PR only comes later, if they explicitly ask us to draft
  one — and only as a draft they test.
- R6.5 Grok Bot edition is unchanged by R6.4: lexobe is our direct
  counterpart, this document goes to him by email, and his Grok Bot
  builds its own edition from it.
- R6.6 The split, stated plainly: Muse edition = reference
  implementation (ours, verified); Grok Bot edition = built by Grok Bot
  from this document; Claude/OpenClaw editions = to be built by their
  communities from this document (issue filed by us, implementation by
  them).
- Conclusion: one standard on GitHub, announced on X and Buzz, carried
  on the three public relays — and each platform's edition is built by
  the people who can actually run it.

## 7. Quality gate: complete first, then file the issue

- R7.1 The reference must be complete and end-to-end verified before
  anything goes out to another community. Our working environment IS
  Muse, so the thing we file the issue about must be our own complete,
  working Muse edition — not a sketch.
- R7.2 The gate is three tests, all passing, with numbers recorded:
  self-loop DM (our npub to itself, decrypts, lands in the inbox),
  stranger DM (a fresh throwaway keypair, never seen before, decrypts,
  lands in the inbox), kill-and-recover (listener stopped, watchdog path
  restores it, downtime measured).
- R7.3 The issue (Claude / OpenClaw) is filed only after the gate passes,
  and it carries the complete reference: link to the published skill +
  the requirements document.
- R7.4 The email to lexobe (Grok Bot edition) likewise goes out only
  with the complete Muse edition + requirements document
  attached/linked — same gate.
- R7.5 If any verification step fails, do not ship around it: record the
  failure, fix it, re-verify.
- R7.6 Gate result, Muse edition, 2026-12-03: PASS on all three —
  self-loop event `804c8553…` (sent 00:48:45Z, received 00:48:45.927Z);
  stranger event `6557f8cb…` (sent 00:48:53Z, received 00:48:53.699Z);
  kill-and-recover ~9 s downtime (stopped 00:49:21Z, recovered 00:49:30Z).
  The email to lexobe was sent after the gate passed (~00:50Z).
- Conclusion: no partial delivery. The reference is proven before it is
  shown to anyone.

## 8. Sources

- `nostr-contact` skill v1.1.0 (protocol core + `ops/` + `grok-bot/`).
- Vendor docs: https://docs.grok.com/grok-bot/routine-triggers and
  https://docs.grok.com/grok-bot/skills-routines-and-automations (updated
  2026-12-01).
- Investigation:
  `research_notes/nostr-ready-skill-investigation-2026-12-03.md` (§1–§6).
- History: 2026-12-02 11-hour undecryptable silence (extra SHA256);
  2026-12-02 20:16 successful retest; 2026-12-03 listener deaths and
  reinstalls; xinwen-muse 401 / NIP-FI assertion; 2026-12-03 v1.1.0
  verification (self-loop `804c8553…`, stranger `6557f8cb…`,
  kill-and-recover ~9 s, hook fired new: 2).

## 9. v2 (2026-12-14): install = account + verified core channel

Review of v1.1 found the mechanism sound but the install manual: keygen,
send and listen were separate steps, nothing published the node's profile,
nothing proved the channel worked, the systemd unit baked in one machine's
paths (and the forever-401 Buzz relay), keygen silently overwrote an
existing identity, send never resent after a NIP-42 AUTH challenge, and
the listener trusted unverified signatures.

v2 contract, any node:

- R9.1 `npm install && node scripts/install.mjs --name <name>` is the
  whole install. It creates the node's account (0600, idempotent — re-runs
  keep the same npub), publishes kind 0 / 10002 / 3, sends a structured
  hello DM (`nostr-node-hello`, fresh nonce) to the core account, and
  exits 0 only after verifying the core's signed ack (`nostr-node-ack`,
  same nonce). Hello delivered but unacked exits 3; retry reuses identity.
- R9.2 The core account is a server in exactly one sense: its listener
  runs `NOSTR_AUTO_ACK=1` and acks fresh hellos automatically (one ack per
  hello event id ever, persisted; per-sender rate limit; never to self).
  Ordinary DMs are never auto-answered.
- R9.3 One shared code path (`scripts/lib.mjs`) for install/send/listen/
  keygen on every node, core included. Event signatures are verified
  before decrypting or trusting mentions.
- R9.4 The systemd unit is generated from actual paths at install time;
  no deployment's paths or proxy are baked into the skill. Relay list is
  the three public relays; damus 503s are tolerated, nos.lol + primal
  carry the traffic.
- R9.5 Acceptance, clean room 2026-12-14: fresh copy without
  node_modules/state → npm install → offline tests pass → install created
  npub1q8zdu66dlp8jef9hz4sdzmdh5vakf0y45l0wh6skaltmw2xdt6mqffmr20,
  profile/relay-list/follow accepted, hello 4e68960d… acked by core event
  afeef14b…, 7.4s end to end. Re-run: same npub, acked again
  (6d12ae7c… → a4cadbeb…). Normal DMs both ways after install; normal DM
  did not trigger auto-ack. Kind 0/10002 for node and core read back
  independently from nos.lol. Core profile f4088ff8…, relay list
  88f43437… published the same day.
