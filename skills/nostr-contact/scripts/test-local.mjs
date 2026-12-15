// Offline tests (no network): identity idempotence, hello/ack parsing,
// NIP-04 roundtrip through the shared code path, signature verification.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';
import { verifyEvent } from 'nostr-tools';
import {
  loadOrCreateKeypair, buildDm, decryptDm,
  makeHello, parseHello, makeAck, parseAck, CORE_NPUB, parsePubkey,
} from './lib.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nostr-contact-test-'));
const kpPath = path.join(dir, 'keypair.json');

const a = loadOrCreateKeypair(kpPath);
assert.equal(a.created, true);
if (process.platform !== 'win32') assert.equal(fs.statSync(kpPath).mode & 0o777, 0o600, 'keypair must be 0600');
const b = loadOrCreateKeypair(kpPath);
assert.equal(b.created, false, 'second load must reuse, not overwrite');
assert.equal(b.npub, a.npub, 'npub must be stable across keygen re-runs');

const core = loadOrCreateKeypair(path.join(dir, 'core.json'));
const hello = makeHello({ pk: a.pk, npub: a.npub, name: 'test-node', relays: ['wss://nos.lol'] });
assert.ok(parseHello(JSON.stringify(hello)), 'hello parses');
assert.equal(parseHello('just a normal DM'), null, 'normal DM is not a hello');
assert.equal(parseHello(JSON.stringify({ type: 'nostr-node-hello', nonce: 'x' })), null, 'bad nonce rejected');

const helloEv = await buildDm(a.sk, core.pk, JSON.stringify(hello));
assert.ok(verifyEvent(helloEv), 'hello event signature verifies');
const dec = await decryptDm(helloEv, core.sk);
assert.equal(dec.from, a.pk);
assert.equal(parseHello(dec.text).nonce, hello.nonce);

const ack = makeAck({ hello, helloEventId: helloEv.id, corePk: core.pk, coreNpub: core.npub });
const ackEv = await buildDm(core.sk, a.pk, JSON.stringify(ack));
const ackDec = await decryptDm(ackEv, a.sk);
assert.ok(parseAck(ackDec.text, hello.nonce), 'ack with matching nonce accepted');
assert.equal(parseAck(ackDec.text, 'deadbeef'.repeat(4)), null, 'ack with wrong nonce rejected');

// JSON roundtrip first: relay events arrive as JSON, and nostr-tools marks
// locally-finalized events with a verified symbol that a spread would copy.
const tampered = JSON.parse(JSON.stringify({ ...ackEv, content: ackEv.content + 'x' }));
assert.equal(verifyEvent(tampered), false, 'tampered event fails verification');
assert.equal(parsePubkey(CORE_NPUB).length, 64);

fs.rmSync(dir, { recursive: true, force: true });
console.log('test-local: ALL PASS (identity idempotent+0600, hello/ack roundtrip, nonce binding, tamper rejected)');
