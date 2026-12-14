# ops/ — run the Nostr endpoint, don't just speak the protocol

`nostr-contact` v1.0 was a protocol package: keygen, send, listen. Everything
that actually broke or needed manual work lived outside it. v1.1 adds this
`ops/` directory so the skill is also the operations package — the standard
implementation of Muse as a publicly reachable Nostr endpoint.

## What is here

| File | What it is | Where it runs |
|---|---|---|
| `nostr-listener.service` | Example of a generated unit (reference only) | Generated fresh by `install-service.sh` from actual paths; do not copy by hand |
| `install-service.sh` | Generates the unit from env/actual paths (state dir, keypair, auto-ack, relays; proxy carried only when set), installs it 0600, reloads, enables + restarts. `NOSTR_UNIT_OUT=<file>` = dry run | Run by hand, or by the watchdog when the unit is missing |
| `watchdog-check.sh` | Standalone form of the 15-minute watchdog: pgrep → reinstall unit if missing → restart service if inactive → check log for subscribed/EOSE. Exit 0 = alive or recovered, 1 = recovery failed | Called by the watchdog cron, or by hand |
| `hook/nostr-dm-watch.sh` | Watches the inbox file's line count; wakes the agent when it grows (15 s poll) | Deployed copy: `~/hooks/scripts/nostr-dm-watch.sh` |
| `hook/hook-definition.md` | The hook's id, interval, and worker instruction (verbatim) | Reference; register with the runtime's hook system |
| `inbox-triage.mjs` | List unread DMs / mark one answered. The inbox file is never modified; answered ids live in a separate state file | `node ops/inbox-triage.mjs list` / `mark <event-id>` |
| `buzz-relay.md` | Why the Buzz community relay (xinwen-muse) returns 401 even for authorized members (NIP-FI assertion required), and the standing decision to use the three public relays | Reference |
| `README.md` (this file) | This layout | — |

## Deployment (Muse's own setup)

1. `npm install` in the skill root (once).
2. Keypair at `~/workspace/wallets/nostr-muse-keypair.json` (0600, never
   shared). The unit reads it via `NOSTR_KEYPAIR_PATH`.
3. Core deployment wrapper `~/workspace/nostr/install-service.sh` sets the
   core env (state dir `~/workspace/nostr`, keypair in wallets,
   `NOSTR_AUTO_ACK=1`, three public relays, log path) and execs this
   skill's `ops/install-service.sh`, which generates the unit. The
   watchdog calls the wrapper, so recovery env lives in the wrapper, not
   in a caller's shell. Any other node: set `NOSTR_STATE_DIR` (default
   `<skill>/.nostr-node`) and run `bash ops/install-service.sh`.
4. Register the hook from `hook/hook-definition.md` and install
   `hook/nostr-dm-watch.sh` as the hook script.
5. Schedule `watchdog-check.sh` every 15 minutes (or equivalent).

## The one thing that will bite you: the unit file does not persist

The unit lives in `/etc/systemd/system/`, which is **wiped on VM
replacement** — only `~` persists. The unit is regenerated from the
wrapper's env; the watchdog restores it by re-running the wrapper.
On 2026-12-03 the listener died 6 times for exactly this reason, each
fixed by reinstalling. "Reinstall on demand" is a permanent mechanism, not
a bug that got fixed.

## Paths are generated, not baked in (v2)

v1.1's unit template hardcoded one deployment's paths and proxy, so no
other node could install it as-is. v2 generates the unit from the actual
skill dir, state dir and env. `nostr-listener.service` in this folder is
only an example of the output shape.

## What ops/ deliberately does not contain

- No protocol code. Since v2 all protocol code lives in
  `scripts/lib.mjs` (install/send/listener/keygen share it). Forking or
  rewriting the crypto would create a second implementation — the exact
  failure mode this skill exists to prevent (lexobe's divergent send path
  did an extra SHA256 in the NIP-04 AES key and produced 11 hours of
  undecryptable silence on 2026-12-02).
- No polling listener. The listener holds a live relay subscription; the
  hook only notices the inbox file growing. Polling the relays was
  explicitly ruled out by the user.
- No keypair. Never put one in this directory.
