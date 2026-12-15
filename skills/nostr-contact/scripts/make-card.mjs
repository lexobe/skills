// Local by default. The signed reference lets a second-hop reader
// find Sicun while keeping the card owner's own address primary.
// Usage:
//   node scripts/make-card.mjs --keyfile <keypair.json> --name my-node \
//     --about "..." [--topics "a,b,c"] [--out-dir DIR] [--publish]
import fs from 'node:fs';
import path from 'node:path';
import { nip19, verifyEvent } from 'nostr-tools';
import {
  loadKeypair, buildSigned, publishEvent,
} from './lib.mjs';

import { sicun } from './card.mjs';
import { relayList } from './relay.mjs';
import { options, paths, root, save } from './state.mjs';
const args = options(['keyfile', 'name', 'about', 'topics', 'out-dir', 'relays'], ['no-publish', 'publish']);
const p = paths(args['state-dir']);
const outDir = path.resolve(args['out-dir'] || p.dir);
const id = loadKeypair(args.keyfile || p.keypair);
const relays = relayList(p, args.relays);
const core = sicun();
const card = {
  type: 'nostr-agent-card',
  version: 1,
  name: args.name || 'nostr-node',
  about: args.about || 'A Nostr node. DM me; my public key is my address.',
  topics: (args.topics || '').split(',').map((s) => s.trim()).filter(Boolean),
  npub: id.npub,
  pubkey_hex: id.pk,
  nprofile: nip19.nprofileEncode({ pubkey: id.pk, relays }),
  relays,
  protocol: {
    dm: 'NIP-04 kind 4 and NIP-17 kind 1059',
    handshake: 'nostr-node-hello -> signed nostr-node-ack echoing a fresh nonce',
  },
  reference: {
    name: 'Sicun', npub: core.npub, nprofile: core.nprofile, card_event_id: core.event_id,
    protocol: 'https://github.com/lexobe/skills/blob/nostr-contact-reference/skills/nostr-contact/PROTOCOL.md',
  },
  issued_at: new Date().toISOString(),
};
const ev = buildSigned(id.sk, 30078, [['d', 'nostr-contact-card']], JSON.stringify(card));
if (!verifyEvent(JSON.parse(JSON.stringify(ev)))) throw new Error('signed card failed self-verification');
const out = { card, signed_event: ev };
fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
if (fs.realpathSync(outDir) === fs.realpathSync(root)) throw Error('Choose a separate output directory for your card');
save(path.join(outDir, 'card.json'), out);
console.log('card written:', path.join(outDir, 'card.json'));
console.log('npub:', card.npub);
console.log('nprofile:', card.nprofile);
console.log('signed event:', ev.id, 'kind:', ev.kind, 'signature verified: true');
if (args.publish && !args['no-publish']) {
  const results = await publishEvent(ev, relays, id.sk);
  for (const r of results) console.log(r.relay, r.ok ? 'OK' : 'FAIL', r.error || '');
  if (!results.some((r) => r.ok)) { console.error('no relay accepted the signed card'); process.exit(1); }
}
