// Forward decrypted Nostr DMs from an inbox file to a Grok Bot webhook routine.
// One-shot: read new inbox lines, POST each allowlisted DM as JSON to the
// routine's webhook URL, advance the watermark. Run it on a schedule
// (e.g. every minute) or whenever the inbox grows.
//
// Config (env vars, or flags --webhook-url / --webhook-key / --allowlist /
// --inbox / --state):
//   NOSTR_WEBHOOK_URL        routine webhook URL (required)
//   NOSTR_WEBHOOK_KEY        routine Bearer key (required, a credential —
//                            never print it, never commit it)
//   NOSTR_FORWARD_ALLOWLIST  comma-separated sender pubkeys (hex) allowed
//                            to wake the Bot (REQUIRED — if unset, nothing
//                            is forwarded; fail-closed)
//   NOSTR_INBOX_PATH         inbox file (default ~/workspace/nostr/inbox.jsonl)
//   NOSTR_FORWARD_STATE      state file (default ~/workspace/nostr/forward-state.json)
//
// It only forwards decrypted DMs (ok !== false) from senders on the
// allowlist. It never forwards raw relay events. A POST that does not
// return 200 stops the run so the message is retried next time.
// Usage: node grok-bot/forwarder.mjs [--dry-run]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}
const dryRun = process.argv.includes('--dry-run');
const home = os.homedir();
const inboxPath = arg('inbox', process.env.NOSTR_INBOX_PATH || path.join(home, 'workspace/nostr/inbox.jsonl'));
const statePath = arg('state', process.env.NOSTR_FORWARD_STATE || path.join(home, 'workspace/nostr/forward-state.json'));
const webhookUrl = arg('webhook-url', process.env.NOSTR_WEBHOOK_URL || '');
const webhookKey = arg('webhook-key', process.env.NOSTR_WEBHOOK_KEY || '');
const allowRaw = arg('allowlist', process.env.NOSTR_FORWARD_ALLOWLIST || '');
const allowlist = new Set(allowRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));

if (!webhookUrl || !webhookKey) {
  console.error('set NOSTR_WEBHOOK_URL and NOSTR_WEBHOOK_KEY (or --webhook-url / --webhook-key)');
  process.exit(2);
}
if (allowlist.size === 0) {
  console.error('NOSTR_FORWARD_ALLOWLIST is empty — refusing to forward anything (fail-closed).');
  console.error('Set it to a comma-separated list of sender pubkeys (hex) that may wake the Bot.');
  process.exit(2);
}
if (!fs.existsSync(inboxPath)) { console.log(`inbox not found: ${inboxPath}`); process.exit(0); }

let state = { last_line: 0, forwarded: [] };
if (fs.existsSync(statePath)) {
  try { state = { last_line: 0, forwarded: [], ...JSON.parse(fs.readFileSync(statePath, 'utf8')) }; } catch {}
}
const forwarded = new Set(state.forwarded);
const lines = fs.readFileSync(inboxPath, 'utf8').split('\n').filter(Boolean);
const agent = process.env.HTTPS_PROXY || process.env.https_proxy
  ? new HttpsProxyAgent(process.env.HTTPS_PROXY || process.env.https_proxy)
  : undefined;

function postJson(url, key, body) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const data = Buffer.from(JSON.stringify(body), 'utf8');
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search,
      method: 'POST', agent,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': data.length,
        Authorization: `Bearer ${key}`,
      },
    }, (res) => {
      let out = '';
      res.on('data', (c) => { out += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: out.slice(0, 500) }));
    });
    req.on('error', (e) => resolve({ status: 0, body: e.message }));
    req.setTimeout(10000, () => { req.destroy(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

let lastLine = state.last_line || 0;
let sent = 0, skipped = 0, failed = 0;
for (let i = lastLine; i < lines.length; i++) {
  let e;
  try { e = JSON.parse(lines[i]); } catch { lastLine = i + 1; skipped++; continue; }
  if (e.ok === false || !e.id || !e.from || !allowlist.has(String(e.from).toLowerCase())) {
    lastLine = i + 1; skipped++; continue;
  }
  if (forwarded.has(e.id)) { lastLine = i + 1; skipped++; continue; }
  const body = {
    event_id: e.id,
    from: e.from,
    kind: e.kind || 4,
    relay: e.relay || '',
    received_at: e.received_at || '',
    text: e.text || '',
  };
  if (dryRun) {
    console.log(`[dry-run] would POST ${e.id.slice(0, 12)} from=${String(e.from).slice(0, 12)}`);
    lastLine = i + 1; sent++; continue;
  }
  const r = await postJson(webhookUrl, webhookKey, body);
  if (r.status === 200) {
    forwarded.add(e.id);
    lastLine = i + 1; sent++;
    console.log(`forwarded ${e.id.slice(0, 12)} from=${String(e.from).slice(0, 12)} (200)`);
  } else {
    console.error(`POST failed for ${e.id.slice(0, 12)}: HTTP ${r.status} ${r.body}`);
    failed++;
    break; // stop here; the watermark stays behind this line for retry
  }
}
if (!dryRun) {
  fs.writeFileSync(statePath, JSON.stringify({ last_line: lastLine, forwarded: [...forwarded] }, null, 2) + '\n', { mode: 0o600 });
} else {
  console.log(`[dry-run] state not written (would be watermark_line=${lastLine}/${lines.length})`);
}
console.log(`done: sent=${sent} skipped=${skipped} failed=${failed} watermark_line=${lastLine}/${lines.length}`);
process.exit(failed ? 1 : 0);
