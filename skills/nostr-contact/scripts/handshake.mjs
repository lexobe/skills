import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { buildDm, decryptDm, makeHello, parseAck, publishEvent } from './lib.mjs';
import { subscribe } from './relay.mjs';
import { lock, read, save } from './state.mjs';

export async function handshake({ p, id, peer, name, relays, timeoutMs }) {
  if (peer === id.pk) throw Error('Choose another node for the peer check');
  const hello = makeHello({ ...id, name, relays });
  const dm = await buildDm(id.sk, peer, JSON.stringify(hello));
  const binding = { node: id.pk, peer, event: dm.id };
  const result = { peer, node: id.pk, npub: id.npub, relays, kind: dm.kind,
    hello_event_id: dm.id, attempted_at: null, subscription: {}, status: 'subscription_failed' };
  const since = Math.floor(Date.now() / 1000) - 120;
  let ready, accept, timer;
  const subscribed = new Promise(resolve => { ready = resolve; });
  const ack = new Promise(resolve => { accept = resolve; });
  const expiresAt = performance.now() + timeoutMs;
  const expired = new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); });
  const stops = relays.map(url => subscribe({
    url, sk: id.sk, pk: id.pk, sub: 'check-' + randomUUID(), since, timeoutMs,
    status(value) {
      result.subscription[url] = value;
      if (value === 'EOSE') ready(true);
    },
    async event(ev) {
      if (ev.kind !== 4 || ev.pubkey !== peer || ev.created_at < since) return;
      try {
        const dec = await decryptDm(ev, id.sk);
        const body = parseAck(dec.text, hello.nonce, binding);
        if (body && performance.now() <= expiresAt) accept({ id: ev.id, relay: url, body, time: performance.now() });
      } catch { /* unrelated or invalid relay input */ }
    },
  }));
  try {
    if (await Promise.race([subscribed, expired]) && performance.now() < expiresAt) {
      result.attempted_at = new Date().toISOString();
      const start = performance.now();
      result.results = await publishEvent(dm, relays, id.sk, { timeoutMs: Math.min(10000, Math.max(1, Math.ceil(expiresAt - start))) });
      result.status = 'rejected';
      if (result.results.some(r => r.ok)) {
        const hit = await Promise.race([ack, expired]);
        result.status = 'relay_accepted';
        if (hit) Object.assign(result, {
          status: 'verified', ack_event_id: hit.id, ack_relay: hit.relay, ack: hit.body,
          roundtrip_ms: Math.round(hit.time - start),
        });
      }
    }
  } finally {
    clearTimeout(timer);
    stops.forEach(stop => stop());
  }
  result.checked_at = new Date().toISOString();
  const release = lock(p.peers + '.lock');
  try {
    const { ack: body, ...evidence } = result;
    save(p.peers, { ...read(p.peers, {}), [peer]: evidence });
  } finally { release(); }
  return result;
}

export function report(result, json) {
  console.log(JSON.stringify(result, null, json ? 0 : 2));
  if (result.status === 'verified') return;
  if (result.status === 'relay_accepted') {
    console.error('Relay accepted hello. No verified peer ack. Check listener, auto-ack and shared relays. Wait at least 10s before retrying.');
    process.exitCode = 3;
  } else {
    console.error('Check relay connectivity and acceptance. No verified peer channel.');
    process.exitCode = 1;
  }
}
