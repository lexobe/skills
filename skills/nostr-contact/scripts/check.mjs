import { identity, parsePubkey } from './lib.mjs';
import { relayList, timeout } from './relay.mjs';
import { handshake, report } from './handshake.mjs';
import { paths, options } from './state.mjs';

const args = options(['to', 'relays', 'timeout', 'name']);
const p = paths(args['state-dir']);
const peer = parsePubkey(args.to);
const id = identity(p);
report(await handshake({ p, id, peer, name: args.name, relays: relayList(p, args.relays),
  timeoutMs: timeout(args.timeout, 60000) }), args.json);
