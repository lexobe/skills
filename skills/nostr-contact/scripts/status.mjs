import { nip19 } from 'nostr-tools';
import { isDeepStrictEqual } from 'node:util';
import { identity } from './lib.mjs';
import { relayList } from './relay.mjs';
import { alive, answered, options, paths, read, records } from './state.mjs';
import { sicun } from './card.mjs';
import fs from 'node:fs';

const args = options([]);
const p = paths(args['state-dir']);
const live = read(p.status);
const id = fs.existsSync(p.keypair) || live || read(p.state) ? identity(p) : null;
const age = Date.now() - Date.parse(live?.updated_at);
const running = !!live && live.pubkey_hex === id?.pk && alive(live.pid) &&
  age >= 0 && age < 45000;
const ready = running && Object.values(live.relays).includes('EOSE');
const handled = new Set(answered(p.answered).answered);
let contact;
try { contact = sicun(); } catch { /* Local status remains useful when the public card is invalid. */ }
const relays = relayList(p);
const listening = running ? Object.keys(live.relays) : [];
const inbox = records(p.inbox);
console.log(JSON.stringify({
  state_dir: p.dir, npub: id?.npub, pubkey_hex: id?.pk,
  nprofile: id && nip19.nprofileEncode({ pubkey: id.pk, relays: listening.length ? listening : relays }),
  core_card_verified: !!contact, contact, relays, listener: ready ? 'ready' : running ? 'connecting' : 'offline',
  relay_mismatch: running && !isDeepStrictEqual([...listening].sort(), [...relays].sort()),
  subscription: running ? live : undefined,
  unread: inbox.filter(r => !r.protocol && !handled.has(r.id)).length,
  protocol_records: inbox.filter(r => r.protocol).length,
  last_checks: read(p.peers, {}),
  next: !id ? 'node scripts/keygen.mjs' : !running ? 'node scripts/listener.mjs' :
    !ready ? 'Check relay status and network' : 'node ops/inbox-triage.mjs list',
}, null, args.json ? 0 : 2));
if (!contact) process.exitCode = 1;
