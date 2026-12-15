import { answered, mark, options, paths, records } from '../scripts/state.mjs';

const [command, ...args] = process.argv.slice(2);
const id = ['mark', 'show'].includes(command) ? args.shift() : undefined;
const opt = options(['inbox', 'state'], ['protocol'], args);
const p = paths(opt['state-dir']);
const all = records(opt.inbox || p.inbox);
const file = opt.state || p.answered;
const state = answered(file);
const done = new Set(state.answered);
if (command === 'list') {
  const unread = all.filter(r => !done.has(r.id) && (opt.protocol || !r.protocol));
  console.log(JSON.stringify({ total: all.length, unread: unread.length, messages: unread }, null, opt.json ? 0 : 2));
} else if (command === 'mark' || command === 'show') {
  const message = all.find(r => r.id === id);
  if (!message) throw Error('Use a full event ID from list');
  if (command === 'mark') mark(file, id);
  console.log(JSON.stringify({ id, answered: command === 'mark' || done.has(id),
    reply_event_id: state.replies[id], message: command === 'show' ? message : undefined }));
} else {
  console.error('Usage: node ops/inbox-triage.mjs list | show ID | mark ID');
  process.exitCode = 2;
}
