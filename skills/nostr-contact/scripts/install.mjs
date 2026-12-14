// One-command install for any node:
//   node scripts/install.mjs [--name my-node] [--state-dir ./.nostr-node]
// 1. Creates the node's own Nostr account (keypair.json, 0600) — or reuses
//    the existing one. Re-running install never changes the node's npub.
// 2. Publishes its profile (kind 0), relay list (kind 10002) and a follow
//    of the core account (kind 3), so the node is discoverable.
// 3. Sends a structured hello DM to the core account and waits for the
//    core's signed ack echoing the nonce. Exit 0 only when the ack is
//    verified: install is not "done" until communication works both ways.
// State (no secrets) lands in <state-dir>/state.json.
import fs from 'node:fs';
import path from 'node:path';
import {
  CORE_HEX, CORE_NPUB, DEFAULT_RELAYS, arg, hasFlag, parsePubkey,
  loadOrCreateKeypair, buildDm, buildSigned, publishEvent,
  makeHello, parseAck, waitForDm,
} from './lib.mjs';

const stateDir = path.resolve(arg('state-dir', process.env.NOSTR_STATE_DIR || './.nostr-node'));
const name = arg('name', process.env.NOSTR_NODE_NAME || 'nostr-node');
const about = arg('about', 'A Nostr node installed with nostr-contact v2. DM me; my public key is my address.');
const coreHex = parsePubkey(arg('core', CORE_NPUB));
const relays = (arg('relays', DEFAULT_RELAYS.join(','))).split(',').map((s) => s.trim()).filter(Boolean);
const timeoutMs = Number(arg('timeout', '60000'));
const asJson = hasFlag('json');
const log = (...a) => { if (!asJson) console.log(...a); };

fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
const keypairPath = path.join(stateDir, 'keypair.json');
const id = loadOrCreateKeypair(keypairPath);
log(id.created ? 'created new Nostr account' : 'reusing existing Nostr account');
log('  npub:', id.npub);
log('  keypair:', keypairPath, '(0600, never share the nsec)');
log('  core:', coreHex === CORE_HEX ? CORE_NPUB : coreHex);
log('  relays:', relays.join(', '));

async function publishOrFail(label, ev) {
  const results = await publishEvent(ev, relays, id.sk);
  const ok = results.filter((r) => r.ok);
  log(`${label}: event ${ev.id.slice(0, 12)}… accepted by ${ok.length}/${results.length} relays` +
    (ok.length ? '' : ' — ' + results.map((r) => `${r.relay} ${r.error}`).join('; ')));
  return { ev, results, okCount: ok.length };
}

const profile = await publishOrFail('profile (kind 0)',
  buildSigned(id.sk, 0, [], JSON.stringify({ name, about })));
const relayList = await publishOrFail('relay list (kind 10002)',
  buildSigned(id.sk, 10002, relays.map((r) => ['r', r]), ''));
const follow = await publishOrFail('follow core (kind 3)',
  buildSigned(id.sk, 3, [['p', coreHex]], ''));

const state = {
  version: 2,
  name,
  npub: id.npub,
  pubkey_hex: id.pk,
  core_npub: coreHex === CORE_HEX ? CORE_NPUB : null,
  core_pubkey_hex: coreHex,
  relays,
  profile_event_id: profile.ev.id,
  relay_list_event_id: relayList.ev.id,
  follow_event_id: follow.ev.id,
  installed_at: new Date().toISOString(),
  verified_at: null,
  hello_event_id: null,
  ack_event_id: null,
};
const writeState = () => fs.writeFileSync(
  path.join(stateDir, 'state.json'), JSON.stringify(state, null, 2) + '\n', { mode: 0o644 });

if (profile.okCount === 0) {
  writeState();
  console.error('install failed: no relay accepted the profile event; identity is saved, re-run install to retry');
  process.exit(1);
}

if (id.pk === coreHex) {
  // The core installing itself: identity + profile are the whole job;
  // there is nobody to hello. It acks other nodes via listener auto-ack.
  state.verified_at = new Date().toISOString();
  writeState();
  log('this is the core account itself; skipping hello, auto-ack is the listener\u2019s job');
  if (asJson) console.log(JSON.stringify(state, null, 2));
  process.exit(0);
}

const hello = makeHello({ pk: id.pk, npub: id.npub, name, relays });
const since = Math.floor(Date.now() / 1000) - 120;
// Subscribe before sending so a fast ack cannot slip past us.
const ackWait = waitForDm({
  sk: id.sk, relays, timeoutMs, since,
  accept: ({ from, text }) => from === coreHex && !!parseAck(text, hello.nonce),
});
ackWait.catch(() => {}); // handled below; avoid unhandled rejection noise

const helloDm = await buildDm(id.sk, coreHex, JSON.stringify(hello));
const sent = await publishOrFail('hello DM to core (kind 4)', helloDm);
state.hello_event_id = helloDm.id;
writeState();
if (sent.okCount === 0) {
  console.error('install failed: no relay accepted the hello DM; identity is saved, re-run install to retry');
  process.exit(1);
}

log(`waiting up to ${Math.round(timeoutMs / 1000)}s for the core ack (nonce ${hello.nonce.slice(0, 8)}…)`);
try {
  const ack = await ackWait;
  const ackBody = parseAck(ack.text, hello.nonce);
  state.ack_event_id = ack.ev.id;
  state.verified_at = new Date().toISOString();
  writeState();
  log(`ack verified: event ${ack.ev.id.slice(0, 12)}… from core via ${ack.relay}`);
  log('install complete: account created, profile published, core channel verified both ways');
  log('next: run the listener to stay reachable:');
  log(`  NOSTR_KEYPAIR_PATH=${keypairPath} NOSTR_INBOX_PATH=${path.join(stateDir, 'inbox.jsonl')} NOSTR_SEEN_PATH=${path.join(stateDir, 'seen.json')} node scripts/listener.mjs`);
  if (asJson) console.log(JSON.stringify({ ...state, ack: ackBody }, null, 2));
  process.exit(0);
} catch (e) {
  writeState();
  console.error(`install incomplete: hello was delivered (event ${helloDm.id}) but no core ack arrived: ${e.message}`);
  console.error('identity and profile are saved; re-running install reuses the same npub and retries the handshake');
  process.exit(3);
}
