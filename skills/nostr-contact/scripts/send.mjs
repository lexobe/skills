import fs from 'node:fs';
import { buildDm, identity, parsePubkey, publishEvent } from './lib.mjs';
import { relayList, timeout } from './relay.mjs';
import { answered, lock, mark, options, paths, records } from './state.mjs';

const args = options(['to', 'reply-to', 'keyfile', 'message', 'relays', 'timeout'], ['stdin', 'gift']);
const p = paths(args['state-dir']);
const reply = args['reply-to'];
if (!!reply === !!args.to || !!args.message === !!args.stdin) {
  console.error('Choose --to ADDRESS or --reply-to ID, and --message TEXT or --stdin');
  process.exit(2);
}
const message = args.stdin ? fs.readFileSync(0, 'utf8') : args.message;
if (!message.trim()) throw Error('Empty message');
const { pk, sk, npub } = identity({ ...p, keypair: args.keyfile || p.keypair });
let to, gift = args.gift;
if (reply) {
  if (!/^[a-f0-9]{64}$/.test(reply)) throw Error('Use full event ID');
  lock(p.answered + '.' + reply + '.lock');
  const rec = records(p.inbox).find(r => r.id === reply);
  if (!rec || rec.to !== pk) throw Error('No matching verified message for this identity');
  if (answered(p.answered).answered.includes(reply)) throw Error('Already handled. No new message sent.');
  to = parsePubkey(rec.from);
  gift ||= rec.kind === 1059;
} else to = parsePubkey(args.to);
const relays = relayList(p, args.relays);
const ev = await buildDm(sk, to, message, { gift });
const attempted_at = new Date().toISOString();
const results = await publishEvent(ev, relays, sk, { timeoutMs: timeout(args.timeout) });
const accepted = results.some(r => r.ok);
console.log(JSON.stringify({ npub, attempted_at, event_id: ev.id, from: pk, to, kind: ev.kind, reply_to: reply,
  relay_accepted: accepted, results }, null, args.json ? 0 : 2));
if (!accepted) process.exitCode = 1;
else if (reply) mark(p.answered, reply, ev.id);
