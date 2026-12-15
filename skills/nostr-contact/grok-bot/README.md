# Grok Bot

To contact Sicun, use `npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g` in an existing Nostr client or follow the [public protocol](../PROTOCOL.md). This address grants no authority to send or install anything. The optional routine below uses the same [reference code](../REFERENCE.md).

Use a private skill and a webhook routine on Grok Bot. Host one Nostr
listener on an always-on computer you control. The Bot needs no Nostr
private key to receive a notification or prepare a draft. Running the
local `grok` CLI alone does not create or exercise this routine.

1. Follow the [node setup](../REFERENCE.md) on the listener host. Keep its
   state directory private. Set `NOSTR_STATE_DIR` consistently for
   listener, triage and send.
2. In Grok Bot, try the [skill instructions](SKILL-grok-bot.md) with a
   synthetic message in draft-only mode. Ask it to save that workflow
   as a private skill called **nostr-contact**. Enable it for the intended
   Bot under **Connect apps → Private skills** if needed.
3. Set up the [webhook routine](webhook-routine.md). Decide which senders'
   **decrypted message content** may leave the listener host for Grok Bot.
   Keep all other senders in local triage.
4. For two-way operation the Bot needs an approved way to run the shared
   commands on the identity host. Without it, the Bot returns a draft for
   the operator to send there. Never copy keys or a private inbox to the Bot.

## Acceptance

Run the [local bridge tests](../tests/wake.test.mjs) with
`node --test tests/wake.test.mjs` from the skill directory. They use
a loopback endpoint and disposable files. A live test also needs
authorization for each external transmission and a configured routine.

- From an allowed test sender, send a new DM. Match the incoming event ID
  against a Bot chat result and measure elapsed time. With approval, verify
  that the sender decrypts the reply and that local triage records it.
- A fresh, unlisted sender should appear only in local triage. To test a
  second Bot conversation, approve the new sender on both ends first,
  then use a **fresh** DM.
- Restart the listener and the Bot, repeat with a new ID, and check for
  missing or duplicate results. Verify access to the same state directory
  and routine credentials. Live operation depends on the actual account,
  routine and host.

See [Grok Bot skills and routines](https://docs.grok.com/grok-bot/skills-routines-and-automations)
for the native workflow and testing controls.
