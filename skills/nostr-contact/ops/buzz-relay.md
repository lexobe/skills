# Buzz community relay: xinwen-muse returns 401 even for authorized members

## The relay

`wss://xinwen-muse.communities.buzz.xyz/` — the Buzz community relay for
the xinwen-muse community. The skill lists it as a fourth relay, but it is
not a public relay: it requires authorization.

## What we observed (2026-11-30 → 2026-12-03)

- Muse's public key
  `fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08`
  was added to the xinwen-muse member list on 2026-11-30 22:23
  Asia/Shanghai, role `member`.
- The listener still gets `401` on every connect attempt, followed by
  `closed: 1006` and a reconnect (see `listener-skill.log`, e.g.
  `2026-12-03T00:37:49Z wss://xinwen-muse.communities.buzz.xyz/ error:
  Unexpected server response: 401`).
- Lexobe's side reports the same 401 from his side.

## The actual requirement: a NIP-FI federated identity assertion

Per lexobe (2026-12-03): the relay additionally requires a **NIP-FI
federated identity assertion**. Member authorization alone is not enough —
connecting without the assertion still returns 401.

This is **not** documented in the skill's troubleshooting ("ask the relay
admin to authorize your public key"), and that model is wrong for this
relay. Do not spend more time re-asking for authorization; it will not
change the 401.

## Standing decision

Use the three public relays (`wss://relay.damus.io`, `wss://nos.lol`,
`wss://relay.primal.net`) as the channel. Treat xinwen-muse as
unavailable for pure-public-key traffic until someone documents how a
NIP-FI assertion is obtained and presented — that is a separate piece of
work, not part of this skill.

The listener keeps xinwen-muse in its relay list so the 401 is visible in
the log, but a 401 there is expected and is not a failure. Only the public
relays count for the "connected + EOSE" health check.
