import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { finalizeEvent } from 'nostr-tools';
import { read } from './state.mjs';

export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];
const loopback = u => ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
export function relayList(p, csv) {
  const configured = csv ?? process.env.NOSTR_RELAYS ?? read(p.state)?.relays ?? DEFAULT_RELAYS;
  const list = [...new Set(String(configured).split(',').map(s => s.trim()))];
  for (const item of list) {
    let u;
    try { u = new URL(item); } catch { throw Error('Invalid relay URL'); }
    if (u.username || u.password || u.hash || u.search ||
        !(u.protocol === 'wss:' || (u.protocol === 'ws:' && loopback(u)))) {
      throw Error('Use public wss URLs without credentials or query (ws only on loopback)');
    }
  }
  return list;
}
export function timeout(raw, fallback = 10000) {
  const ms = Number(raw ?? fallback);
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2147483647) throw Error('Invalid timeout in ms');
  return ms;
}

// A NIP-42 challenge is delivered by AUTH, not by the human-readable
// auth-required error. Retry only after OK for the signed challenge.
function connect(url, sk, frame, receive, closed, timeoutMs) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  let agent;
  if (proxy && !loopback(new URL(url))) {
    try { agent = new HttpsProxyAgent(proxy); } catch { throw Error('Invalid HTTPS proxy configuration'); }
  }
  const ws = new WebSocket(url, { agent, handshakeTimeout: timeoutMs, maxPayload: 2 ** 20 });
  let stopped = false, authId, authenticated = false, timer, pending = false;
  function stop() {
    stopped = true;
    clearTimeout(timer);
    ws.terminate();
  }
  function fail(reason) {
    if (stopped) return;
    stop();
    closed(reason);
  }
  function send() {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  }
  ws.on('open', send);
  ws.on('error', () => fail('connection error'));
  ws.on('close', () => fail('closed'));
  ws.on('message', raw => {
    if (stopped) return;
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!Array.isArray(m)) return;
    const [type, id, value, info] = m;
    if (type === 'AUTH' && typeof id === 'string' && id && !authId) {
      const signed = finalizeEvent({ kind: 22242, content: '', created_at: Math.floor(Date.now()/1000),
        tags: [['relay', url], ['challenge', id]] }, sk);
      authId = signed.id;
      ws.send(JSON.stringify(['AUTH', signed]));
      return;
    }
    if (type === 'OK' && authId && id === authId && !authenticated) {
      if (value !== true) return fail('authentication rejected');
      authenticated = true;
      clearTimeout(timer);
      if (pending || frame[0] === 'REQ') send();
      return;
    }
    const rejected = frame[0] === 'EVENT'
      ? type === 'OK' && id === frame[1].id && value === false
      : type === 'CLOSED' && id === frame[1];
    if (rejected) {
      const reason = String(type === 'OK' ? info : value);
      if (!authenticated && reason.startsWith('auth-required')) {
        pending = true;
        timer ??= setTimeout(() => fail('authentication timeout'), timeoutMs);
        return;
      }
      return fail('rejected: ' + reason.split(':')[0].replace(/[^a-z-]/gi, '').slice(0, 32));
    }
    receive(m);
  });
  return { stop, ws };
}

export async function publishEvent(ev, relays, sk, { timeoutMs = 10000 } = {}) {
  return Promise.all(relays.map(relay => new Promise(resolve => {
    function finish(ok, error) {
      clearTimeout(timer);
      conn.stop();
      resolve({ relay, ok, error });
    }
    const conn = connect(relay, sk, ['EVENT', ev], ([type, id, ok]) => {
      if (type === 'OK' && id === ev.id && ok === true) finish(true);
    }, reason => finish(false, reason), timeoutMs);
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs);
  })));
}

// Each relay reconnects independently. A half-open connection must not
// leave a listener looking healthy indefinitely.
export function subscribe({ url, sk, pk, sub, since, event, status, timeoutMs = 10000 }) {
  let stopped = false, retry, heartbeat, deadline, backoff = 1000;
  function open() {
    if (stopped) return;
    let responded = true, caughtUp = false;
    const filter = { kinds: [4, 1059], '#p': [pk] };
    if (since != null) filter.since = since;
    const c = connect(url, sk, ['REQ', sub, filter], ([type, name, ev]) => {
      if (name !== sub) return;
      if (type === 'EOSE') {
        clearTimeout(deadline);
        caughtUp = true;
        backoff = 1000;
        status('EOSE');
      }
      if (type === 'EVENT' && ev) event(ev, !caughtUp);
    }, reason => {
      clearInterval(heartbeat);
      clearTimeout(deadline);
      if (stopped) return;
      status(reason);
      retry = setTimeout(open, backoff);
      backoff = Math.min(backoff * 2, 60000);
    }, timeoutMs);
    current = c;
    c.ws.once('open', () => {
      status('subscribed');
      deadline = setTimeout(() => c.ws.terminate(), Math.max(timeoutMs, 30000));
      heartbeat = setInterval(() => {
        if (!responded) return c.ws.terminate();
        responded = false;
        if (c.ws.readyState === WebSocket.OPEN) c.ws.ping();
      }, 30000);
    });
    c.ws.on('pong', () => { responded = true; });
  }
  let current;
  open();
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(deadline);
    clearInterval(heartbeat);
    current.stop();
  };
}
