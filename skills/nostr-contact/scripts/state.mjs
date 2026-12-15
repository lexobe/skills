import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const root = fileURLToPath(new URL('../', import.meta.url));
export function options(strings = [], flags = [], args = process.argv.slice(2)) {
  const schema = Object.fromEntries(['state-dir', ...strings].map(k => [k, { type: 'string' }]));
  for (const k of ['json', ...flags]) schema[k] = { type: 'boolean' };
  try {
    const { values } = parseArgs({ options: schema, args });
    for (const v of Object.values(values)) if (typeof v === 'string' && !v.trim()) throw Error();
    return values;
  } catch {
    console.error('Invalid arguments. Check SKILL.md for supported flags. Never pass secret keys as arguments.');
    process.exit(2);
  }
}

export function paths(stateDir, env = process.env) {
  const selected = stateDir ?? env.NOSTR_STATE_DIR ?? path.join(root, '.nostr-node');
  if (!selected.trim()) throw Error('Empty state directory');
  const dir = path.resolve(selected);
  const file = (name, custom) => path.resolve(custom || path.join(dir, name));
  return {
    dir, keypair: file('keypair.json', env.NOSTR_KEYPAIR_PATH),
    inbox: file('inbox.jsonl', env.NOSTR_INBOX_PATH), seen: file('seen.json', env.NOSTR_SEEN_PATH),
    ack: file('ack-state.json', env.NOSTR_ACK_STATE_PATH),
    answered: file('inbox-answered.json', env.NOSTR_ANSWERED_PATH),
    state: file('state.json'), status: file('listener-status.json'), peers: file('peers.json'),
  };
}

export function ensureParent(file) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
}
export function read(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error('Cannot read state. Check ' + file);
  }
}
export function atomicWrite(file, text) {
  ensureParent(file);
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, text, { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}
export const save = (file, value) => atomicWrite(file, JSON.stringify(value, null, 2) + '\n');

export function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}

// A hard link publishes the PID atomically. A killed owner leaves a recoverable lock.
export function lock(file) {
  ensureParent(file);
  const tmp = file + '.' + randomUUID() + '.tmp';
  const value = JSON.stringify({ pid: process.pid, token: randomUUID() });
  fs.writeFileSync(tmp, value, { mode: 0o600, flag: 'wx' });
  try {
    try { fs.linkSync(tmp, file); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const owner = read(file);
      if (!owner?.pid || alive(owner.pid)) throw Error('Already running or busy: ' + file);
      fs.unlinkSync(file);
      fs.linkSync(tmp, file);
    }
  } finally { fs.unlinkSync(tmp); }
  function release() {
    process.off('exit', release);
    if (read(file)?.token === JSON.parse(value).token) fs.unlinkSync(file);
  }
  process.on('exit', release);
  return release;
}

export function records(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { throw Error('Unreadable inbox record in ' + file); }
  }).filter(r => [4, 1059].includes(r.kind) && r.ok === true && typeof r.text === 'string' && r.id && r.from);
}
export function answered(file) {
  const data = read(file, []);
  return Array.isArray(data) ? { answered: data, replies: {} } : { replies: {}, ...data };
}
export function mark(file, id, reply) {
  const release = lock(file + '.lock');
  try {
    const data = answered(file);
    if (!data.answered.includes(id)) data.answered.push(id);
    if (reply) data.replies[id] = reply;
    save(file, data);
  } finally { release(); }
}
