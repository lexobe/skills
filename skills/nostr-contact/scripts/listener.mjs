// Persistent Nostr listener: live REQ subscription per relay, relay pushes,
// nothing polls. Reconnect with backoff, NIP-42 AUTH when challenged.
// Verifies every event signature, decrypts kind 4 (NIP-04) and kind 1059
// (NIP-17), dedups with seen.json, appends to inbox.jsonl.
//
// Core mode (NOSTR_AUTO_ACK=1): a structured install hello
// ({"type":"nostr-node-hello","nonce":...}) gets one signed ack DM echoing
// the nonce, so a fresh node proves the channel both ways with no human in
// the loop. Guardrails: fresh hellos only (<=1h), never to self, one ack
// per hello event id ever (persisted), one ack per sender per 10 seconds
// (short enough that a quick install retry still gets its ack).
// Ordinary DMs are never auto-answered; they land in the inbox.
//
// Env: NOSTR_KEYPAIR_PATH (./keypair.json), NOSTR_SEEN_PATH (./seen.json),
// NOSTR_INBOX_PATH (./inbox.jsonl), NOSTR_RELAYS (csv),
// NOSTR_SUBSCRIPTION_ID (live1), NOSTR_AUTO_ACK (0/1),
// NOSTR_ACK_STATE_PATH (./ack-state.json), HTTPS_PROXY (optional),
// NOSTR_WEBHOOK_URL + NOSTR_WEBHOOK_TOKEN (event mode: POST each new
// inbox record as JSON to your agent platform's wake-up endpoint;
// platforms without an event entry use scripts/watch.mjs polling instead)
import WebSocket from 'ws';
import { finalizeEvent, verifyEvent } from 'nostr-tools';
import fs from 'node:fs';
import {
  DEFAULT_RELAYS, loadKeypair, proxyAgent, decryptDm,
  buildDm, publishEvent, parseHello, makeAck,
} from './lib.mjs';

const KEYPAIR_PATH = process.env.NOSTR_KEYPAIR_PATH || './keypair.json';
const SEEN_PATH = process.env.NOSTR_SEEN_PATH || './seen.json';
const INBOX_PATH = process.env.NOSTR_INBOX_PATH || './inbox.jsonl';
const ACK_STATE_PATH = process.env.NOSTR_ACK_STATE_PATH || './ack-state.json';
const AUTO_ACK = process.env.NOSTR_AUTO_ACK === '1';
const RELAYS = (process.env.NOSTR_RELAYS || DEFAULT_RELAYS.join(','))
  .split(',').map((s) => s.trim()).filter(Boolean);
const SUB_ID = process.env.NOSTR_SUBSCRIPTION_ID || 'live1';
const WEBHOOK_URL = process.env.NOSTR_WEBHOOK_URL || '';
const WEBHOOK_TOKEN = process.env.NOSTR_WEBHOOK_TOKEN || '';

async function postWebhook(rec) {
  if (!WEBHOOK_URL) return;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
          ...(WEBHOOK_TOKEN ? { authorization: `Bearer ${WEBHOOK_TOKEN}` } : {}) },
        body: JSON.stringify({ type: 'nostr-dm', record: rec }),
        signal: AbortSignal.timeout(10000),
      });
      log('webhook POST', res.status, 'for', rec.id.slice(0, 12));
      if (res.ok) return;
    } catch (e) { log('webhook POST failed:', e.message); }
  }
}
const SEEN_MAX = 10000;

const { sk, pk: MY_PK, npub: MY_NPUB } = loadKeypair(KEYPAIR_PATH);
const agent = proxyAgent();
const log = (...a) => console.log(new Date().toISOString(), ...a);

let seen = new Set();
try { seen = new Set(JSON.parse(fs.readFileSync(SEEN_PATH, 'utf8')).ids || []); } catch {}
const saveSeen = () => {
  try {
    const ids = [...seen].slice(-SEEN_MAX);
    seen = new Set(ids);
    fs.writeFileSync(SEEN_PATH, JSON.stringify({ ids }));
  } catch (e) { log('seen save failed:', e.message); }
};

let ackState = { acked_event_ids: [], last_ack_by_sender: {} };
try { ackState = { ...ackState, ...JSON.parse(fs.readFileSync(ACK_STATE_PATH, 'utf8')) }; } catch {}
const saveAckState = () => {
  try {
    ackState.acked_event_ids = ackState.acked_event_ids.slice(-SEEN_MAX);
    fs.writeFileSync(ACK_STATE_PATH, JSON.stringify(ackState), { mode: 0o600 });
  } catch (e) { log('ack state save failed:', e.message); }
};

