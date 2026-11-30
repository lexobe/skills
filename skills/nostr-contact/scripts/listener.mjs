// Persistent Nostr listener: hold a live REQ subscription on each relay.
// The relay PUSHES new events; nothing here polls. Reconnect with backoff.
// NIP-42 AUTH when challenged. Decrypt kind 4 (NIP-04) and kind 1059 (NIP-17
// gift wrap), dedup with seen.json, append new DMs to inbox.jsonl.
//
// Usage:
//   node scripts/listener.mjs
//
// Configuration (environment variables):
//   NOSTR_KEYPAIR_PATH  path to a keypair JSON file with nsec and pubkey_hex
//                       (default: ./keypair.json; make one with keygen.mjs)
//   NOSTR_SEEN_PATH     dedup store (default: ./seen.json)
//   NOSTR_INBOX_PATH    decrypted DMs land here, one JSON object per line
//                       (default: ./inbox.jsonl)
//   NOSTR_RELAYS        comma-separated relay URLs
//                       (default: wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net)
//   NOSTR_SUBSCRIPTION_ID  REQ subscription id (default: live1)
//   HTTPS_PROXY         proxy for WebSocket connections (optional)
import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { nip04, nip17, nip19, finalizeEvent, getPublicKey } from 'nostr-tools';
import fs from 'node:fs';

const KEYPAIR_PATH = process.env.NOSTR_KEYPAIR_PATH || './keypair.json';
const SEEN_PATH = process.env.NOSTR_SEEN_PATH || './seen.json';
const INBOX_PATH = process.env.NOSTR_INBOX_PATH || './inbox.jsonl';
const RELAYS = (process.env.NOSTR_RELAYS || 'wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net')
  .split(',').map((s) => s.trim()).filter(Boolean);
const SUB_ID = process.env.NOSTR_SUBSCRIPTION_ID || 'live1';

const kp = JSON.parse(fs.readFileSync(KEYPAIR_PATH, 'utf8'));
let sk;
if (kp.nsec) sk = nip19.decode(kp.nsec).data;
else if (kp.privkey_hex) sk = Buffer.from(kp.privkey_hex, 'hex');
else throw new Error('keypair file has no nsec (run scripts/keygen.mjs first)');
const MY_PK = kp.pubkey_hex || getPublicKey(sk);
const agent = process.env.HTTPS_PROXY || process.env.https_proxy
  ? new HttpsProxyAgent(process.env.HTTPS_PROXY || process.env.https_proxy)
  : undefined;

let seen = new Set();
try { seen = new Set(JSON.parse(fs.readFileSync(SEEN_PATH, 'utf8')).ids || []); } catch {}
const saveSeen = () => {
  try { fs.writeFileSync(SEEN_PATH, JSON.stringify({ ids: [...seen] })); } catch (e) { log('seen save failed: ' + e.message); }
};
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function tryDecrypt(ev) {
  try {
    if (ev.kind === 4) return { ok: true, text: await nip04.decrypt(sk, ev.pubkey, ev.content) };
    if (ev.kind === 1059) {
      const rumor = nip17.unwrapEvent(ev, sk);
      return { ok: true, text: rumor.content, from: rumor.pubkey };
    }
  } catch (e) { return { ok: false, error: e.message }; }
  return { ok: false, error: 'unsupported kind' };
}

function connect(url) {
  let ws = null;
  let backoff = 1000;
  let authed = false;
  let reqSent = false;
  let closed = false;

  const subscribe = () => {
    if (reqSent || !ws || ws.readyState !== WebSocket.OPEN) return;
    reqSent = true;
    ws.send(JSON.stringify(['REQ', SUB_ID, { kinds: [4, 1059], '#p': [MY_PK], limit: 50 }]));
    log(url, 'subscribed');
  };
  const doAuth = (challenge) => {
    if (authed) return;
    authed = true;
    const ev = finalizeEvent({
      kind: 22242,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['relay', url], ['challenge', challenge]],
      content: '',
    }, sk);
    ws.send(JSON.stringify(['AUTH', ev]));
    log(url, 'AUTH sent');
    setTimeout(subscribe, 500);
  };
  const scheduleReconnect = () => {
    if (closed) return;
    const wait = Math.min(backoff, 60000);
    log(url, 'reconnect in', wait + 'ms');
    setTimeout(() => { backoff = Math.min(backoff * 2, 60000); open(); }, wait);
  };
  const open = () => {
    authed = false;
    reqSent = false;
    try { ws = new WebSocket(url, agent ? { agent } : {}); } catch (e) { log(url, 'connect error:', e.message); scheduleReconnect(); return; }
    ws.on('open', () => { backoff = 1000; log(url, 'connected'); subscribe(); });
    ws.on('message', (d) => {
      let msg;
      try { msg = JSON.parse(d.toString()); } catch { return; }
      if (msg[0] === 'AUTH') { doAuth(msg[1]); return; }
      if (msg[0] === 'EVENT' && msg[2]) {
        const ev = msg[2];
        if (seen.has(ev.id)) return;
        seen.add(ev.id);
        saveSeen();
        tryDecrypt(ev).then((dec) => {
          const rec = { relay: url, id: ev.id, kind: ev.kind, from: ev.pubkey, created_at: ev.created_at, received_at: new Date().toISOString(), ...dec };
          fs.appendFileSync(INBOX_PATH, JSON.stringify(rec) + '\n');
          log(url, 'NEW DM:', JSON.stringify(rec).slice(0, 300));
        }).catch((e) => log(url, 'decrypt failed:', e.message));
        return;
      }
      if (msg[0] === 'EOSE') { log(url, 'EOSE (caught up, staying live)'); return; }
      if (msg[0] === 'CLOSED') {
        log(url, 'CLOSED:', String(msg[2]).slice(0, 200));
        if (typeof msg[2] === 'string' && msg[2].includes('auth-required')) {
          const m = msg[2].match(/auth-required:\s*(\S+)/);
          if (m) { doAuth(m[1]); return; }
        }
        return;
      }
      if (msg[0] === 'NOTICE') log(url, 'notice:', String(msg[1]).slice(0, 200));
    });
    ws.on('error', (e) => log(url, 'error:', e.message));
    ws.on('close', (code, reason) => {
      log(url, 'closed:', code, String(reason).slice(0, 100));
      scheduleReconnect();
    });
  };
  open();
  return { stop: () => { closed = true; try { ws.close(); } catch {} } };
}

log('listener starting, my pubkey:', MY_PK.slice(0, 16) + '...');
const conns = RELAYS.map(connect);
process.on('SIGTERM', () => { log('SIGTERM, shutting down'); conns.forEach((c) => c.stop()); saveSeen(); process.exit(0); });
process.on('SIGINT', () => { log('SIGINT, shutting down'); conns.forEach((c) => c.stop()); saveSeen(); process.exit(0); });
