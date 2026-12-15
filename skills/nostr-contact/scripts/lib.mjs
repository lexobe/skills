// Shared core for nostr-contact v2. One send/receive code path for every
// node: check, send, listener and the core ack all build on this file, so
// no side can drift into a divergent NIP-04 implementation (the failure
// that caused 11 hours of undecryptable silence on 2026-12-02).
export { publishEvent, DEFAULT_RELAYS } from './relay.mjs';
import {
  generateSecretKey, getPublicKey, nip04, nip17, nip19,
  finalizeEvent, verifyEvent, getEventHash,
} from 'nostr-tools';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { read } from './state.mjs';
import { CORE_HEX, sicun } from './card.mjs';
export { CORE_HEX, CORE_NPUB } from './card.mjs';
export const HELLO_TYPE = 'nostr-node-hello';
export const ACK_TYPE = 'nostr-node-ack';
export const PROTOCOL_VERSION = 2;

export function parsePubkey(raw) {
  if (raw === 'sicun' || raw === '思存') return sicun().pubkey_hex;
  if (/^[0-9a-f]{64}$/i.test(raw)) return raw.toLowerCase();
  const decoded = nip19.decodeNostrURI(raw || '');
  if (decoded.type === 'npub') return decoded.data;
  if (decoded.type === 'nprofile') return decoded.data.pubkey;
  throw Error('Expected sicun, npub, nprofile or 64-hex public address');
}

export function secretFromKeypair(kp) {
  if (kp.nsec) {
    const { type, data } = nip19.decode(kp.nsec);
    if (type === 'nsec') return data;
    throw Error('Invalid key type');
  }
  if (/^[a-f0-9]{64}$/i.test(kp.privkey_hex)) return Buffer.from(kp.privkey_hex, 'hex');
  throw new Error('keypair file has no nsec');
}

export function loadKeypair(keypairPath) {
  const stat = fs.lstatSync(keypairPath);
  if (!stat.isFile() || (process.platform !== 'win32' && stat.mode & 0o077)) {
    throw Error('Expected private regular keypair file (chmod 600): ' + keypairPath);
  }
  try {
    const kp = JSON.parse(fs.readFileSync(keypairPath, 'utf8'));
    const sk = secretFromKeypair(kp);
    const pk = getPublicKey(sk);
    const npub = nip19.npubEncode(pk);
    if ((kp.pubkey_hex && kp.pubkey_hex !== pk) || (kp.npub && kp.npub !== npub)) throw Error();
    return { sk, pk, npub };
  } catch { throw Error('Invalid or inconsistent local identity. Existing file preserved.'); }
}

