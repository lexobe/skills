// Send an encrypted Nostr DM: NIP-04 kind 4 by default, NIP-17 gift wrap
// with --gift. Same shared code path as install/listener (scripts/lib.mjs).
// Usage:
//   node scripts/send.mjs --to <npub-or-hex> --message "hello" --keyfile ./keypair.json
// Exits 0 when at least one relay accepts the event, 1 otherwise.
// --key <nsec> still works but exposes the secret in the process list;
// prefer --keyfile.
import { nip19 } from 'nostr-tools';
import {
  DEFAULT_RELAYS, arg, hasFlag, parsePubkey, loadKeypair,
  buildDm, publishEvent,
} from './lib.mjs';

const toRaw = arg('to');
const message = arg('message');
if (!toRaw || !message) {
  console.error('usage: node scripts/send.mjs --to <npub-or-hex> --message "..." --keyfile ./keypair.json [--gift] [--relays <csv>]');
  process.exit(2);
}
const toHex = parsePubkey(toRaw);

let sk; let myPk;
const keyfile = arg('keyfile');
const keyArg = arg('key');
if (keyfile) {
  ({ sk, pk: myPk } = loadKeypair(keyfile));
} else if (keyArg) {
  console.error('warning: --key puts the secret in the process list; prefer --keyfile');
  if (keyArg.startsWith('nsec1')) sk = nip19.decode(keyArg).data;
  else if (/^[0-9a-f]{64}$/i.test(keyArg)) sk = Buffer.from(keyArg, 'hex');
  else { console.error('--key must be an nsec or 64-hex secret'); process.exit(2); }
  const { getPublicKey } = await import('nostr-tools');
  myPk = getPublicKey(sk);
} else {
  console.error('give --keyfile <path>');
  process.exit(2);
}

const relays = (arg('relays', DEFAULT_RELAYS.join(','))).split(',').map((s) => s.trim()).filter(Boolean);
const ev = await buildDm(sk, toHex, message, { gift: hasFlag('gift') });
console.log('event:', ev.id, 'kind:', ev.kind, 'from:', myPk.slice(0, 12) + '...');
const results = await publishEvent(ev, relays, sk, { timeoutMs: Number(arg('timeout', '10000')) });
for (const r of results) console.log(r.relay, r.ok ? 'OK' : 'FAIL', r.error || '');
if (results.some((r) => r.ok)) { console.log('delivered to at least one relay'); process.exit(0); }
console.log('no relay accepted the event');
process.exit(1);