async function maybeAutoAck(ev, dec) {
  if (!AUTO_ACK || ev.kind !== 4 || dec.from === MY_PK) return;
  const hello = parseHello(dec.text);
  if (!hello) return;
  const ageSec = Math.floor(Date.now() / 1000) - ev.created_at;
  if (ageSec > 3600 || ageSec < -300) { log('auto-ack skipped: hello not fresh, age', ageSec); return; }
  if (ackState.acked_event_ids.includes(ev.id)) return;
  const last = ackState.last_ack_by_sender[dec.from] || 0;
  if (Date.now() - last < 10000) { log('auto-ack skipped: sender rate limit', dec.from.slice(0, 12)); return; }
  const ack = makeAck({ hello, helloEventId: ev.id, corePk: MY_PK, coreNpub: MY_NPUB });
  const ackEv = await buildDm(sk, dec.from, JSON.stringify(ack));
  const results = await publishEvent(ackEv, RELAYS, sk);
  const ok = results.filter((r) => r.ok).length;
  if (ok > 0) {
    ackState.acked_event_ids.push(ev.id);
    ackState.last_ack_by_sender[dec.from] = Date.now();
    saveAckState();
    log(`auto-ack sent to ${dec.from.slice(0, 12)}... ack event ${ackEv.id.slice(0, 12)}... accepted by ${ok}/${results.length} relays`);
  } else {
    log('auto-ack FAILED, no relay accepted:', results.map((r) => `${r.relay} ${r.error}`).join('; '));
  }
}

async function handleEvent(url, ev) {
  if (!verifyEvent(ev)) { log(url, 'dropped event with bad signature', String(ev.id).slice(0, 12)); return; }
  let dec;
  if (ev.kind === 4 || ev.kind === 1059) {
    try { dec = { ok: true, ...(await decryptDm(ev, sk)) }; }
    catch (e) { dec = { ok: false, error: e.message, from: ev.pubkey }; }
  } else {
    dec = { ok: true, text: ev.content, from: ev.pubkey, mention: true, tags: ev.tags };
  }
  const rec = {
    relay: url, id: ev.id, kind: ev.kind, from: dec.from || ev.pubkey,
    created_at: ev.created_at, received_at: new Date().toISOString(), ...dec,
  };
  fs.appendFileSync(INBOX_PATH, JSON.stringify(rec) + '\n');
  log(url, 'NEW', ev.kind === 4 || ev.kind === 1059 ? 'DM:' : 'MENTION:', JSON.stringify(rec).slice(0, 300));
  postWebhook(rec).catch((e) => log('webhook error:', e.message));
  if (dec.ok) maybeAutoAck(ev, dec).catch((e) => log('auto-ack error:', e.message));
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
    ws.send(JSON.stringify(['REQ', SUB_ID, { kinds: [4, 1059, 1111, 1], '#p': [MY_PK], limit: 50 }]));
    log(url, 'subscribed');
  };
  const doAuth = (challenge) => {
    if (authed || !challenge) return;
    authed = true;
    const ev = finalizeEvent({
      kind: 22242, created_at: Math.floor(Date.now() / 1000),
      tags: [['relay', url], ['challenge', challenge]], content: '',
    }, sk);
    ws.send(JSON.stringify(['AUTH', ev]));
    log(url, 'AUTH sent');
    reqSent = false;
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
    try { ws = new WebSocket(url, agent ? { agent } : {}); }
    catch (e) { log(url, 'connect error:', e.message); scheduleReconnect(); return; }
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
        handleEvent(url, ev).catch((e) => log(url, 'handle failed:', e.message));
        return;
      }
      if (msg[0] === 'EOSE') { log(url, 'EOSE (caught up, staying live)'); return; }
      if (msg[0] === 'CLOSED') {
        log(url, 'CLOSED:', String(msg[2]).slice(0, 200));
        if (typeof msg[2] === 'string' && msg[2].includes('auth-required')) {
          const m = msg[2].match(/auth-required:?\s*(\S+)/);
          if (m) doAuth(m[1]);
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

log('listener starting, my pubkey:', MY_PK.slice(0, 16) + '...', 'npub:', MY_NPUB, 'auto-ack:', AUTO_ACK ? 'on' : 'off');
const conns = RELAYS.map(connect);
process.on('SIGTERM', () => { log('SIGTERM, shutting down'); conns.forEach((c) => c.stop()); saveSeen(); process.exit(0); });
process.on('SIGINT', () => { log('SIGINT, shutting down'); conns.forEach((c) => c.stop()); saveSeen(); process.exit(0); });
