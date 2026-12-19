'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { read, save, json, record, digest, atomic } = require('./settings');
const { home } = require('./alerts.cjs');
const script = path.join(home, 'alektor.js');
const ps = value => "'" + value.replaceAll("'", "''") + "'";
const sh = value => "'" + value.replaceAll("'", "'\\''") + "'";

// Copilot's permissionRequest can precede auto-approval. Only react to an
// actual interactive notification, never return a tool decision to the host.
function copilotFile() {
  const command = {
    type: 'command', timeoutSec: 5,
    powershell: '& ' + ps(process.execPath) + ' ' + ps(script) + ' hook copilot',
    bash: sh(process.execPath) + ' ' + sh(script) + ' hook copilot',
  };
  return JSON.stringify({ version: 1, hooks: {
    agentStop: [command],
    notification: [{ ...command, matcher: 'permission_prompt|elicitation_dialog' }],
  } }, null, 2) + '\n';
}

// These two self-contained entry points are installed in the hosts' plugin
// directories. Only two fixed event names cross the process boundary.
async function openCodePlugin() {
  const running = new Set();
  return { event: async ({ event: { type, properties: p } }) => {
    const id = p?.sessionID;
    if (!id) return;
    if (type === 'session.status' && p.status?.type === 'busy') running.add(id);
    if (type === 'session.error' || type === 'session.deleted') running.delete(id);
    if (type === 'session.idle' && running.delete(id)) signal('done');
    if (['permission.asked', 'permission.updated', 'question.asked'].includes(type)) signal('approval');
  } };
}

function ampPlugin(amp) {
  const subscriptions = new Map();
  amp.on('agent.start', (event, ctx) => {
    const id = event.thread.id;
    subscriptions.get(id)?.unsubscribe();
    let waiting = false;
    const sub = ctx.thread.state?.subscribe(state => {
      if (state === 'awaiting-approval' && !waiting) signal('approval');
      waiting = state === 'awaiting-approval';
    });
    if (sub) subscriptions.set(id, sub);
  });
  amp.on('agent.end', event => {
    const id = event.thread.id;
    subscriptions.get(id)?.unsubscribe();
    subscriptions.delete(id);
    if (event.status === 'done') signal('done');
  });
}

function plugin(kind) {
  const args = JSON.stringify([script, 'hook', kind]);
  const entry = kind === 'amp' ? 'export default ' + ampPlugin : 'export const Alektor = ' + openCodePlugin;
  return [
    '// Alektor notification adapter. Managed by Alektor.',
    "import { spawn } from 'node:child_process';",
    'function signal(event) {',
    '  try {',
    '    const child = spawn(' + JSON.stringify(process.execPath) + ', [...' + args + ', event],',
    "      { stdio: 'ignore', windowsHide: true, detached: true });",
    "    child.on('error', () => {});",
    '    child.unref();',
    '  } catch {}',
    '}',
    entry, '',
  ].join('\n');
}

function aiderBlock() {
  // Aider runs this string via the platform shell. No task arguments.
  const quote = process.platform === 'win32' ? value => {
    if (/["%!\r\n]/.test(value)) throw Error('Unsupported path for cmd.exe');
    return '"' + value + '"';
  } : sh;
  const command = quote(process.execPath) + ' ' + quote(script) + ' hook aider';
  return '# alektor begin\nnotifications: true\nnotifications-command: ' + JSON.stringify(command) + '\n# alektor end\n';
}

function contents(kind) {
  if (kind === 'aider') return aiderBlock();
  return kind === 'copilot' ? copilotFile() : plugin(kind);
}

function installed({ kind, file }) {
  const raw = read(file);
  return kind === 'aider' ? raw.includes(aiderBlock()) : raw === contents(kind);
}

function install(adapter) {
  const { kind, file } = adapter;
  const raw = fs.existsSync(file) ? read(file) : null;
  const state = json(record(file));
  let text = contents(kind);
  if (kind === 'aider' && raw !== null) {
    if (state.installed && raw.includes(text)) return;
    // Only append to a simple mapping. Preserve overrides, aliases and
    // complex YAML documents intact instead of reserializing user settings.
    if (/notifications|^(\s*[{[&*!%]|---|\.\.\.|# alektor begin)/im.test(raw))
      throw Error('Existing Aider settings kept');
    text = raw + (!raw || raw.endsWith('\n') ? '' : '\n') + text;
  } else if (raw !== null && state.installed !== digest(raw)) {
    throw Error('Existing adapter kept');
  }
  save(file, text, raw);
  if (!installed(adapter)) throw Error('Adapter verification failed');
}

function remove({ kind, file }) {
  const state = json(record(file));
  if (!state.installed || !fs.existsSync(file)) return;
  const raw = read(file);
  const same = state.installed === digest(raw) && !state.edited;
  if (same && state.created) fs.unlinkSync(file);
  else if (kind === 'aider') {
    const backup = file + '.alektor-backup';
    const original = same && fs.existsSync(backup) ? read(backup) : undefined;
    if (original !== undefined && digest(original) === state.original) atomic(file, original, raw);
    else if (raw.includes(aiderBlock())) atomic(file, raw.replace(aiderBlock(), ''), raw);
    else throw Error('Edited notification settings kept');
  } else throw Error('Edited adapter kept');
  fs.rmSync(record(file), { force: true });
  return file;
}

function classify(kind, input, event) {
  if (kind === 'aider') return 'approval'; // Aider's single bell means ready for input.
  if (kind === 'amp' || kind === 'opencode') return ['done', 'approval'].includes(event) ? event : undefined;
  if (kind === 'copilot') {
    if (['permission_prompt', 'elicitation_dialog'].includes(input.notification_type)) return 'approval';
    if ((input.stopReason || input.stop_reason) === 'end_turn' || input.hook_event_name === 'Stop') return 'done';
  }
  if (kind === 'qwen') {
    if (input.hook_event_name === 'Stop') return 'done';
    if (input.hook_event_name === 'PermissionRequest') return 'approval';
  }
}

// The Codex desktop app names a new conversation with a hidden turn of its own
// and reports the end of that turn like any other. The hidden turn is not saved
// as a conversation and its answer is the title, as data. Anything less certain
// is a real turn: when the folder of saved conversations cannot answer, alert.
function codexTitleTurn(input, now = Date.now()) {
  const id = input?.['thread-id'];
  if (input?.client !== 'Codex Desktop' || typeof id !== 'string' || !/^[0-9a-f-]{16,64}$/i.test(id)) return false;
  let answer;
  try { answer = JSON.parse(input['last-assistant-message']); } catch { return false; }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) ||
      Object.keys(answer).sort().join() !== 'description,title') return false;
  const root = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  let others = 0;
  for (const back of [0, 1]) {
    const day = new Date(now - back * 86400000);
    const two = value => String(value).padStart(2, '0');
    let names;
    try { names = fs.readdirSync(path.join(root, String(day.getFullYear()), two(day.getMonth() + 1), two(day.getDate()))); }
    catch { continue; }
    if (names.some(name => name.endsWith('-' + id + '.jsonl'))) return false;
    others += names.filter(name => /^rollout-.*\.jsonl$/.test(name)).length;
  }
  // Only a folder that holds the saved conversations can say that this one is not saved.
  return others > 0;
}

module.exports = { install, remove, installed, classify, codexTitleTurn };
