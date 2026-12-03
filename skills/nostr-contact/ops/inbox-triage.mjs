// Inbox triage: list unread Nostr DMs and mark them answered.
// The inbox file (inbox.jsonl) is append-only and is NEVER modified here.
// Answered state is a JSON array of event ids, kept in a separate file.
//
// Usage:
//   node ops/inbox-triage.mjs list [--inbox <path>] [--state <path>]
//   node ops/inbox-triage.mjs mark <event-id> [--inbox <path>] [--state <path>]
//
// Defaults (override with flags or env):
//   inbox: $NOSTR_INBOX_PATH or ~/workspace/nostr/inbox.jsonl
//   state: $NOSTR_ANSWERED_PATH or ~/workspace/nostr/inbox-answered.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}
const home = os.homedir();
const inboxPath = arg('inbox', process.env.NOSTR_INBOX_PATH || path.join(home, 'workspace/nostr/inbox.jsonl'));
const statePath = arg('state', process.env.NOSTR_ANSWERED_PATH || path.join(home, 'workspace/nostr/inbox-answered.json'));
const cmd = process.argv[2];

function readInbox() {
  if (!fs.existsSync(inboxPath)) return [];
  return fs.readFileSync(inboxPath, 'utf8').split('\n').filter(Boolean).map((line, i) => {
    try { return { index: i + 1, ...JSON.parse(line) }; }
    catch { return { index: i + 1, raw: line }; }
  });
}
function readAnswered() {
  if (!fs.existsSync(statePath)) return new Set();
  try {
    const v = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return new Set(Array.isArray(v) ? v : v.answered || []);
  } catch { return new Set(); }
}
function writeAnswered(set) {
  fs.writeFileSync(statePath, JSON.stringify([...set].sort(), null, 2) + '\n', { mode: 0o600 });
}
function short(s, n = 120) {
  if (typeof s !== 'string') return '';
  return s.length > n ? s.slice(0, n) + '…' : s;
}

if (cmd === 'list') {
  const entries = readInbox();
  const answered = readAnswered();
  const unread = entries.filter((e) => e.id && !answered.has(e.id));
  for (const e of unread) {
    const from = (e.from || '?').slice(0, 12);
    const id = (e.id || '?').slice(0, 12);
    const when = e.received_at || e.created_at || '?';
    const body = e.ok === false ? `(decrypt failed: ${e.error || '?'})` : short(e.text || '');
    console.log(`#${e.index} ${id} from=${from} at=${when} ok=${e.ok !== false} ${body}`);
  }
  console.log(`total=${entries.length} answered=${answered.size} unread=${unread.length}`);
  process.exit(0);
}

if (cmd === 'mark') {
  const id = process.argv[3];
  if (!id) { console.error('usage: node ops/inbox-triage.mjs mark <event-id>'); process.exit(2); }
  const entries = readInbox();
  if (!entries.some((e) => e.id === id)) {
    console.error(`event id not in inbox: ${id}`);
    process.exit(1);
  }
  const answered = readAnswered();
  if (answered.has(id)) { console.log(`already marked answered: ${id}`); process.exit(0); }
  answered.add(id);
  writeAnswered(answered);
  console.log(`marked answered: ${id} (state: ${statePath})`);
  process.exit(0);
}

console.error('usage: node ops/inbox-triage.mjs <list|mark> [...]');
process.exit(2);
