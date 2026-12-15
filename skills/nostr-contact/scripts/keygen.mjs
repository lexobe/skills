import { identity, loadOrCreateKeypair } from './lib.mjs';
import { paths, options } from './state.mjs';

const args = options(['out']);
const p = paths(args['state-dir']);
const keypair = args.out || p.keypair;
const { created, npub, pk } = args.out ? loadOrCreateKeypair(keypair) : identity(p, true);
console.log(JSON.stringify({ created, npub, pubkey_hex: pk, keypair }, null, args.json ? 0 : 2));
