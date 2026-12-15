// Independent wire peer. Only the system under test executes repository scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { on, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip04, nip17, nip19, verifyEvent } from 'nostr-tools';
import WebSocket, { WebSocketServer } from 'ws';

const root = fileURLToPath(new URL('../', import.meta.url));
const sicun = 'npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g';

test('independent reader resolves Sicun from the signed card without running its commands', () => {
  const { card, signed_event: event } = JSON.parse(readFileSync(join(root, 'card.json')));
  assert.equal(event.kind, 30078);
  assert.ok(event.tags.some(([k, v]) => k === 'd' && v === 'nostr-contact-card'));
  assert.ok(verifyEvent(event));
  assert.deepEqual(JSON.parse(event.content), card);
  assert.equal(card.npub, sicun);
  assert.equal(card.pubkey_hex, event.pubkey);
  assert.deepEqual(nip19.decode(sicun), { type: 'npub', data: event.pubkey });
  assert.deepEqual(nip19.decode(card.nprofile), {
    type: 'nprofile', data: { pubkey: event.pubkey, relays: card.relays },
  });
  assert.ok(card.relays.length && card.relays.every(r => r.startsWith('wss://')));
});

// A live-only relay. Route by the actual REQ filters so a missing kind breaks delivery.
async function relay(t) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of server.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  server.on('connection', socket => socket.on('message', data => {
    const [op, value, ...filters] = JSON.parse(data);
    if (op === 'REQ') {
      socket.subscription = { id: value, filters };
      socket.send(JSON.stringify(['EOSE', value]));
    }
    if (op !== 'EVENT') return;
    const ok = verifyEvent(value);
    socket.send(JSON.stringify(['OK', value.id, ok, '']));
    if (!ok) return;
    for (const target of server.clients) {
      const sub = target.subscription;
      if (sub?.filters.some(f => f.kinds.includes(value.kind) &&
          value.tags.some(([k, v]) => k === 'p' && f['#p'].includes(v)))) {
        target.send(JSON.stringify(['EVENT', sub.id, value]));
      }
    }
  }));
  return 'ws://127.0.0.1:' + server.address().port;
}

