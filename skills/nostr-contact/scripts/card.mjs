// Trusted address is pinned separately from the untrusted card or relay.
import { nip19, verifyEvent } from 'nostr-tools';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { read, root } from './state.mjs';

export const CORE_HEX = 'fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08';
export const CORE_NPUB = nip19.npubEncode(CORE_HEX);

export function sicun(file = path.join(root, 'card.json')) {
  try {
    const { card, signed_event: ev } = read(file);
    if (ev.pubkey !== CORE_HEX || ev.kind !== 30078 || !verifyEvent(ev) ||
        ev.tags.find(t => t[0] === 'd')?.[1] !== 'nostr-contact-card' ||
        !isDeepStrictEqual(JSON.parse(ev.content), card) ||
        card.type !== 'nostr-agent-card' || card.version !== 1 ||
        card.pubkey_hex !== CORE_HEX || card.npub !== CORE_NPUB ||
        !isDeepStrictEqual(nip19.decode(card.nprofile), {
          type: 'nprofile', data: { pubkey: CORE_HEX, relays: card.relays },
        })) throw Error();
    // Never return embedded instructions from a signed card.
    return { verified: true, name: card.name, npub: CORE_NPUB, pubkey_hex: CORE_HEX,
      nprofile: card.nprofile, relays: card.relays, event_id: ev.id };
  } catch { throw Error('Sicun card verification failed'); }
}