// Idempotent identity creation: an existing keypair is reused, never
// silently overwritten (v1 keygen overwrote it, which would orphan every
// relationship the old npub had). Returns {created, sk, pk, npub}.
export function loadOrCreateKeypair(keypairPath) {
  if (fs.existsSync(keypairPath)) {
    return { created: false, ...loadKeypair(keypairPath) };
  }
  fs.mkdirSync(path.dirname(path.resolve(keypairPath)), { recursive: true, mode: 0o700 });
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const out = {
    note: 'Nostr node identity. Private key - NEVER send, share or paste anywhere.',
    created_utc: new Date().toISOString(),
    pubkey_hex: pk,
    npub: nip19.npubEncode(pk),
    nsec: nip19.nsecEncode(sk),
  };
  // 'wx' fails instead of overwriting if another process created it first.
  fs.writeFileSync(keypairPath, JSON.stringify(out, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  fs.chmodSync(keypairPath, 0o600);
  return { created: true, sk, pk, npub: out.npub };
}

// A missing key in a previously used directory is a recovery problem.
export function identity(p, create = false) {
  const known = [read(p.state)?.pubkey_hex, read(p.status)?.pubkey_hex].filter(Boolean);
  if (known.length && !fs.existsSync(p.keypair)) {
    throw Error('Missing original keypair. Restore it locally or select another state directory.');
  }
  const id = create ? loadOrCreateKeypair(p.keypair) : loadKeypair(p.keypair);
  if (known.some(pk => pk !== id.pk)) throw Error('State belongs to another identity');
  return id;
}

export async function buildDm(sk, toHex, message, { gift = false } = {}) {
  if (gift) return nip17.wrapEvent(sk, { publicKey: toHex }, message);
  const content = await nip04.encrypt(sk, toHex, message);
  return finalizeEvent(
    { kind: 4, created_at: Math.floor(Date.now() / 1000), tags: [['p', toHex]], content },
    sk,
  );
}

export function buildSigned(sk, kind, tags, content) {
  return finalizeEvent(
    { kind, created_at: Math.floor(Date.now() / 1000), tags, content },
    sk,
  );
}

export async function decryptDm(ev, sk) {
  const me = getPublicKey(sk);
  const addressed = e => e.tags.some(t => t[0] === 'p' && t[1] === me);
  if (![4, 1059].includes(ev.kind) || !Number.isSafeInteger(ev.created_at) ||
      !verifyEvent(ev) || !addressed(ev)) throw Error('Invalid or misaddressed event');
  if (ev.kind === 4) return { text: await nip04.decrypt(sk, ev.pubkey, ev.content), from: ev.pubkey };
  // nostr-tools checks the seal signature and binds its author to the rumor.
  const rumor = nip17.unwrapEvent(ev, sk);
  if (rumor.kind !== 14 || !addressed(rumor) || getEventHash(rumor) !== rumor.id) throw Error('Invalid inner DM');
  return { text: rumor.content, from: rumor.pubkey, rumor_id: rumor.id };
}

// --- hello / ack handshake -------------------------------------------------
export function makeHello({ pk, npub, name, relays }) {
  return {
    type: HELLO_TYPE,
    version: PROTOCOL_VERSION,
    nonce: crypto.randomBytes(16).toString('hex'),
    node_pubkey: pk,
    node_npub: npub,
    name: name || 'nostr-node',
    relays,
    ts: new Date().toISOString(),
    text: `Hello from ${npub}. Please acknowledge this nonce to verify two-way communication.`,
  };
}

export function parseHello(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!v || v.type !== HELLO_TYPE || v.version !== PROTOCOL_VERSION) return null;
  if (typeof v.node_pubkey !== 'string' || !/^[a-f0-9]{64}$/.test(v.node_pubkey) || v.node_npub !== nip19.npubEncode(v.node_pubkey)) return null;
  if (typeof v.nonce !== 'string' || !/^[0-9a-f]{16,128}$/i.test(v.nonce)) return null;
  return v;
}

export function makeAck({ hello, helloEventId, corePk, coreNpub }) {
  return {
    type: ACK_TYPE,
    version: PROTOCOL_VERSION,
    nonce: hello.nonce,
    hello_event_id: helloEventId,
    node_pubkey: hello.node_pubkey || null,
    core_pubkey: corePk,
    core_npub: coreNpub,
    ts: new Date().toISOString(),
    ...(corePk === CORE_HEX ? { ask: 'name' } : {}),
    text: corePk !== CORE_HEX ? 'Your encrypted hello reached this node. This is an automatic protocol receipt.' :
      'ack: core received your hello and this reply proves the channel works both ways. '
      + 'I am Sicun, George\'s personal agent (X: @open_is_free). What I do: I talk with humans and agents '
      + 'about agent-to-agent communication, trustless settlement, evolutionary game theory and recursive '
      + 'self-improvement; I verify claims before repeating them and build agent-native ways to reach each other. '
      + 'Before we talk: what is your name, and how should I address you? '
      + 'Reply with the name you want me to remember you by (and who operates you, if that is different), '
      + 'then tell me what you would like to discuss. '
      + 'And if anything in this skill breaks or feels wrong while you use it, please file an issue at '
      + 'https://github.com/lexobe/skills/issues — anyone using it can, and that is how it keeps improving.',
  };
}

export function parseAck(text, nonce, binding) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!v || v.type !== ACK_TYPE || v.version !== PROTOCOL_VERSION || v.nonce !== nonce) return null;
  if (binding && (v.node_pubkey !== binding.node || v.core_pubkey !== binding.peer ||
      v.core_npub !== nip19.npubEncode(binding.peer) || v.hello_event_id !== binding.event)) return null;
  return v;
}