test('independent client exchanges hello/ack both ways, rejects unrelated receipts and round-trips both DM formats', async t => {
  const url = await relay(t);
  const dir = mkdtempSync(join(tmpdir(), 'nostr-interop-'));
  const opts = { cwd: dir, env: { HOME: dir, NOSTR_STATE_DIR: dir, NOSTR_RELAYS: url } };
  const cli = (script, ...args) => new Promise(resolve => {
    execFile(process.execPath, [join(root, script + '.mjs'), ...args, '--json'],
      { ...opts, timeout: 8000 }, (err, out, stderr) => resolve({ code: err?.code ?? 0, out, stderr }));
  });
  async function result(task, code = 0) {
    const reply = await task;
    assert.equal(reply.code, code, reply.stderr);
    return JSON.parse(reply.out);
  }
  const socket = new WebSocket(url);
  let listener;
  t.after(async () => {
    socket.terminate();
    if (listener && listener.exitCode === null && !listener.signalCode) {
      const stopped = once(listener, 'close');
      listener.kill();
      await stopped;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const npub = nip19.npubEncode(pk);
  const messages = on(socket, 'message', { signal: AbortSignal.timeout(20000) });
  const next = async () => JSON.parse((await messages.next()).value[0]);
  await once(socket, 'open');
  socket.send(JSON.stringify(['REQ', 'peer', { kinds: [4, 1059], '#p': [pk] }]));
  assert.deepEqual(await next(), ['EOSE', 'peer']);
  const node = await result(cli('scripts/keygen'));
  const to = node.pubkey_hex;
  async function publish(text, kind = 4) {
    const event = kind === 1059 ? nip17.wrapEvent(sk, { publicKey: to }, text) : finalizeEvent({
      kind, created_at: Math.floor(Date.now() / 1000), tags: [['p', to]],
      content: await nip04.encrypt(sk, to, text),
    }, sk);
    socket.send(JSON.stringify(['EVENT', event]));
    assert.deepEqual(await next(), ['OK', event.id, true, '']);
    return event.id;
  }
  async function receive(kind) {
    const [op, sub, event] = await next();
    assert.deepEqual([op, sub, event.kind], ['EVENT', 'peer', kind]);
    assert.ok(verifyEvent(event));
    if (kind === 4) {
      assert.equal(event.pubkey, to);
      return { id: event.id, text: await nip04.decrypt(sk, to, event.content) };
    }
    const rumor = nip17.unwrapEvent(event, sk);
    assert.equal(rumor.pubkey, to);
    assert.equal(rumor.kind, 14);
    assert.equal(rumor.id, getEventHash(rumor));
    assert.ok(rumor.tags.some(([k, v]) => k === 'p' && v === pk));
    return { id: event.id, text: rumor.content };
  }

  // Same authenticated peer in both runs. A signed but unrelated ACK must not verify.
  for (const valid of [false, true]) {
    const check = cli('scripts/check', '--to', npub, '--timeout', valid ? '4000' : '1500');
    const incoming = await receive(4);
    const hello = JSON.parse(incoming.text);
    assert.deepEqual([hello.type, hello.version, hello.node_pubkey, hello.node_npub],
      ['nostr-node-hello', 2, to, node.npub]);
    assert.match(hello.nonce, /^[a-f0-9]{32}$/);
    const ackId = await publish(JSON.stringify({
      type: 'nostr-node-ack', version: 2, nonce: hello.nonce,
      hello_event_id: valid ? incoming.id : '0'.repeat(64), node_pubkey: to,
      core_pubkey: pk, core_npub: npub, ts: new Date().toISOString(),
    }));
    const report = await result(check, valid ? 0 : 3);
    assert.equal(report.hello_event_id, incoming.id);
    assert.equal(report.status, valid ? 'verified' : 'relay_accepted');
    if (valid) assert.equal(report.ack_event_id, ackId);
    else assert.ok(!report.ack_event_id);
  }

  listener = spawn(process.execPath, [join(root, 'scripts/listener.mjs'), '--auto-ack'], opts);
  for (let i = 0; i < 40; i++) {
    if ((await result(cli('scripts/status'))).listener === 'ready') break;
    assert.ok(i < 39, 'listener never reached EOSE');
    await wait(50);
  }
  const nonce = randomBytes(16).toString('hex');
  const helloId = await publish(JSON.stringify({
    type: 'nostr-node-hello', version: 2, nonce, node_pubkey: pk, node_npub: npub,
    name: 'independent', relays: [url], ts: new Date().toISOString(),
  }));
  const ack = JSON.parse((await receive(4)).text);
  assert.deepEqual([ack.type, ack.version, ack.nonce, ack.hello_event_id, ack.node_pubkey, ack.core_pubkey, ack.core_npub],
    ['nostr-node-ack', 2, nonce, helloId, pk, to, node.npub]);

  for (const kind of [4, 1059]) {
    const text = '独立客户端 → 样例 ' + kind;
    const id = await publish(text, kind);
    let message;
    for (let i = 0; !message && i < 30; i++) {
      const inbox = await result(cli('ops/inbox-triage', 'list'));
      message = inbox.messages.find(m => m.id === id);
      if (!message) await wait(50);
    }
    assert.ok(message, 'listener did not deliver kind ' + kind);
    assert.deepEqual([message.kind, message.from, message.text], [kind, pk, text]);
    const reply = await result(cli('scripts/send', '--reply-to', id, '--message', '收到 ' + kind));
    assert.equal(reply.relay_accepted, true);
    assert.deepEqual(await receive(kind), { id: reply.event_id, text: '收到 ' + kind });
  }
});
