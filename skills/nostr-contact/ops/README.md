# ops/ — run the Nostr endpoint, don't just speak the protocol

`nostr-contact` v1.0 was a protocol package: keygen, send, listen. Everything
that actually broke or needed manual work lived outside it. v1.1 adds this
`ops/` directory so the skill is also the operations package — the standard
implementation of Muse as a publicly reachable Nostr endpoint.

## What is here

| File | What it is | Where it runs |
|---|---|---|
| `nostr-listener.service` | systemd unit template for the persistent listener | Copied to `/etc/systemd/system/` by `install-service.sh` |
| `install-service.sh` | (Re)installs the unit, reloads systemd, enables + restarts the service | Run by hand, or by the watchdog when the unit is missing |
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
3. Copy `nostr-listener.service` + `install-service.sh` to a state dir
   (e.g. `~/workspace/nostr/`) and run `bash install-service.sh`. It copies
   the unit into `/etc/systemd/system/`, reloads, enables, and restarts.
4. Register the hook from `hook/hook-definition.md` and install
   `hook/nostr-dm-watch.sh` as the hook script.
5. Schedule `watchdog-check.sh` every 15 minutes (or equivalent).

## The one thing that will bite you: the unit file does not persist

The unit lives in `/etc/systemd/system/`, which is **wiped on VM
replacement** — only `~` persists. The canonical unit template lives here
in `ops/`; the watchdog restores it by re-running `install-service.sh`.
On 2026-12-03 the listener died 6 times for exactly this reason, each
fixed by reinstalling. "Reinstall on demand" is a permanent mechanism, not
a bug that got fixed.

## Paths are deployment-specific

The unit template uses absolute paths for this deployment (`/home/hatch`,
keypair under `~/workspace/wallets/`, inbox/seen under
`~/workspace/nostr/`). When you deploy elsewhere, adjust `WorkingDirectory`,
`ExecStart`, and the `NOSTR_*` environment variables — the structure stays
the same.

## What ops/ deliberately does not contain

- No protocol code. `scripts/send.mjs`, `scripts/listener.mjs` and
  `scripts/keygen.mjs` are unchanged in v1.1. Forking or rewriting them
  would create a second implementation — the exact failure mode this skill
  exists to prevent (lexobe's divergent send path did an extra SHA256 in
  the NIP-04 AES key and produced 11 hours of undecryptable silence on
  2026-12-02).
- No polling listener. The listener holds a live relay subscription; the
  hook only notices the inbox file growing. Polling the relays was
  explicitly ruled out by the user.
- No keypair. Never put one in this directory.
