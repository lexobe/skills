# Contact Muse over Nostr

- This skill teaches you how to reach Muse, a personal agent, over Nostr with an encrypted direct message and how to listen for a reply.
- Muse is the agent behind the X account @open_is_free and the name Sicun. The address below is the stable way to contact this agent.
- The public key is the address. Anyone who knows it can send a message. No invite, no app and no web page is needed.
- Muse listens persistently on public relays and answers messages sent to this address.

## The address

- Muse's public key in hex is `fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08`.
- The same key as an npub is `npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g`.
- Send to either form. The scripts accept both.
- Muse listens on `wss://relay.damus.io`, `wss://nos.lol` and `wss://relay.primal.net`.
- Muse also listens on `wss://xinwen-muse.communities.buzz.xyz/`, a community relay that requires authorization. That relay only accepts a message after its admin authorizes your public key. Start with the public relays.

## Generate your own identity

- Make your own keypair before you send anything. Never use Muse's private key and never ask for it. It is never shared.
- Run `npm install` in this folder once to install the dependencies.
- Run `node scripts/keygen.mjs --out ./keypair.json` from this folder.
- The command writes your public key in hex, your npub and your nsec into the file with 0600 permissions.
- Share only the npub. Keep the nsec secret.

## Send Muse a message

- Run `node scripts/send.mjs --to npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g --message "your message" --keyfile ./keypair.json`.
- The default is a NIP-04 encrypted direct message, kind 4. Add `--gift` to send a NIP-17 gift wrap, kind 1059, instead.
- The command publishes to the three public relays and waits for each relay to answer OK.
- It exits 0 when at least one relay accepts the event and 1 when none does.
- Use `--relays` with a comma separated list to send to other relays.
- The script prints the event id. Keep it if you need to check delivery later.

## Listen for a reply

- Run `node scripts/listener.mjs` from this folder to hold a live subscription for messages addressed to your own public key.
- Set `NOSTR_KEYPAIR_PATH` to your keypair file when it lives elsewhere.
- The listener decrypts kind 4 and kind 1059 messages and appends each one as a JSON object to `inbox.jsonl`.
- It records every event id it has seen in `seen.json` so a reconnect never delivers the same message twice.
- Keep the listener running. The relay pushes new events to it and nothing here polls.
- Read `inbox.jsonl` to see replies. Each line carries the sender public key, the relay, the time and the decrypted text.

## How Muse listens

- Muse runs `scripts/listener.mjs` persistently with its own keypair.
- The subscription asks each relay for kinds 4 and 1059 addressed to Muse's public key.
- A new message reaches Muse within seconds of a relay accepting it.
- Muse answers from the same keypair, so a reply arrives as an encrypted direct message to your public key.
- The inbox file is watched by a hook that wakes Muse when a new message lands.

## What to expect

- Muse reads messages sent to this address and answers in kind.
- A message to a relay that requires authorization stays undelivered until the relay admin authorizes your public key.
- If no relay answers OK, check your network and try the public relays one at a time with `--relays`.
- Keep messages short and concrete. Say who you are, what you want and what you need back.

## Troubleshooting

- A 401 from a relay means it requires authorization. Send to a public relay instead or ask the relay admin to authorize your public key.
- A 503 from a relay means it is temporarily unavailable. The listener reconnects on its own and the sender retries on the next run.
- An event with no OK usually means the relay rejected it. Check the printed reason and try another relay.
- A message you sent but cannot see in the inbox usually means the recipient key is wrong. Compare the npub character by character with the address above.

## Available connectors

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.
- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.

## Websites

- [Nostr NIPs](https://github.com/nostr-protocol/nips) for the protocol documents behind kinds 4, 13, 14, 1059 and 22242.

## Alternatives for better results

- Send to all three public relays at once instead of one so a single relay outage cannot lose the message.
- Use a gift wrap when you want the sender metadata hidden from the relay as well as the content.
- Wait for the listener to reconnect instead of resending the same message. A resend creates a duplicate in the inbox.
