import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { verifyEvent, nip19, nip59 } from 'nostr-tools';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDm, buildSigned, decryptDm, loadKeypair, loadOrCreateKeypair, makeHello, makeAck, parseAck } from '../scripts/lib.mjs';
import { paths, read, records, root } from '../scripts/state.mjs';
import { publishEvent } from '../scripts/relay.mjs';

async function relay(t, { auth = false, reject = [] } = {}) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(wss, 'listening');
  const url = 'ws://127.0.0.1:' + wss.address().port;
  const events = [];
  const push = ev => {
    for (const c of wss.clients) if (c.sub && c.readyState === 1) c.send(JSON.stringify(['EVENT', c.sub, ev]));
  };
  wss.on('connection', c => {
    const send = (...msg) => c.send(JSON.stringify(msg));
    let authorized = !auth;
    if (auth) send('AUTH', 'test-challenge');
    c.on('message', raw => {
      const [type, data] = JSON.parse(raw);
      if (type === 'AUTH') {
        assert.ok(verifyEvent(data));
        assert.equal(data.kind, 22242);
        assert.deepEqual(data.tags, [['relay', url], ['challenge', 'test-challenge']]);
        authorized = true;
        send('OK', data.id, true, '');
      } else if (type === 'REQ') {
        if (!authorized) return send('CLOSED', data, 'auth-required: please authenticate');
        c.sub = data;
        for (const ev of events) send('EVENT', data, ev);
        send('EOSE', data);
      } else if (type === 'EVENT') {
        if (!authorized) return send('OK', data.id, false, 'auth-required: please authenticate');
        assert.ok(verifyEvent(data));
        if (reject.includes(data.kind)) return send('OK', data.id, false, 'blocked: fixture');
        events.push(data);
        send('OK', data.id, true, '');
        push(data);
        push(data);
      }
    });
  });
  t.after(() => { for (const c of wss.clients) c.terminate(); wss.close(); });
  return { url, events, push, wss };
}

async function until(fn) {
  for (let i = 0; i < 160; i++) {
    const result = fn();
    if (result) return result;
    await delay(35);
  }
  throw Error('Timed out waiting for ' + fn);
}

