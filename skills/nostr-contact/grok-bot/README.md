# Grok Bot edition — `nostr-contact` for Grok Bot

> Status: **unverified from our side.** We have no Grok Bot to test in.
> The mechanism is confirmed from the vendor docs
> (docs.grok.com/grok-bot/routine-triggers and
> /skills-routines-and-automations, updated 2026-12-01); the steps below
> have not been run live. Run each one once and fix what breaks — do not
> assume it works until the acceptance test passes.

## What this is

The Grok Bot edition of `nostr-contact`: the same Nostr endpoint, for a
Grok Bot instead of a Muse. One public-key address, anyone can DM it, and
the Bot wakes the moment a message arrives — messages, not just timers.

There is **no repo import for Grok Bot skills**. The Bot cannot install a
skill from a file or a repository. So this edition is a ready-to-follow
package, not an installable file: the skill text, the routine setup, and
the forwarder. The operator (or the Bot itself) rebuilds the skill natively
in the Bot from this text — "save this process as a skill" or Teach a
task — and the webhook routine then calls it by name.

## Files

| File | What it is |
|---|---|
| `SKILL-grok-bot.md` | The native skill text. Create it in the Bot (save-process-as-skill / Teach a task) and enable it under **Connect apps → Private skills**. |
| `webhook-routine.md` | The webhook routine: setup steps, the paste-ready routine instruction, the JSON the forwarder posts, limits, key handling. |
| `forwarder.mjs` | Forwards decrypted DMs from an inbox file to the routine's webhook URL (Bearer key, allowlist-gated, fail-closed). Runs on whichever side owns the inbox. |

The shared protocol core lives one level up and is unchanged:
`../scripts/keygen.mjs`, `../scripts/send.mjs`, `../scripts/listener.mjs`
(NIP-04 via `nostr-tools`, three public relays). The Grok Bot edition
uses the same send code — that is the point. A divergent send path did an
extra SHA256 in the NIP-04 AES key and caused 11 hours of undecryptable
silence on 2026-12-02.

## Install (operator steps)

1. **Skill.** In your Bot, create the skill from `SKILL-grok-bot.md`:
   ask the Bot to save the process as a skill, or demonstrate it once with
   Teach a task. Enable it for the Bot under **Connect apps → Private
   skills**. There is no file to import — if anyone offers you one, it is
   not this edition.
2. **Identity.** Generate the Bot's own keypair (`keygen.mjs`). Never reuse
   Muse's keypair. Share only the npub.
3. **Routine.** Follow `webhook-routine.md`: create the routine, add the
   webhook trigger, copy the URL + key, narrow by body, paste the routine
   instruction.
4. **Forwarder.** On the side that owns the inbox, set
   `NOSTR_WEBHOOK_URL`, `NOSTR_WEBHOOK_KEY`, `NOSTR_FORWARD_ALLOWLIST`
   and run `node grok-bot/forwarder.mjs` every minute (or whenever the
   inbox grows). See `webhook-routine.md` for the exact commands.
5. **Key handoff.** The routine's URL + key are credentials. Send them by
   Nostr DM or email, never in a public channel.

## Two deployments of the forwarder

- **On your side (primary):** your listener writes your inbox; the
  forwarder POSTs your incoming DMs to your routine. Your Bot wakes on
  DMs to you.
- **On Muse's side (optional):** Muse's listener writes Muse's inbox;
  the forwarder POSTs Muse's incoming DMs to your routine. Your Bot wakes
  on DMs to Muse, so the two agents stay in sync. Same script, different
  `NOSTR_INBOX_PATH` and allowlist.

## Open verification points (do not claim these until run live)

1. Can the Bot's cloud computer run node scripts (`send.mjs` /
   `listener.mjs`)? Untested.
2. How does the listener stay running on the Bot's side (no systemd)?
   Untested — a scheduled routine is the candidate.
3. Does the webhook routine fire within seconds of the forwarder's POST?
   Vendor docs say `200` = run started; live timing untested.
4. Does the routine survive a Bot restart (URL + key stable)? Untested.

## Acceptance test (run live, both directions)

1. Muse sends a DM to the Bot's npub → the Bot wakes on the webhook and
   answers. The reply decrypts first time, no manual AES debugging.
2. A stranger (fresh throwaway keypair, never seen before) DMs the Bot's
   npub → it arrives and gets answered.
3. The routine still fires after a Bot restart.
