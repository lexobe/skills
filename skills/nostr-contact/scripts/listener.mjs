import fs from 'node:fs';
import { buildDm, decryptDm, identity, makeAck, parseAck, parseHello, publishEvent } from './lib.mjs';
import { relayList, subscribe } from './relay.mjs';
import { ensureParent, lock, options, paths, read, records, save } from './state.mjs';
import { startWebhook } from './wake.mjs';

const args = options(['relays', 'keyfile'], ['auto-ack']);
const p = paths(args['state-dir']);
const { sk, pk, npub } = identity({ ...p, keypair: args.keyfile || p.keypair });
const relays = relayList(p, args.relays);
const auto = args['auto-ack'] || process.env.NOSTR_AUTO_ACK === '1';
const log = (...parts) => console.log(new Date().toISOString(), ...parts);
lock(p.inbox + '.listener.lock');
ensureParent(p.inbox);
if (fs.existsSync(p.inbox)) {
  if (!fs.lstatSync(p.inbox).isFile()) throw Error('Expected regular inbox file');
  fs.chmodSync(p.inbox, 0o600);
  const fd = fs.openSync(p.inbox, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(1);
    if (size) fs.readSync(fd, tail, 0, 1, size - 1);
    if (size && tail[0] !== 10) throw Error('Incomplete last inbox record. Repair the tail before restarting.');
  } finally { fs.closeSync(fd); }
}
const old = read(p.status);
const status = { pid: process.pid, pubkey_hex: pk, relays: {}, auto_ack: auto };
function update() { save(p.status, { ...status, updated_at: new Date().toISOString() }); }
const notify = process.env.NOSTR_WEBHOOK_URL ? startWebhook(p.inbox) : () => {};
const seen = new Set(read(p.seen, { ids: [] }).ids);
for (const r of records(p.inbox)) {
  seen.add(r.id);
  if (r.rumor_id) seen.add(r.rumor_id);
}
const acks = read(p.ack, { acked_event_ids: [], last_ack_by_sender: {} });
const pending = new Set();
async function receipt(ev, dec) {
  if (!auto || ev.kind !== 4 || dec.from === pk || pending.has(dec.from)) return;
  const hello = parseHello(dec.text);
  if (!hello || hello.node_pubkey !== dec.from) return;
  const age = Math.floor(Date.now() / 1000) - ev.created_at;
  if (age > 3600 || age < -300 || acks.acked_event_ids.includes(ev.id) ||
      Date.now() - (acks.last_ack_by_sender[dec.from] || 0) < 10000) return;
  pending.add(dec.from);
  try {
    const ack = makeAck({ hello, helloEventId: ev.id, corePk: pk, coreNpub: npub });
    const dm = await buildDm(sk, dec.from, JSON.stringify(ack));
    const results = await publishEvent(dm, relays, sk);
    if (results.some(r => r.ok)) {
      acks.acked_event_ids.push(ev.id);
      acks.last_ack_by_sender[dec.from] = Date.now();
      save(p.ack, acks);
      log('protocol ack accepted', dm.id);
    } else log('protocol ack rejected', ev.id);
  } finally { pending.delete(dec.from); }
}

async function receive(relay, ev, backfill) {
  if (seen.has(ev.id)) return;
  let dec;
  try { dec = await decryptDm(ev, sk); } catch { return; }
  // Several relays may finish decrypting the same DM in this turn.
  if (seen.has(ev.id) || seen.has(dec.rumor_id)) return;
  let protocol;
  if (ev.kind === 4) {
    const hello = parseHello(dec.text);
    if (hello && hello.node_pubkey === dec.from) protocol = 'hello';
    // This is only an envelope label. handshake.mjs verifies the challenge.
    let body;
    try { body = JSON.parse(dec.text); } catch {}
    if (body?.node_pubkey === pk && body.core_pubkey === dec.from &&
        /^[0-9a-f]{32}$/.test(body.nonce) && parseAck(dec.text, body.nonce)) protocol = 'ack';
  }
  const rec = {
    relay, protocol, id: ev.id, kind: ev.kind, created_at: ev.created_at, to: pk,
    received_at: new Date().toISOString(), backfill, ok: true, ...dec,
  };
  fs.appendFileSync(p.inbox, JSON.stringify(rec) + '\n', { mode: 0o600, flush: true });
  seen.add(ev.id);
  if (dec.rumor_id) seen.add(dec.rumor_id);
  save(p.seen, { ids: [...seen].slice(-10000) });
  log('DM saved', ev.id);
  notify();
  void receipt(ev, dec).catch(() => log('protocol ack failed', ev.id));
}

log('listener starting', npub, 'auto-ack', auto);
update();
setInterval(update, 15000);
const stops = relays.map(url => {
  let first = !old?.relays?.[url];
  return subscribe({
    url, sk, pk, sub: process.env.NOSTR_SUBSCRIPTION_ID || 'live1',
    status(value) {
      if (value === 'EOSE') first = false;
      status.relays[url] = value;
      update();
      log(url, value);
    },
    event(ev, historical) {
      receive(url, ev, first && historical).catch(() => {
        console.error('Cannot persist DM. Check local state and restart.');
        process.exit(1);
      });
    },
  });
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  for (const stop of stops) stop();
  status.pid = null;
  update();
  process.exit(0);
});