function node(t, relays, platform) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nostr agent '));
  const listeners = [];
  t.after(async () => {
    for (const stop of listeners) await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const p = paths(dir, {});
  const env = { PATH: process.env.PATH, HOME: dir, NOSTR_STATE_DIR: dir, NOSTR_RELAYS: relays.join(',') };
  const base = platform ? path.join(dir, platform === 'codex' ? '.agents' : '.claude', 'skills/nostr-contact') : root;
  const run = (file, args) => spawn(process.execPath, [
    path.join(file === 'platform' ? root : base, file === 'triage' ? 'ops/inbox-triage.mjs' : 'scripts/' + file + '.mjs'), ...args,
  ], { cwd: dir, env, timeout: file === 'listener' ? 30000 : 10000 });
  async function cli(file, args = [], code = 0, input = '') {
    const child = run(file, args);
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.stdin.end(input);
    const [exit] = await once(child, 'close');
    assert.equal(exit, code, file + ': ' + err);
    assert.doesNotMatch(out + err, /nsec1/);
    return out && JSON.parse(out);
  }
  async function listen(auto = false) {
    const child = run('listener', auto ? ['--auto-ack'] : []);
    let logs = '';
    child.stdout.on('data', d => { logs += d; });
    child.stderr.on('data', d => { logs += d; });
    const stop = async (signal = 'SIGTERM') => {
      if (child.exitCode == null && !child.signalCode) {
        child.kill(signal);
        await once(child, 'close');
      }
      assert.doesNotMatch(logs, /sensitive test|nsec1/);
    };
    listeners.push(stop);
    await until(() => {
      assert.equal(child.exitCode, null, logs);
      const status = read(p.status);
      return status?.pid === child.pid && Object.values(status.relays).includes('EOSE');
    });
    return stop;
  }
  return { p, cli, listen, env };
}

test('Codex → Claude Code peer check, encrypted messages, replies and restart', async t => {
  const r = await relay(t, { auth: true });
  const fail = await relay(t, { reject: [4, 1059] });
  const a = node(t, [r.url, fail.url], 'codex'), b = node(t, [r.url], 'claude');
  for (const [agent, host] of [[a, 'codex'], [b, 'claude']]) {
    for (let i = 0; i < 2; i++) await agent.cli('platform', [host, agent.p.dir]);
    await agent.cli('keygen');
    assert.equal((await agent.cli('keygen')).created, false);
  }
  const alice = await a.cli('status'), bob = await b.cli('status');
  assert.notEqual(alice.npub, bob.npub);
  assert.equal(alice.core_card_verified, true);
  await a.listen(true);
  const stop = await b.listen(true);
  const check = await a.cli('check', ['--to', bob.nprofile, '--timeout', '4500']);
  assert.equal(check.status, 'verified');
  assert.ok(check.ack_event_id && check.roundtrip_ms >= 0);
  assert.equal(check.ack.hello_event_id, check.hello_event_id);
  assert.equal((await a.cli('status')).last_checks[bob.pubkey_hex].status, 'verified');
  const reverse = await b.cli('check', ['--to', alice.npub, '--timeout', '4500']);
  assert.equal(reverse.status, 'verified');
  assert.deepEqual(r.events.map(e => e.kind), [4, 4, 4, 4]);
  t.diagnostic('A → B signed ack ' + check.roundtrip_ms + 'ms, B → A ' + reverse.roundtrip_ms + 'ms');
  const ready = await b.cli('status');
  assert.equal(ready.listener, 'ready');
  assert.equal(ready.unread, 0);
  assert.equal(ready.protocol_records, 2);
  b.env.NOSTR_RELAYS = fail.url;
  const mismatch = await b.cli('status');
  assert.equal(mismatch.relay_mismatch, true);
  assert.deepEqual(nip19.decode(mismatch.nprofile).data.relays, [r.url]);
  b.env.NOSTR_RELAYS = r.url;
  await b.cli('listener', [], 1);
  for (const gift of [false, true]) {
    const message = 'sensitive test 🌍 ' + gift;
    const sent = await a.cli('send', ['--to', bob.npub, '--stdin', ...(gift ? ['--gift'] : [])], 0, message);
    assert.deepEqual(sent.results.map(s => s.ok), [true, false]);
    const id = sent.event_id;
    await until(() => records(b.p.inbox).find(x => x.id === id));
    const inbox = await b.cli('triage', ['list']);
    assert.equal(inbox.messages.find(x => x.id === id).text, message);
    const reply = await b.cli('send', ['--reply-to', id, '--stdin'], 0, 'received ' + message);
    assert.equal(reply.kind, sent.kind);
    assert.equal((await b.cli('triage', ['show', id])).reply_event_id, reply.event_id);
    await b.cli('send', ['--reply-to', id, '--stdin'], 1, 'repeat');
    await until(() => records(a.p.inbox).some(x => x.id === reply.event_id && x.text === 'received ' + message));
  }
  assert.equal(r.events.length, 8, 'ordinary DMs did not trigger automatic replies');
  const start = performance.now();
  await stop('SIGKILL');
  assert.equal((await b.cli('status')).listener, 'offline');
  const offline = await a.cli('send', ['--to', bob.pubkey_hex, '--message', 'offline']);
  await b.listen(true);
  await until(() => records(b.p.inbox).find(x => x.id === offline.event_id));
  assert.equal(records(b.p.inbox).length, 5, 'restart missed or duplicated a DM');
  t.diagnostic('NIP-04 + NIP-17 replies decrypted, kill + offline send + restart ' + Math.round(performance.now() - start) + 'ms');
  const loop = await b.cli('send', ['--to', bob.npub, '--message', 'self']);
  await until(() => records(b.p.inbox).some(x => x.id === loop.event_id));
  if (process.platform !== 'win32') assert.equal(fs.statSync(b.p.inbox).mode & 0o777, 0o600);
});

test('local setup and peer checks never publish an account or contacts, missing ACK remains unverified', async t => {
  const r = await relay(t), reject = await relay(t, { reject: [4] });
  const core = node(t, [r.url]), guest = node(t, [r.url]);
  const to = (await core.cli('keygen')).npub;
  const first = await guest.cli('keygen');
  await core.listen(true);
  const contact = await guest.cli('contact');
  assert.equal((await guest.cli('status')).contact.npub, contact.npub);
  assert.deepEqual(r.events, []);
  const args = ['--to', to, '--name', 'test', '--json'];
  const ok = await guest.cli('check', args);
  assert.equal(ok.status, 'verified');
  assert.equal(ok.npub, first.npub);
  assert.deepEqual(r.events.map(e => e.kind), [4, 4]);
  const refused = await guest.cli('send', ['--to', 'sicun', '--message', 'x', '--relays', reject.url], 1);
  assert.equal(refused.relay_accepted, false);
  assert.equal(refused.npub, first.npub);
  assert.equal(refused.to, contact.pubkey_hex);
  assert.equal(refused.kind, 4);
  assert.ok(Date.parse(refused.attempted_at));
  assert.match(refused.event_id, /^[0-9a-f]{64}$/);
  assert.equal(refused.results[0].relay, reject.url);
  const retry = await guest.cli('check', [...args, '--timeout', '950'], 3);
  assert.equal(retry.status, 'relay_accepted');
  assert.ok(!retry.ack_event_id);
  assert.notEqual(retry.hello_event_id, ok.hello_event_id);
  assert.deepEqual(r.events.map(e => e.kind), [4, 4, 4]);
  assert.equal((await guest.cli('keygen')).npub, first.npub);
  await guest.listen();
  fs.renameSync(guest.p.keypair, guest.p.keypair + '.moved');
  await guest.cli('keygen', [], 1);
  assert.equal(fs.existsSync(guest.p.keypair), false);
});

test('invalid signatures cannot preempt delivery, unsolicited non-DMs and wrong recipients are ignored', async t => {
  const r = await relay(t), b = node(t, [r.url]);
  const id = await b.cli('keygen');
  await b.listen(true);
  const recipient = loadKeypair(b.p.keypair);
  const author = loadOrCreateKeypair(path.join(b.p.dir, 'other.json'));
  const ev = await buildDm(author.sk, id.pubkey_hex, 'stranger');
  r.push({ ...ev, sig: '0'.repeat(128) });
  r.push(buildSigned(author.sk, 1, [['p', recipient.pk]], 'mention'));
  r.push(buildSigned(author.sk, 4, [['p', author.pk]], ev.content));
  r.push(buildSigned(author.sk, 4, [['p', recipient.pk]], 'malformed'));
  const wrong = nip59.wrapEvent({ kind: 14, tags: [['p', author.pk]], content: 'wrong' }, author.sk, recipient.pk);
  await assert.rejects(decryptDm(wrong, recipient.sk));
  r.push(wrong);
  r.push(ev);
  await until(() => records(b.p.inbox).some(x => x.id === ev.id));
  assert.deepEqual(records(b.p.inbox).map(x => x.text), ['stranger']);
  for (const c of r.wss.clients) c.terminate();
  await until(() => read(b.p.status).relays[r.url] === 'closed');
  await until(() => read(b.p.status).relays[r.url] === 'EOSE');
  const hello = makeHello({ ...author, relays: [r.url] });
  const ack = makeAck({ hello, helloEventId: ev.id, corePk: recipient.pk, coreNpub: recipient.npub });
  const binding = { node: author.pk, peer: recipient.pk, event: ev.id };
  for (const key of ['nonce', 'core_pubkey', 'node_pubkey', 'hello_event_id', 'core_npub', 'version']) {
    assert.equal(parseAck(JSON.stringify({ ...ack, [key]: 'wrong' }), hello.nonce, binding), null);
  }
  const mismatch = await buildDm(author.sk, recipient.pk, JSON.stringify({ ...hello, node_pubkey: recipient.pk, node_npub: nip19.npubEncode(recipient.pk) }));
  await publishEvent(mismatch, [r.url], author.sk);
  await until(() => records(b.p.inbox).length === 2);
  await delay(100);
  assert.equal(r.events.length, 1);
});

test('Grok listener delivers allowed live text only, preserves strangers in local triage', async t => {
  const { createServer } = await import('node:http');
  const r = await relay(t);
  const requests = [];
  const endpoint = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ token: req.headers.authorization, body: JSON.parse(body) });
    res.end();
  });
  endpoint.listen(0, '127.0.0.1');
  await once(endpoint, 'listening');
  t.after(() => endpoint.close());
  const bot = node(t, [r.url]);
  const sender = node(t, [r.url]);
  const stranger = node(t, [r.url]);
  const to = (await bot.cli('keygen')).npub;
  const from = (await sender.cli('keygen')).pubkey_hex;
  await stranger.cli('keygen');
  const send = (peer, text) => peer.cli('send', ['--to', to, '--message', text, '--gift']);
  await send(sender, 'before listener');
  Object.assign(bot.env, {
    NOSTR_WEBHOOK_URL: 'http://127.0.0.1:' + endpoint.address().port,
    NOSTR_WEBHOOK_KEY: 'local-fixture', NOSTR_FORWARD_ALLOWLIST: from,
  });
  await bot.listen(true);
  const probe = await sender.cli('check', ['--to', to, '--timeout', '3000']);
  assert.equal(probe.status, 'verified');
  await send(stranger, 'inbox only');
  const live = await send(sender, 'test live');
  await until(() => requests.length);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].token, 'Bearer local-fixture');
  assert.equal(requests[0].body.event_id, live.event_id);
  assert.equal(requests[0].body.text, 'test live');
  assert.equal(requests[0].body.from, from);
  const { messages } = await bot.cli('triage', ['list']);
  assert.deepEqual(messages.map(m => m.text), ['before listener', 'inbox only', 'test live']);
});

test('local signed card is private by default, verify address, no network publish', async t => {
  const r = await relay(t);
  const host = node(t, [r.url]);
  const id = await host.cli('keygen');
  const child = spawn(process.execPath, [path.join(root, 'scripts/make-card.mjs'), '--name', 'sample'], { env: host.env });
  const [exit] = await once(child, 'close');
  assert.equal(exit, 0);
  const { card, signed_event: ev } = read(path.join(host.p.dir, 'card.json'));
  assert.ok(verifyEvent(ev));
  assert.deepEqual(JSON.parse(ev.content), card);
  assert.equal(card.npub, id.npub);
  const ref = await host.cli('contact');
  assert.equal(card.reference.npub, ref.npub);
  assert.equal(card.reference.card_event_id, ref.event_id);
  assert.equal(card.reference.nprofile, ref.nprofile);
  assert.notEqual(card.npub, card.reference.npub);
  assert.equal(card.install, undefined);
  assert.equal(r.events.length, 0);
});
