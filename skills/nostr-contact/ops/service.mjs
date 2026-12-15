// Service managers start this file in "run" mode. Keep private settings out
// of both the service definition and the process arguments.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { atomicWrite, paths, read } from '../scripts/state.mjs';

const env = process.env;
const script = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(script));
const { dir, status } = paths();
const config = path.join(dir, 'nostr-service.json');
const params = [
  'NOSTR_KEYPAIR_PATH', 'NOSTR_INBOX_PATH', 'NOSTR_SEEN_PATH', 'NOSTR_ACK_STATE_PATH',
  'NOSTR_AUTO_ACK', 'NOSTR_SUBSCRIPTION_ID', 'NOSTR_RELAYS', 'NOSTR_WEBHOOK_URL',
  'NOSTR_WEBHOOK_TOKEN', 'NOSTR_WEBHOOK_ALLOWLIST', 'NOSTR_WEBHOOK_KEY', 'NOSTR_FORWARD_ALLOWLIST', 'NOSTR_FORWARD_STATE',
  'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy',
];

function settings() {
  const opts = { NOSTR_STATE_DIR: dir };
  for (const key of params) {
    if (key in env) opts[key] = env[key] && /(_PATH|_STATE)$/.test(key) ? path.resolve(env[key]) : env[key];
  }
  return { log: path.resolve(env.NOSTR_LOG_PATH || path.join(dir, 'listener.log')), opts };
}

function readConfig(file) {
  const meta = fs.lstatSync(file);
  if (!meta.isFile() || meta.uid !== process.getuid() || (meta.mode & 0o077)) {
    throw new Error('service configuration must be a private file owned by this account');
  }
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('cannot read service configuration'); }
}

async function run(file) {
  const { opts } = readConfig(file);
  for (const key of params) delete env[key];
  Object.assign(env, opts);
  process.argv = [process.execPath, path.join(root, 'scripts/listener.mjs')];
  await import('../scripts/listener.mjs');
}

function render(launchd, user, service, log) {
  const args = [process.execPath, script, 'run', config];
  if ([...args, log].some(s => /[\x00-\x1f]/.test(s))) throw new Error('invalid service path');
  if (launchd) {
    const xml = s => '<string>' + s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</string>';
    return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key>${xml(service)}
<key>ProgramArguments</key><array>${args.map(xml).join('')}</array>
<key>WorkingDirectory</key>${xml(root)}
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key>${xml(log)}
<key>StandardErrorPath</key>${xml(log)}
</dict></plist>
`;
  }

  const literal = s => s.replaceAll('%', '%%');
  const quote = s => JSON.stringify(literal(s).replaceAll('$', '$$$$'));
  return `[Unit]
Description=Nostr contact listener
After=network.target

[Service]
Type=simple
WorkingDirectory=${literal(root)}
ExecStart=${args.map(quote).join(' ')}
Restart=always
RestartSec=10
UMask=0077
StandardOutput=append:${literal(log)}
StandardError=append:${literal(log)}

[Install]
WantedBy=${user ? 'default' : 'multi-user'}.target
`;
}

async function manage(action, flags) {
  const launchd = flags.includes('--launchd') || (!flags.includes('--systemd') && process.platform === 'darwin');
  const user = flags.includes('--user') || process.getuid() !== 0;
  if (!['install', 'check'].includes(action) || flags.some(f => !['--launchd', '--systemd', '--user'].includes(f)) ||
      (flags.includes('--launchd') && flags.includes('--systemd'))) throw new Error('expected [--launchd | --systemd] [--user]');
  const service = env.NOSTR_SERVICE || (launchd ? 'org.nostr-contact.listener' : 'nostr-listener.service');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(service) || (!launchd && !service.endsWith('.service'))) throw new Error('invalid service name');
  const folder = launchd ? path.join(os.homedir(), 'Library/LaunchAgents') :
    user ? path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd/user') : '/etc/systemd/system';
  const unit = path.join(folder, launchd ? service + '.plist' : service);
  const desired = action === 'install' ? settings() : null;
  if (env.NOSTR_UNIT_OUT) {
    if (!desired) throw new Error('preview is available for install only');
    fs.writeFileSync(env.NOSTR_UNIT_OUT, render(launchd, user, service, desired.log), { flag: 'wx', mode: 0o600 });
    console.log('preview only, no service installed');
    return;
  }

  const domain = 'gui/' + process.getuid();
  const target = domain + '/' + service;
  const ctl = (args, probe = false) => {
    const result = spawnSync(launchd ? 'launchctl' : 'systemctl', [
      ...(!launchd && user ? ['--user'] : []), ...args,
    ], { encoding: 'utf8', timeout: 30000 });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      if (probe) return '';
      throw new Error('service manager failed: ' + args.join(' ') + ' ' + result.stderr.trim());
    }
    return result.stdout;
  };
  function healthy(since = 0) {
    const pid = launchd
      ? Number(ctl(['print', target], true).match(/^\s*pid = (\d+)\s*$/m)?.[1])
      : Number(ctl(['show', service, '-p', 'MainPID', '--value'], true));
    if (!pid) return false;
    const state = read(status);
    if (state?.pid !== pid) return false;
    const time = Date.parse(state.updated_at);
    const age = Date.now() - time;
    return time >= since && age >= 0 && age < 45000 && Object.values(state.relays || {}).includes('EOSE');
  }

  const missing = !fs.existsSync(unit);
  if (!desired && !missing && healthy()) {
    console.log('listener service running, relay caught up');
    return;
  }
  const start = Date.now();
  if (!desired && missing && env.NOSTR_INSTALL_SCRIPT) {
    const result = spawnSync('bash', [env.NOSTR_INSTALL_SCRIPT], { stdio: 'inherit' });
    if (result.status !== 0 || !healthy(start)) throw new Error('custom installer did not restore the service');
    console.log('custom installer restored the service, relay caught up');
    return;
  }
  const { log, opts } = desired || readConfig(config);
  fs.accessSync(opts.NOSTR_KEYPAIR_PATH || path.join(dir, 'keypair.json'), fs.constants.R_OK);
  const unitBody = render(launchd, user, service, log);
  if (desired) atomicWrite(config, JSON.stringify(desired) + '\n');
  if (missing || desired) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    atomicWrite(unit, unitBody);
  }

  if (launchd) {
    if (ctl(['print', target], true)) ctl(['bootout', target]);
    ctl(['bootstrap', domain, unit]);
  } else {
    if (missing || desired) {
      ctl(['daemon-reload']);
      ctl(['enable', service]);
    }
    ctl(['restart', service]);
  }

  // Only accept relay evidence from this start, not a previous run.
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    if (healthy(start)) {
      console.log('listener service running, relay caught up');
      return;
    }
  }
  throw new Error('service started but no confirmed recovery within 15s, check ' + log);
}

try {
  process.umask(0o077);
  if (process.argv[2] === 'run') await run(process.argv[3]);
  else await manage(process.argv[2], process.argv.slice(3));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
