// Create (or show) this node's Nostr identity.
// Usage: node scripts/keygen.mjs [--out ./keypair.json]
// Idempotent: if the file exists, prints its npub and changes nothing.
// v1 silently overwrote an existing keypair, orphaning the old npub.
// Prefer scripts/install.mjs, which also publishes a profile and verifies
// the channel to the core account.
import { arg, loadOrCreateKeypair } from './lib.mjs';

const outPath = arg('out', './keypair.json');
const id = loadOrCreateKeypair(outPath);
console.log(id.created ? 'created new account' : 'existing account kept (not overwritten)');
console.log('pubkey_hex:', id.pk);
console.log('npub:', id.npub);
console.log('saved to', outPath, '(600)');
console.log('Share only the npub. Keep the nsec secret.');
