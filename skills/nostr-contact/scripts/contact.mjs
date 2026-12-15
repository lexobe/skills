// Offline only. Do not load any node identity, mailbox or relay configuration.
import { sicun } from './card.mjs';
import { options } from './state.mjs';

const args = options(['card']);
try {
  console.log(JSON.stringify(sicun(args.card), null, args.json ? 0 : 2));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
