// These inputs are public. Never supply the user's real state directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { nip19 } from 'nostr-tools';
import { root } from '../scripts/state.mjs';

const npub = 'npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g';
function workspace(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-public-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const state = path.join(cwd, 'private');
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'scripts/contact.mjs'), ...args], {
    cwd, encoding: 'utf8', timeout: 5000, env: {
      PATH: process.env.PATH, HOME: cwd, NOSTR_STATE_DIR: state, NOSTR_RELAYS: 'bogus',
      NOSTR_KEYPAIR_PATH: path.join(cwd, 'absent'), NOSTR_WEBHOOK_URL: 'not configured',
    },
  });
  return { cwd, run };
}

test('any reader can resolve Sicun offline without a key, registration or local state', t => {
  const { cwd, run } = workspace(t);
  const cli = run('--json');
  assert.equal(cli.status, 0, cli.stderr);
  const contact = JSON.parse(cli.stdout);
  assert.equal(contact.verified, true);
  assert.equal(contact.npub, npub);
  assert.equal(contact.pubkey_hex, nip19.decode(npub).data);
  assert.deepEqual(nip19.decode(contact.nprofile).data, { pubkey: contact.pubkey_hex, relays: contact.relays });
  assert.deepEqual(contact.relays, ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net']);
  assert.equal(contact.install, undefined);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test('modified public card and wrong trust anchor fail before routing', t => {
  const { cwd, run } = workspace(t);
  const file = path.join(cwd, 'card.json');
  const original = JSON.parse(fs.readFileSync(path.join(root, 'card.json')));
  for (const mutate of [
    c => { c.card.relays = ['wss://example.invalid']; },
    c => { c.signed_event.sig = '0'.repeat(128); },
    c => { c.signed_event.pubkey = '1'.repeat(64); },
  ]) {
    const value = structuredClone(original);
    mutate(value);
    fs.writeFileSync(file, JSON.stringify(value));
    const cli = run('--card', file);
    assert.equal(cli.status, 1);
    assert.equal(cli.stdout, '');
    assert.match(cli.stderr, /verification failed/i);
  }
});

test('all standalone contact instructions carry the same usable address', () => {
  for (const file of ['README.md', 'CARD.md', 'SKILL.md', 'PROTOCOL.md', 'REFERENCE.md',
    'ACCEPTANCE.md', 'grok-bot/SKILL-grok-bot.md', 'grok-bot/README.md']) {
    const doc = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(doc.includes(npub), file);
    for (const key of doc.match(/npub1[a-z0-9]{58}/g) || []) assert.equal(key, npub, file);
    for (const [, link] of doc.matchAll(/\]\(([^)]+)\)/g)) {
      if (!link.includes('://')) assert.ok(fs.existsSync(path.resolve(root, path.dirname(file), link.split('#')[0])), link);
    }
  }
});
