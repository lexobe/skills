// Link the existing, dependency-installed skill into a selected native scope.
// This does not copy state or create accounts. Both links run the same code.
import fs from 'node:fs';
import path from 'node:path';
import { root } from './state.mjs';

const [platform, scope, ...rest] = process.argv.slice(2);
const host = { codex: '.agents', claude: '.claude' }[platform];
if (typeof host !== 'string' || !scope || rest.length) {
  console.error('Usage: node scripts/platform.mjs codex|claude PROJECT_OR_HOME');
  process.exit(2);
}
const source = fs.realpathSync(root);
const target = path.resolve(scope, host, 'skills', 'nostr-contact');
fs.mkdirSync(path.dirname(target), { recursive: true });
const existing = fs.lstatSync(target, { throwIfNoEntry: false });
if (!existing) fs.symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
else if (fs.realpathSync(target) !== source) throw Error('Another skill already exists at ' + target);
console.log(JSON.stringify({ platform, target, source }));
