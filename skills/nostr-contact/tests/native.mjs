// Discovery only. No model prompts, account registration or external DMs.
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { root } from '../scripts/state.mjs';

const targets = process.argv.slice(2);
for (const host of targets.length ? targets : ['codex', 'claude']) {
  assert.ok(['codex', 'claude'].includes(host));
  const codex = host === 'codex';
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'nostr discovery '));
  const env = {
    PATH: process.env.PATH, HOME: cwd, CODEX_HOME: path.join(cwd, 'codex'),
    CLAUDE_CONFIG_DIR: path.join(cwd, 'claude'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
  let child;
  try {
    fs.mkdirSync(env.CODEX_HOME);
    execFileSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), host, cwd], { env, cwd });
    const args = codex ? ['app-server'] : ['--print', '--input-format', 'stream-json', '--output-format',
      'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', 'project'];
    child = spawn(host, args, { env, cwd, stdio: ['pipe', 'pipe', 'inherit'], timeout: 20000 });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const send = msg => child.stdin.write(JSON.stringify(msg) + '\n');
    async function request(msg) {
      send(msg);
      while (true) {
        const line = await lines.next();
        assert.ok(!line.done, host + ' exited before discovery');
        const data = JSON.parse(line.value);
        if (codex ? data.id === msg.id : data.type === 'control_response') return data;
      }
    }
    let found;
    if (codex) {
      const init = await request({ id: 1, method: 'initialize', params: { clientInfo: { name: 'nostr_check', version: '1.0' } } });
      assert.ok(init.result);
      send({ method: 'initialized' });
      const { result } = await request({ id: 2, method: 'skills/list', params: { cwds: [cwd], forceReload: true } });
      found = result.data.flatMap(d => d.skills).find(s => s.name === 'nostr-contact' && s.enabled &&
        fs.realpathSync(s.path) === fs.realpathSync(path.join(root, 'SKILL.md')));
    } else {
      const { response } = await request({ type: 'control_request', request_id: '1', request: { subtype: 'initialize' } });
      found = response.response.commands.find(c => c.name === 'nostr-contact' && c.description.includes('Nostr'));
    }
    assert.ok(found, 'Missing nostr-contact on ' + host);
    console.log(host + ' discovered nostr-contact');
  } finally {
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const finished = once(child, 'close');
      child.kill();
      await finished;
    }
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
