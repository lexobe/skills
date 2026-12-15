import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const watch = 'scripts/watch.mjs', grok = 'grok-bot/forwarder.mjs';
const sender = 'a'.repeat(64);
const rec = (digit, fields = {}) => ({
  id: digit.repeat(64), ok: true, kind: 4, from: sender, relay: 'wss://nos.lol',
  received_at: '2026-12-10T00:00:00Z', text: 'private text 你好', ...fields,
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake test '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const inbox = path.join(dir, 'inbox.jsonl');
  const env = { PATH: process.env.PATH, NOSTR_STATE_DIR: dir };
  const append = (...records) => fs.appendFileSync(inbox, records.map(r => JSON.stringify(r) + '\n').join(''));
  const run = (script, ...args) => new Promise(resolve => {
    execFile(process.execPath, [script, ...args], { cwd, env, timeout: 10000 },
      (err, out, stderr) => resolve({ code: err ? err.code : 0, out, stderr }));
  });
  return { dir, inbox, env, append, run };
}

async function endpoint(t) {
  const requests = [];
  const statuses = [];
  const server = http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    requests.push({ method: req.method, auth: req.headers.authorization, data: JSON.parse(data) });
    res.writeHead(statuses.shift() ?? 200, { Location: '/no-redirects' });
    res.end('private response body');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { requests, statuses, url: 'http://127.0.0.1:' + server.address().port };
}

test('watch handles partial UTF-8, restart, rotation, duplicates, and an explicit state dir', async t => {
  const { env, dir, append, inbox, run } = fixture(t);
  delete env.NOSTR_STATE_DIR;
  const poll = () => run(watch, '--state-dir', dir, '--once');
  append(rec('1'), rec('2', { kind: 1 }), rec('3', { ok: false }));
  const bytes = Buffer.from(JSON.stringify(rec('4')) + '\n');
  fs.appendFileSync(inbox, bytes.subarray(0, -4));
  assert.deepEqual(JSON.parse((await poll()).out), rec('1'));
  assert.equal((await poll()).out, '');
  fs.appendFileSync(inbox, bytes.subarray(-4));
  assert.deepEqual(JSON.parse((await poll()).out), rec('4'));
  fs.renameSync(inbox, inbox + '.old');
  append(rec('4'), rec('5'));
  assert.deepEqual(JSON.parse((await poll()).out), rec('5'));
});

test('exec passes JSON via stdin and waits for success before checkpoint', async t => {
  const { append, run } = fixture(t);
  append(rec('1'));
  const fail = await run(watch, '--once', '--exec', 'node -e "process.exit(4)"');
  assert.equal(fail.code, 1);
  assert.equal(fail.out, '');
  const hit = await run(watch, '--once', '--exec', 'node -e "process.stdin.pipe(process.stdout)"');
  assert.equal(hit.code, 0);
  assert.deepEqual(JSON.parse(hit.out), rec('1'));
  assert.equal((await run(watch, '--once')).out, '');
});

test('Grok closes on incomplete config, filters message kind and sender and checks HTTP 200', async t => {
  const { append, env, dir, run } = fixture(t);
  const { requests, statuses, url } = await endpoint(t);
  env.NOSTR_WEBHOOK_URL = url;
  env.NOSTR_WEBHOOK_KEY = 'private-key';
  append(rec('0', { ok: false }), rec('1', { from: 'b'.repeat(64) }), rec('2', { kind: 1111 }),
    rec('3', { backfill: true }), rec('4'), rec('5', { kind: 1059 }), rec('6', { ok: undefined }));
  assert.equal((await run(grok)).code, 2);
  assert.equal((await run(watch, '--once', '--webhook', url)).code, 2);
  env.NOSTR_FORWARD_ALLOWLIST = sender;
  const dry = await run(grok, '--dry-run');
  assert.equal(dry.code, 0);
  assert.equal(requests.length, 0);
  assert.deepEqual(fs.readdirSync(dir), ['inbox.jsonl']);
  statuses.push(200, 202, 307);
  for (const code of [1, 1, 0, 0]) {
    const result = await run(grok);
    assert.equal(result.code, code, result.stderr);
    assert.doesNotMatch(result.out + result.stderr, /private/);
  }
  assert.deepEqual(requests.map(r => r.data.kind), [4, 1059, 1059, 1059]);
  const { id, from, kind, relay, received_at, text } = rec('4');
  assert.deepEqual(requests[0], {
    method: 'POST', auth: 'Bearer private-key', data: { event_id: id, from, kind, relay, received_at, text },
  });
});

test('generic webhook sends only selected new records, rejects plaintext remote URLs', async t => {
  const { append, env, run } = fixture(t);
  const { requests, url } = await endpoint(t);
  env.NOSTR_WEBHOOK_TOKEN = 'generic';
  append(rec('1'));
  assert.equal((await run(watch, '--once', '--webhook', url)).code, 2);
  assert.equal(requests.length, 0);
  env.NOSTR_WEBHOOK_ALLOWLIST = sender;
  assert.equal((await run(watch, '--once', '--webhook', 'http://example.invalid')).code, 2);
  const post = () => run(watch, '--once', '--webhook', url, '--from-now');
  assert.equal((await post()).code, 0);
  append(rec('9', { from: 'b'.repeat(64) }), rec('2'));
  assert.equal((await post()).code, 0);
  assert.deepEqual(requests, [{
    method: 'POST', auth: 'Bearer generic', data: { type: 'nostr-dm', record: rec('2') },
  }]);
});

test('listener webhook drains new records once and retries unaccepted items on restart', async t => {
  const { append, env, inbox } = fixture(t);
  const { requests, url, statuses } = await endpoint(t);
  env.NOSTR_WEBHOOK_URL = url;
  env.NOSTR_WEBHOOK_KEY = 'private-key';
  env.NOSTR_FORWARD_ALLOWLIST = sender;
  append(rec('1'));
  statuses.push(503);
  for (const expected of [1, 2]) {
    const script = "import {startWebhook} from './scripts/wake.mjs';" +
      "const notify = startWebhook(process.argv[1]); console.log('ready'); process.stdin.on('data', notify)";
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, inbox], { cwd, env });
    const stopped = once(child, 'exit');
    try {
      const ready = await Promise.race([once(child.stdout, 'data'), stopped]);
      assert.equal(String(ready[0]).trim(), 'ready');
      if (expected === 1) {
        append(rec('2', { backfill: true }), rec('3'), rec('3'));
        child.stdin.write('notify');
      }
      for (let i = 0; i < 100 && requests.length < expected; i++) await sleep(20);
      await sleep(80);
      assert.equal(requests.length, expected);
      assert.equal(requests.at(-1).data.event_id, rec('3').id);
    } finally {
      child.kill();
      await stopped;
    }
  }
});

