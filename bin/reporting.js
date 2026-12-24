'use strict';

// This gate belongs to Alektor. The recorder never runs in the CLI, MCP
// server, broker or desktop worker, where it could see real exceptions.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const file = path.join(os.homedir(), '.alektor', 'config.json');
const categories = new Set(['UncaughtException', 'UnhandledRejection', 'AlertDeliveryError', 'SensorStartError']);

function options(endpoint, key) {
  // Vigla expects a bare origin and a 32-byte public key in base64url.
  // Check literal HTTP hosts before URL normalizes e.g. 127.1 to 127.0.0.1.
  if (typeof key !== 'string' || !/^[-\w]{43}$/.test(key) ||
      typeof endpoint !== 'string' || endpoint.length > 2048 ||
      !/^(?:https:\/\/[^\s\\/?#@]+|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)\/?$/i.test(endpoint)) return;
  try {
    const url = new URL(endpoint);
    if (url.origin.length <= 2048) return { enabled: true, endpoint: url.origin, key };
  } catch {}
}

function configured() {
  try {
    const entry = require('./settings').json(file).vigla;
    if (entry?.enabled === true) return options(entry.endpoint, entry.key);
  } catch {} // No consent on unreadable or damaged settings.
}

function status() {
  return 'Vigla crash reporting is ' + (configured() ? 'on.' : 'off.');
}

function configure(action, flags) {
  const { read, patch, atomic, lockSettings } = require('./settings');
  let value;
  if (action === 'on') {
    value = options(flags.endpoint, flags.key);
    if (!value) throw new Error('Use an HTTPS collector origin and a 43-character public Vigla ingest key.');
  } else if (action !== 'off') throw new Error('Usage: alektor vigla on|off|status');
  const unlock = lockSettings(false);
  try {
    const before = fs.existsSync(file) ? read(file) : null;
    if (!value && before === null) return;
    const text = patch(before ?? '{}\n', file, ['vigla'], value);
    atomic(file, text, before, true);
  } finally { unlock(); }
}

// Bound repeated failures even when the sensor keeps retrying. Re-read consent
// on each failure so an already running broker or MCP server respects "off".
const counts = new Map();
function report(name) {
  try {
    if (!categories.has(name) || !configured()) return;
    const count = counts.get(name) || 0;
    if (count >= 3) return;
    counts.set(name, count + 1);
    // No application environment, preloads, error object or user input. DNS
    // resolution in Node can keep a process alive even with unref'd sockets.
    // Start in the user's own folder, never in the caller's: Windows can't
    // remove or rename a folder while a live process has it as its directory.
    const home = os.homedir();
    const child = spawn(process.execPath, [__filename, name], {
      cwd: home, stdio: 'ignore', detached: true, windowsHide: true,
      env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot },
    });
    child.on('error', () => {});
    child.unref();
  } catch {}
}

function watch() {
  // The monitor leaves Node's normal stderr and exit behaviour intact,
  // including fatal rejections. Never become the sole rejection listener.
  process.on('uncaughtExceptionMonitor', (_, origin) =>
    report(origin === 'unhandledRejection' ? 'UnhandledRejection' : 'UncaughtException'));
  if (!configured()) return;
  const event = 'unhandledRejection';
  const rejected = () => report('UnhandledRejection');
  if (process.listenerCount(event)) process.on(event, rejected);
  process.on('newListener', (name, fn) => {
    if (name === event && fn !== rejected && !process.listeners(event).includes(rejected)) process.on(event, rejected);
  });
  process.on('removeListener', name => {
    if (name === event && process.listeners(event).every(fn => fn === rejected)) process.off(event, rejected);
  });
}

async function record(name) {
  if (!categories.has(name) || !configured()) return;
  const Vigla = await import('./vigla-node.mjs');
  const config = configured();
  if (!config) return;
  // This process is already the detached sender. Disable before Vigla's
  // exit hook to prevent a second delivery via its separate crash.js helper.
  process.once('exit', Vigla.disable);
  process.once('uncaughtExceptionMonitor', Vigla.disable);
  Vigla.init({ endpoint: config.endpoint, key: config.key, release: require('./alektor').VERSION,
    env: 'production', heartbeat: false });
  // A plain object has no stack, message, cause or source paths.
  Vigla.capture({ name });
}

if (require.main === module) {
  // Give the unreferenced send a bounded window, shorter than the first retry.
  setTimeout(() => process.exit(0), 1000);
  record(process.argv[2]).catch(() => {});
}

module.exports = { configure, status, report, watch };
