#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2] ?? 'all';
const drives = { demo: ['run', 'demo'], test: ['test'], native: ['run', 'test:native'] };
if (!['doctor', 'all', ...Object.keys(drives)].includes(mode)) {
  console.error('verify.mjs doctor|demo|test|native|all');
  process.exit(2);
}
const source = fileURLToPath(new URL('../../../skills/nostr-contact/', import.meta.url));
const proof = fs.mkdtempSync(path.join(os.tmpdir(), 'nostr-proof-'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nostr-drive-'));
const cwd = path.join(scratch, 'nostr-contact');
const env = {
  PATH: process.env.PATH, HOME: scratch, TMPDIR: scratch, NOSTR_STATE_DIR: path.join(scratch, 'state'),
  npm_config_update_notifier: 'false',
};
const report = { mode, started: new Date().toISOString(), node: process.version, scratch, files: {}, runs: [] };
function record() {
  fs.writeFileSync(path.join(proof, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
function drive(step, cmd, ...args) {
  console.log('$', cmd, ...args);
  const { status, signal, error, stdout, stderr } = spawnSync(cmd, args, { cwd, env, encoding: 'utf8' });
  for (const [stream, data] of Object.entries({ stdout, stderr })) {
    fs.writeFileSync(path.join(proof, step + '.' + stream), data || '');
    if (data) process[stream].write(data);
  }
  report.runs.push({ step, cmd, args, status, signal, error: error?.message });
  record();
  if (error) throw error;
  assert.equal(status, 0, step + ' failed');
  return stdout;
}

console.log('Evidence:', proof);
try {
  // Copy files from the public sample only. No recursive workspace copies or symlink traversal.
  const assets = [
    '.gitignore', 'LICENSE', 'package.json', 'package-lock.json', 'card.json', 'card-qr.svg', 'skill.yaml',
    'README.md', 'SKILL.md', 'CARD.md', 'PROTOCOL.md', 'REFERENCE.md', 'REQUIREMENTS.md', 'ACCEPTANCE.md', 'DECISIONS.md',
  ];
  for (const dir of ['', 'scripts', 'tests', 'grok-bot', 'ops', 'ops/hook']) {
    const from = path.join(source, dir);
    assert.ok(fs.lstatSync(from).isDirectory(), from);
    const target = path.join(cwd, dir);
    fs.mkdirSync(target);
    for (const file of fs.readdirSync(from, { withFileTypes: true })) {
      const include = dir ? /^[\w-][\w.-]*\.(md|mjs|sh)$/.test(file.name) : assets.includes(file.name);
      if (!file.isFile() || !include) continue;
      const data = fs.readFileSync(path.join(from, file.name));
      fs.writeFileSync(path.join(target, file.name), data);
      report.files[path.join(dir, file.name)] = createHash('sha256').update(data).digest('hex');
    }
  }
  drive('npm', 'npm', '--version');
  drive('ci', 'npm', 'ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund',
    '--cache', path.join(os.homedir(), '.npm'), '--logs-max=0');
  const status = JSON.parse(drive('status', 'node', 'scripts/status.mjs', '--json'));
  assert.equal(status.state_dir, env.NOSTR_STATE_DIR);
  assert.equal(status.core_card_verified, true);
  assert.equal(status.listener, 'offline');
  const contact = JSON.parse(drive('contact', 'node', 'scripts/contact.mjs', '--json'));
  assert.equal(contact.verified, true);
  assert.equal(contact.npub, 'npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g');
  assert.deepEqual(status.contact, contact);
  assert.ok(!fs.existsSync(env.NOSTR_STATE_DIR) && !fs.existsSync(path.join(cwd, '.nostr-node')));
  report.doctor = 'verified public contact, no local identity created';
  for (const [step, args] of Object.entries(drives)) {
    if (mode !== 'all' && mode !== step) continue;
    const out = drive(step, 'npm', ...args);
    if (step === 'native') {
      for (const host of ['codex', 'claude']) assert.ok(out.includes(host + ' discovered nostr-contact'));
    } else {
      const counts = Object.fromEntries([...out.matchAll(/\b(tests|pass|fail|cancelled|skipped|todo) (\d+)\b/g)]
        .map(([, key, count]) => [key, Number(count)]));
      report.runs.at(-1).counts = counts;
      assert.ok(counts.pass > 0 && counts.tests === counts.pass, step + ' did not exercise every test');
      for (const key of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(counts[key], 0, step + ': ' + key);
    }
  }
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error.message;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
  report.cleaned = !fs.existsSync(scratch);
  record();
  assert.ok(report.cleaned && fs.statSync(path.join(proof, 'report.json')).size);
  console.log('Scratch removed. Evidence:', proof);
}