test('Grok polling resumes the v2 line cursor and excludes competing forwarders', async t => {
  const { append, env, dir, run } = fixture(t);
  const { requests, url } = await endpoint(t);
  env.NOSTR_WEBHOOK_URL = url;
  env.NOSTR_WEBHOOK_KEY = 'private-key';
  env.NOSTR_FORWARD_ALLOWLIST = sender;
  fs.writeFileSync(path.join(dir, 'forward-state.json'), JSON.stringify({ last_line: 1, forwarded: [] }));
  append(rec('1'), rec('2'));
  const child = spawn(process.execPath, [grok, '--watch', '--interval', '1'], { cwd, env });
  const stopped = once(child, 'exit');
  try {
    for (let i = 0; i < 100 && !requests.length; i++) await sleep(20);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].data.event_id, rec('2').id);
    assert.equal((await run(grok)).code, 2);
    append(rec('3'));
    for (let i = 0; i < 100 && requests.length < 2; i++) await sleep(20);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].data.event_id, rec('3').id);
  } finally {
    child.kill();
    await stopped;
  }
});

test('native wake adapters require allowed senders, avoid shell interpolation and stop on errors', async t => {
  const { env, dir, append, run } = fixture(t);
  env.NOSTR_WEBHOOK_TOKEN = 'private';
  env.PATH = dir + path.delimiter + env.PATH;
  const capture = path.join(dir, 'result.json');
  env.CAPTURE = capture;
  const fake = `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync(process.env.CAPTURE, JSON.stringify({
  argv: process.argv.slice(2), input: fs.readFileSync(0, 'utf8'), secret: process.env.NOSTR_WEBHOOK_TOKEN
}));
process.exit(Number(process.env.FAIL || 0));`;
  for (const host of ['codex', 'claude']) {
    fs.writeFileSync(path.join(dir, host), fake, { mode: 0o700 });
    const call = (...more) => run(watch, '--once', '--agent', host, ...more);
    const deliver = () => call('--allowlist', sender);
    assert.equal((await call()).code, 2);
    if (host === 'codex') assert.equal((await deliver()).code, 2);
    env.NOSTR_CODEX_THREAD = 'test thread';
    assert.equal((await deliver()).code, 0);
    assert.equal(fs.existsSync(capture), false);
    const event = rec(host === 'codex' ? '4' : '5', { text: '中文 $(ignore this)' });
    append(rec('1', { backfill: true }), rec('2', { protocol: 'hello' }), rec('3', { from: 'd'.repeat(64) }));
    assert.equal((await deliver()).code, 0);
    assert.equal(fs.existsSync(capture), false);
    append(event);
    env.FAIL = '1';
    assert.equal((await deliver()).code, 1);
    delete env.FAIL;
    fs.unlinkSync(capture);
    assert.equal((await deliver()).code, 0);
    const seen = JSON.parse(fs.readFileSync(capture));
    assert.equal(seen.secret, undefined);
    assert.ok(!seen.argv.join(' ').includes(event.text));
    if (host === 'codex') {
      assert.equal(seen.input, '');
      assert.equal(seen.argv[2], env.NOSTR_CODEX_THREAD);
      assert.ok(seen.argv.at(-1).includes(event.id));
    } else {
      assert.equal(JSON.parse(seen.input).text, event.text);
      assert.equal(seen.argv[seen.argv.indexOf('--tools') + 1], '');
    }
    fs.unlinkSync(capture);
  }
});
