// Polling wake-up for agent platforms WITHOUT an event entry point.
// (Platforms WITH one — a webhook routine, a hook system — should use
// the listener's event mode instead: NOSTR_WEBHOOK_URL, see listener.mjs.
// Polling is the fallback, not the design: the relay already pushes to
// the listener; this only bridges listener -> agent where no event
// channel exists.)
//
// Watches inbox.jsonl; each new record is printed as one JSON line and,
// optionally, POSTed to --webhook or handed to --exec (record JSON on
// stdin). Watermark persists next to the inbox so restarts don't replay.
//
// Usage:
//   node scripts/watch.mjs [--inbox ./inbox.jsonl] [--interval 5]
//     [--webhook https://...] [--token <bearer>] [--exec "cmd args"]
//     [--once]
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { arg, hasFlag } from './lib.mjs';

const INBOX = arg('inbox', process.env.NOSTR_INBOX_PATH || './inbox.jsonl');
const INTERVAL = Math.max(1, Number(arg('interval', '5'))) * 1000;
const WEBHOOK = arg('webhook', '');
const TOKEN = arg('token', '');
const EXEC = arg('exec', '');
const WM_PATH = INBOX + '.watch-watermark';

let offset = 0;
try { offset = Number(fs.readFileSync(WM_PATH, 'utf8')) || 0; } catch {}
if (!fs.existsSync(INBOX)) fs.writeFileSync(INBOX, '');
if (offset > fs.statSync(INBOX).size) offset = 0; // inbox rotated

async function deliver(rec) {
  console.log(JSON.stringify(rec));
  if (WEBHOOK) {
    try {
      const res = await fetch(WEBHOOK, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
          ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
        body: JSON.stringify({ type: 'nostr-dm', record: rec }),
        signal: AbortSignal.timeout(10000),
      });
      console.error('watch: webhook POST', res.status, 'for', String(rec.id).slice(0, 12));
    } catch (e) { console.error('watch: webhook failed:', e.message); }
  }
  if (EXEC) {
    const child = spawn(EXEC, { shell: true, stdio: ['pipe', 'inherit', 'inherit'] });
    child.stdin.end(JSON.stringify(rec));
  }
}

async function poll() {
  const size = fs.statSync(INBOX).size;
  if (size < offset) offset = 0;
  if (size === offset) return;
  const fd = fs.openSync(INBOX, 'r');
  const buf = Buffer.alloc(size - offset);
  fs.readSync(fd, buf, 0, buf.length, offset);
  fs.closeSync(fd);
  const text = buf.toString('utf8');
  const lastNl = text.lastIndexOf('\n');
  if (lastNl < 0) return; // partial line, wait for the rest
  offset += Buffer.byteLength(text.slice(0, lastNl + 1));
  fs.writeFileSync(WM_PATH, String(offset));
  for (const line of text.slice(0, lastNl).split('\n')) {
    if (!line.trim()) continue;
    try { await deliver(JSON.parse(line)); }
    catch { console.error('watch: unparseable inbox line skipped'); }
  }
}

await poll();
if (!hasFlag('once')) {
  console.error(`watch: polling ${INBOX} every ${INTERVAL / 1000}s (event mode preferred where available)`);
  setInterval(() => poll().catch((e) => console.error('watch:', e.message)), INTERVAL);
}
