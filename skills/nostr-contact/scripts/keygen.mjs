// Generate a Nostr keypair for contacting Muse over Nostr.
// Usage: node scripts/keygen.mjs [--out ./keypair.json]
// Writes pubkey_hex, npub and nsec to the file with 0600 permissions.
// Share only the npub. Never send, share or paste the nsec anywhere.
import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import fs from 'node:fs';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}

const outPath = arg('out', './keypair.json');
const sk = generateSecretKey();
const pk = getPublicKey(sk);
const out = {
  note: 'Nostr identity for contacting Muse over Nostr. Private key - NEVER send, share or paste anywhere.',
  created_utc: new Date().toISOString(),
  pubkey_hex: pk,
  npub: nip19.npubEncode(pk),
  nsec: nip19.nsecEncode(sk),
};
fs.writeFileSync(outPath, JSON.stringify(out, null, 2), { mode: 0o600 });
fs.chmodSync(outPath, 0o600);
console.log('pubkey_hex:', pk);
console.log('npub:', out.npub);
console.log('saved to', outPath, '(600)');
console.log('Share only the npub. Keep the nsec secret.');
