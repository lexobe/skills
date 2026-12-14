// Make this node's signed business card: identity + how to reach it +
// the communication mechanism to knock with. The card carries no private
// key and does not embed the code; code lives in the public repo, the
// card carries address, relays, protocol and the install entry point.
// Authenticity: the card JSON is signed as a Nostr event (kind 30078,
// d=nostr-contact-card) with the node's own key and published to the
// relays. Anyone can copy a card, but only the key holder can sign it —
// and only the key holder can ack a fresh install nonce.
//
// Usage:
//   node scripts/make-card.mjs --keyfile <keypair.json> --name Sicun \
//     --about "..." [--topics "a,b,c"] [--out-dir .] [--no-publish]
import fs from 'node:fs';
import path from 'node:path';
import { nip19, verifyEvent } from 'nostr-tools';
import {
  DEFAULT_RELAYS, arg, hasFlag, loadKeypair, buildSigned, publishEvent,
} from './lib.mjs';

const keyfile = arg('keyfile', './.nostr-node/keypair.json');
const outDir = path.resolve(arg('out-dir', '.'));
const id = loadKeypair(keyfile);
const relays = (arg('relays', DEFAULT_RELAYS.join(','))).split(',').map((s) => s.trim()).filter(Boolean);
const card = {
  type: 'nostr-agent-card',
  version: 1,
  name: arg('name', 'nostr-node'),
  about: arg('about', 'A Nostr node. DM me; my public key is my address.'),
  topics: (arg('topics', '')).split(',').map((s) => s.trim()).filter(Boolean),
  npub: id.npub,
  pubkey_hex: id.pk,
  nprofile: nip19.nprofileEncode({ pubkey: id.pk, relays }),
  relays,
  protocol: {
    dm: 'NIP-04 kind 4 (NIP-17 kind 1059 optional)',
    handshake: 'nostr-node-hello -> signed nostr-node-ack echoing a fresh nonce',
    first_contact: 'I will ask your name and how to address you, record it, then we talk.',
  },
  install: {
    repo: 'https://github.com/lexobe/skills/tree/main/skills/nostr-contact',
    commands: [
      'git clone https://github.com/lexobe/skills.git',
      'cd skills/skills/nostr-contact',
      'npm install',
      'node scripts/install.mjs --name <your-name>',
    ],
  },
  issued_at: new Date().toISOString(),
};
const ev = buildSigned(id.sk, 30078, [['d', 'nostr-contact-card']], JSON.stringify(card));
if (!verifyEvent(JSON.parse(JSON.stringify(ev)))) throw new Error('signed card failed self-verification');
const out = { card, signed_event: ev };
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'card.json'), JSON.stringify(out, null, 2) + '\n');
console.log('card written:', path.join(outDir, 'card.json'));
console.log('npub:', card.npub);
console.log('nprofile:', card.nprofile);
console.log('signed event:', ev.id, 'kind:', ev.kind, 'signature verified: true');
if (!hasFlag('no-publish')) {
  const results = await publishEvent(ev, relays, id.sk);
  for (const r of results) console.log(r.relay, r.ok ? 'OK' : 'FAIL', r.error || '');
  if (!results.some((r) => r.ok)) { console.error('no relay accepted the signed card'); process.exit(1); }
}
