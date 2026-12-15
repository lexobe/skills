import nodeTest from 'node:test';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { loadOrCreateKeypair } from '../scripts/lib.mjs';
import { save, read } from '../scripts/state.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const test = process.platform === 'win32' ? nodeTest.skip : nodeTest;
const root = fileURLToPath(new URL('../ops/', import.meta.url));

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nostr-ops-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const state = path.join(tmp, 'private & test 100%');
  const env = {
    PATH: tmp + path.delimiter + process.env.PATH, HOME: tmp, NOSTR_STATE_DIR: state,
    NOSTR_WEBHOOK_URL: 'https://example.invalid/?token=preview', NOSTR_WEBHOOK_TOKEN: 'private-bearer',
  };
  const run = (name, args = [], more = {}, expected = 0) => {
    const r = spawnSync('bash', [path.join(root, name + '.sh'), ...args], {
      cwd: tmp, env: { ...env, ...more }, encoding: 'utf8', timeout: 22000,
    });
    assert.equal(r.status, expected, r.stderr || String(r.error));
    return r.stdout;
  };
  return { tmp, state, run };
}

test('preview systemd and launchd outside the project, with no configuration or secrets written', t => {
  const { tmp, state, run } = fixture(t);
  for (const mode of ['systemd', 'launchd']) {
    const out = path.join(tmp, 'preview.' + mode);
    run('install-service', ['--' + mode, '--user'], { NOSTR_UNIT_OUT: out });
    const text = fs.readFileSync(out, 'utf8');
    assert.doesNotMatch(text, /private-bearer|example.invalid/);
    assert.equal(fs.statSync(out).mode & 0o777, 0o600);
    if (mode === 'systemd') {
      assert.match(text, /Restart=always/);
      assert.match(text, /private & test 100%%\/nostr-service.json"/);
    } else {
      assert.match(text, /<key>KeepAlive<\/key><true\/>/);
      assert.match(text, /private &amp; test 100%\/nostr-service.json/);
      if (process.platform === 'darwin') {
        const result = spawnSync('plutil', ['-lint', out], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stdout);
      }
    }
  }
  assert.equal(fs.existsSync(state), false);
  run('install-service', [], { NOSTR_SERVICE: '../bad', NOSTR_UNIT_OUT: path.join(tmp, 'bad') }, 1);
});

test('Muse hook handles first run, dry-run, delivery failure, replay and truncation', t => {
  const { tmp, state, run } = fixture(t);
  const runtime = path.join(tmp, 'runtime');
  fs.writeFileSync(runtime, 'wake(){ echo "wake $2"; exit "$FAIL"; }\nsilent(){ echo "silent $2"; }\n');
  const inbox = path.join(tmp, 'inbox');
  const poll = (extra = {}, code) => run('hook/nostr-dm-watch', [], {
    HATCH_HOOK_RUNTIME: runtime, NOSTR_INBOX_PATH: inbox, FAIL: '0', ...extra,
  }, code);
  fs.writeFileSync(inbox, 'one\ntwo\npartial');
  assert.match(poll({ HATCH_HOOK_DRY_RUN: '1' }), /wake .*"new": 2/);
  assert.equal(fs.existsSync(state), false);
  poll({ FAIL: '1' }, 1);
  assert.match(poll(), /wake .*"new": 2/);
  assert.match(poll(), /silent/);
  fs.appendFileSync(inbox, '\n');
  assert.match(poll(), /wake .*"new": 1/);
  fs.writeFileSync(inbox, 'new\n');
  assert.match(poll(), /wake .*"new": 1/);
});

for (const mode of ['systemd', 'launchd']) {
  test(mode + ' simulated installer and watchdog restore a missing unit from private settings', t => {
    const { tmp, state, run } = fixture(t);
    fs.mkdirSync(state);
    fs.writeFileSync(path.join(state, 'keypair.json'), '{}');
    const command = path.join(tmp, mode === 'systemd' ? 'systemctl' : 'launchctl');
    fs.writeFileSync(command, `#!/bin/bash
echo "$*" >> "$HOME/calls"
case "$*" in
  *show*|print*)
    [[ -f "$HOME/active" ]] || exit 3
    if [[ "$1" == print ]]; then echo "pid = 123"; else echo 123; fi
    ;;
  *restart*|bootstrap*)
    node -e 'console.log(JSON.stringify({pid:123, updated_at:new Date().toISOString(), relays:{test:"EOSE"}}))' > "$NOSTR_STATE_DIR/listener-status.json"
    echo active > "$HOME/active"
    ;;
esac
exit 0
`, { mode: 0o700 });
    const args = ['--' + mode, '--user'];
    const service = mode === 'systemd' ? path.join(tmp, '.config/systemd/user/nostr-listener.service')
      : path.join(tmp, 'Library/LaunchAgents/org.nostr-contact.listener.plist');
    assert.match(run('install-service', args), /relay caught up/);
    const config = path.join(state, 'nostr-service.json');
    const before = fs.readFileSync(config, 'utf8');
    assert.equal(fs.statSync(config).mode & 0o777, 0o600);
    assert.equal(JSON.parse(before).opts.NOSTR_WEBHOOK_TOKEN, 'private-bearer');
    assert.equal('NOSTR_RELAYS' in JSON.parse(before).opts, false);
    assert.match(run('watchdog-check', args), /service running/);
    assert.equal(fs.readFileSync(path.join(tmp, 'calls'), 'utf8').match(/restart|bootstrap/g).length, 1);
    fs.writeFileSync(path.join(state, 'listener-status.json'), JSON.stringify({
      pid: 100, updated_at: new Date().toISOString(), relays: { test: 'EOSE' },
    }));
    run('watchdog-check', args);
    assert.equal(fs.readFileSync(path.join(tmp, 'calls'), 'utf8').match(/restart|bootstrap/g).length, 2);
    fs.unlinkSync(service);
    fs.unlinkSync(path.join(tmp, 'active'));
    assert.match(run('watchdog-check', args, { NOSTR_WEBHOOK_TOKEN: 'different' }), /relay caught up/);
    assert.equal(fs.readFileSync(config, 'utf8'), before);
    assert.ok(fs.existsSync(service));
    assert.doesNotMatch(fs.readFileSync(service, 'utf8'), /private-bearer|example.invalid/);
  });
}

test('service launcher uses the persisted relay and identity in an isolated process', async t => {
  const { tmp, state } = fixture(t);
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  server.on('connection', ws => ws.on('message', data => {
    const [kind, sub] = JSON.parse(data);
    if (kind === 'REQ') ws.send(JSON.stringify(['EOSE', sub]));
  }));
  const relay = 'ws://127.0.0.1:' + server.address().port;
  const { pk } = loadOrCreateKeypair(path.join(state, 'keypair.json'));
  save(path.join(state, 'state.json'), { relays: [relay] });
  const config = path.join(state, 'nostr-service.json');
  save(config, { opts: { NOSTR_STATE_DIR: state } });
  const child = spawn(process.execPath, [path.join(root, 'service.mjs'), 'run', config], {
    cwd: tmp, env: { HOME: tmp, NOSTR_AUTO_ACK: '1', NOSTR_RELAYS: 'invalid' },
  });
  try {
    const status = path.join(state, 'listener-status.json');
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      if (read(status)?.relays[relay] === 'EOSE') break;
      await wait(50);
    }
    const result = read(status);
    assert.equal(result?.pid, child.pid);
    assert.equal(result.pubkey_hex, pk);
    assert.equal(result.auto_ack, false);
    assert.equal(result.relays[relay], 'EOSE');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit');
    }
    server.close();
  }
});
