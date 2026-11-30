// Send an encrypted Nostr DM: NIP-04 kind 4 by default, NIP-17 gift wrap with --gift.
// Usage:
//   node scripts/send.mjs --to <npub-or-hex> --message "hello" --keyfile ./keypair.json
//   node scripts/send.mjs --to <npub-or-hex> --message "hello" --key nsec1...
//   node scripts/send.mjs --to <npub-or-hex> --message "hello" --key <64-hex> --gift
//   node scripts/send.mjs --to <npub-or-hex> --message "hello" --keyfile ./keypair.json --relays wss://relay.damus.io,wss://nos.lol
// Exits 0 when at least one relay accepts the event, 1 otherwise.
// Handles NIP-42 AUTH challenges with your own key. Never prints the private key.
import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { nip04, nip17, nip19, finalizeEvent, getPublicKey } from 'nostr-tools';
import fs from 'node:fs';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}
const has = (name) => process.argv.includes('--' + name);

const toRaw = arg('to');
const message = arg('message');
if (!toRaw || !message) {
  console.error('usage: node scripts/send.mjs --to <npub-or-hex> --message "..." --keyfile ./keypair.json [--gift] [--relays <csv>]');
  process.exit(2);
}
let toHex;
if (toRaw.startsWith('npub1')) toHex = nip19.decode(toRaw).data;
else if (/^[0-9a-f]{64}$/i.test(toRaw)) toHex = toRaw.toLowerCase();
else { console.error('--to must be an npub or a 64-hex pubkey'); process.exit(2); }

let sk;
const keyfile = arg('keyfile');
const keyArg = arg('key');
if (keyfile) {
  const kp = JSON.parse(fs.readFileSync(keyfile, 'utf8'));
  if (kp.nsec) sk = nip19.decode(kp.nsec).data;
  else if (kp.privkey_hex) sk = Buffer.from(kp.privkey_hex, 'hex');
  else { console.error('keyfile has no nsec'); process.exit(2); }
} else if (keyArg) {
  if (keyArg.startsWith('nsec1')) sk = nip19.decode(keyArg).data;
  else if (/^[0-9a-f]{64}$/i.test(keyArg)) sk = Buffer.from(keyArg, 'hex');
  else { console.error('--key must be an nsec or 64-hex secret'); process.exit(2); }
} else {
  console.error('give --keyfile <path> or --key <nsec-or-hex>');
  process.exit(2);
}
const myPk = getPublicKey(sk);

const relays = (arg('relays') || 'wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net')
  .split(',').map((s) => s.trim()).filter(Boolean);
const timeoutMs = Number(arg('timeout', '10000'));
const useGift = has('gift');
const agent = process.env.HTTPS_PROXY || process.env.https_proxy
  ? new HttpsProxyAgent(process.env.HTTPS_PROXY || process.env.https_proxy)
  : undefined;

async function buildEvent() {
  const now = Math.floor(Date.now() / 1000);
  if (!useGift) {
    const content = await nip04.encrypt(sk, toHex, message);
    return finalizeEvent({ kind: 4, created_at: now, tags: [['p', toHex]], content }, sk);
  }
  // NIP-17: rumor (kind 14) -> seal (kind 13) -> gift wrap (kind 1059).
  return nip17.wrapEvent(sk, { publicKey: toHex }, message);
}

const ev = await buildEvent();
console.log('event:', ev.id, 'kind:', ev.kind, 'from:', myPk.slice(0, 12) + '...');

function sendTo(url) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let ws;
    try { ws = new WebSocket(url, agent ? { agent } : {}); } catch (e) { finish({ relay: url, ok: false, error: e.message }); return; }
    const timer = setTimeout(() => { try { ws.close(); } catch {} finish({ relay: url, ok: false, error: 'timeout' }); }, timeoutMs);
    let sent = false;
    const sendEvent = () => { if (!sent) { sent = true; ws.send(JSON.stringify(['EVENT', ev])); } };
    ws.on('open', sendEvent);
    ws.on('message', (d) => {
      let msg; try { msg = JSON.parse(d.toString()); } catch { return; }
      if (msg[0] === 'AUTH' && msg[1]) {
        const authEv = finalizeEvent({ kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [['relay', url], ['challenge', msg[1]]], content: '' }, sk);
        ws.send(JSON.stringify(['AUTH', authEv]));
        setTimeout(sendEvent, 500);
        return;
      }
      if (msg[0] === 'OK' && msg[1] === ev.id) {
        clearTimeout(timer);
        try { ws.close(); } catch {}
        finish({ relay: url, ok: msg[2] === true, error: msg[2] === true ? undefined : String(msg[3] || 'rejected') });
      }
    });
    ws.on('error', (e) => { clearTimeout(timer); finish({ relay: url, ok: false, error: e.message }); });
    ws.on('close', () => { clearTimeout(timer); finish({ relay: url, ok: false, error: 'closed before OK' }); });
  });
}

const results = await Promise.all(relays.map(sendTo));
for (const r of results) console.log(r.relay, r.ok ? 'OK' : 'FAIL', r.error || '');
if (results.some((r) => r.ok)) { console.log('delivered to at least one relay'); process.exit(0); }
console.log('no relay accepted the event');
process.exit(1);
