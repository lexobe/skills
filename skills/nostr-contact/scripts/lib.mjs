// Shared core for nostr-contact v2. One send/receive code path for every
// node: install, send, listener and the core ack all build on this file, so
// no side can drift into a divergent NIP-04 implementation (the failure
// that caused 11 hours of undecryptable silence on 2026-12-02).
import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import {
  generateSecretKey, getPublicKey, nip04, nip17, nip19,
  finalizeEvent, verifyEvent,
} from 'nostr-tools';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const CORE_HEX = 'fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08';
export const CORE_NPUB = 'npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g';
export const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
];
export const HELLO_TYPE = 'nostr-node-hello';
export const ACK_TYPE = 'nostr-node-ack';
export const PROTOCOL_VERSION = 2;

export function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}
export const hasFlag = (name) => process.argv.includes('--' + name);

export function parsePubkey(raw) {
  if (!raw) throw new Error('missing pubkey');
  if (raw.startsWith('npub1')) return nip19.decode(raw).data;
  if (/^[0-9a-f]{64}$/i.test(raw)) return raw.toLowerCase();
  throw new Error('pubkey must be an npub or 64-hex');
}

export function proxyAgent() {
  const p = process.env.HTTPS_PROXY || process.env.https_proxy;
  return p ? new HttpsProxyAgent(p) : undefined;
}

export function secretFromKeypair(kp) {
  if (kp.nsec) return nip19.decode(kp.nsec).data;
  if (kp.privkey_hex) return Buffer.from(kp.privkey_hex, 'hex');
  throw new Error('keypair file has no nsec');
}

export function loadKeypair(keypairPath) {
  const kp = JSON.parse(fs.readFileSync(keypairPath, 'utf8'));
  const sk = secretFromKeypair(kp);
  const pk = getPublicKey(sk);
  if (kp.pubkey_hex && kp.pubkey_hex !== pk) {
    throw new Error(`keypair file pubkey does not match its secret: ${keypairPath}`);
  }
  return { sk, pk, npub: nip19.npubEncode(pk), file: kp };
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
  return { created: true, sk, pk, npub: out.npub, file: out };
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

// Publish one signed event to every relay; resolve per-relay results.
// Handles NIP-42: if the relay challenges (AUTH) or rejects with
// auth-required, authenticate once and resend. v1 send.mjs set its `sent`
// flag on the first attempt, so the post-AUTH resend never happened.
export function publishEvent(ev, relays, sk, { timeoutMs = 10000 } = {}) {
  const agent = proxyAgent();
  const one = (url) => new Promise((resolve) => {
    let done = false;
    let authed = false;
    let sends = 0;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    let ws;
    try { ws = new WebSocket(url, agent ? { agent } : {}); }
    catch (e) { resolve({ relay: url, ok: false, error: e.message }); return; }
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      finish({ relay: url, ok: false, error: 'timeout' });
    }, timeoutMs);
    const sendEvent = () => {
      if (ws.readyState !== WebSocket.OPEN || sends >= 3) return;
      sends += 1;
      ws.send(JSON.stringify(['EVENT', ev]));
    };
    const doAuth = (challenge) => {
      if (authed || !challenge) return false;
      authed = true;
      const authEv = finalizeEvent({
        kind: 22242,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['relay', url], ['challenge', challenge]],
        content: '',
      }, sk);
      ws.send(JSON.stringify(['AUTH', authEv]));
      setTimeout(sendEvent, 400);
      return true;
    };
    ws.on('open', sendEvent);
    ws.on('message', (d) => {
      let msg; try { msg = JSON.parse(d.toString()); } catch { return; }
      if (msg[0] === 'AUTH') { doAuth(msg[1]); return; }
      if (msg[0] === 'OK' && msg[1] === ev.id) {
        if (msg[2] === true) {
          try { ws.close(); } catch {}
          finish({ relay: url, ok: true });
          return;
        }
        const reason = String(msg[3] || 'rejected');
        const m = reason.match(/auth-required:?\s*(\S+)?/);
        if (m && doAuth(m[1])) return; // resend after AUTH, keep waiting
        try { ws.close(); } catch {}
        finish({ relay: url, ok: false, error: reason });
      }
    });
    ws.on('error', (e) => finish({ relay: url, ok: false, error: e.message }));
    ws.on('close', () => finish({ relay: url, ok: false, error: 'closed before OK' }));
  });
  return Promise.all(relays.map(one));
}

export async function decryptDm(ev, sk) {
  if (ev.kind === 4) return { text: await nip04.decrypt(sk, ev.pubkey, ev.content), from: ev.pubkey };
  if (ev.kind === 1059) {
    const rumor = nip17.unwrapEvent(ev, sk);
    return { text: rumor.content, from: rumor.pubkey };
  }
  throw new Error('unsupported kind ' + ev.kind);
}

// Wait for one DM addressed to me that satisfies `accept({ev, from, text})`.
// Verifies the event signature before trusting/decrypting it (v1 listener
// trusted whatever a relay handed it, including forgeable kind-1 mentions).
export function waitForDm({ sk, relays, timeoutMs = 60000, since, accept }) {
  const myPk = getPublicKey(sk);
  const agent = proxyAgent();
  const subId = 'wait-' + crypto.randomBytes(4).toString('hex');
  return new Promise((resolve, reject) => {
    const sockets = [];
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const ws of sockets) { try { ws.close(); } catch {} }
      fn(val);
    };
    const timer = setTimeout(
      () => finish(reject, new Error(`no matching DM within ${timeoutMs}ms`)),
      timeoutMs,
    );
    for (const url of relays) {
      let ws;
      try { ws = new WebSocket(url, agent ? { agent } : {}); } catch { continue; }
      sockets.push(ws);
      let authed = false;
      const subscribe = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const filter = { kinds: [4, 1059], '#p': [myPk], limit: 50 };
        if (since) filter.since = since;
        ws.send(JSON.stringify(['REQ', subId, filter]));
      };
      ws.on('open', subscribe);
      ws.on('message', async (d) => {
        let msg; try { msg = JSON.parse(d.toString()); } catch { return; }
        if (msg[0] === 'AUTH' && !authed) {
          authed = true;
          const authEv = finalizeEvent({
            kind: 22242,
            created_at: Math.floor(Date.now() / 1000),
            tags: [['relay', url], ['challenge', msg[1]]],
            content: '',
          }, sk);
          ws.send(JSON.stringify(['AUTH', authEv]));
          setTimeout(subscribe, 400);
          return;
        }
        if (msg[0] !== 'EVENT' || !msg[2]) return;
        const ev = msg[2];
        if (!verifyEvent(ev)) return;
        let dec;
        try { dec = await decryptDm(ev, sk); } catch { return; }
        const hit = { ev, relay: url, from: dec.from, text: dec.text };
        let ok = false;
        try { ok = accept(hit); } catch { ok = false; }
        if (ok) finish(resolve, hit);
      });
      ws.on('error', () => {});
    }
    if (!sockets.length) finish(reject, new Error('no relay could be opened'));
  });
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
    text: `hello, I am a new Nostr node (${npub}). Installing nostr-contact v2; please ack this nonce so I know the channel works both ways.`,
  };
}

export function parseHello(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!v || v.type !== HELLO_TYPE) return null;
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
    ask: 'name',
    text: 'ack: core received your hello and this reply proves the channel works both ways. '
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

export function parseAck(text, nonce) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!v || v.type !== ACK_TYPE || v.nonce !== nonce) return null;
  return v;
}
