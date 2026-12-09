#!/usr/bin/env node
/*
 * alektor — wake the human when the AI agent is done or needs approval.
 *
 * Zero dependencies. Node 18+. Windows, macOS, Linux.
 *   - Sound: a short "tik-tik-tik" (N beeps) on the computer
 *   - Phone: push notification with vibration via ntfy (free, open source)
 *   - Hooks for Claude Code and OpenAI Codex (automatic, no prompt needed)
 *   - MCP server with a `notify_user` tool for any MCP-capable agent
 *
 * License: MIT
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const VERSION = '1.0.0';
const HOME_DIR = path.join(os.homedir(), '.alektor');
const CONFIG_FILE = path.join(HOME_DIR, 'config.json');
const SESSIONS_DIR = path.join(HOME_DIR, 'sessions');
const INSTALLED_SCRIPT = path.join(HOME_DIR, 'alektor.js');

// ---------------------------------------------------------------- texts
const TEXTS = {
  en: {
    doneTitle: 'Agent finished',
    doneMsg: 'Your AI agent has finished the task.',
    approvalTitle: 'Agent needs you',
    approvalMsg: 'Your AI agent is waiting for your approval.',
    infoTitle: 'Agent message',
    testTitle: 'alektor test',
    testMsg: 'If you hear beeps / feel a vibration, it works!',
    took: 'took',
  },
  el: {
    doneTitle: 'Ο agent τελείωσε',
    doneMsg: 'Ο AI agent ολοκλήρωσε την εργασία.',
    approvalTitle: 'Ο agent σε χρειάζεται',
    approvalMsg: 'Ο AI agent περιμένει την έγκρισή σου.',
    infoTitle: 'Μήνυμα από τον agent',
    testTitle: 'Δοκιμή alektor',
    testMsg: 'Αν άκουσες χτύπους / ένιωσες δόνηση, δουλεύει!',
    took: 'διάρκεια',
  },
};

// ---------------------------------------------------------------- config
const DEFAULTS = {
  mode: 'both', // 'sound' | 'push' | 'both' | 'off'
  beeps: 5, // how many "tik" beeps on the computer
  beepFrequency: 1400, // Hz
  beepVolume: 0.6, // 0..1
  ntfyServer: 'https://ntfy.sh',
  topic: '', // secret ntfy topic (random by default)
  language: 'en',
  minSeconds: 30, // "done" alerts only for tasks that ran at least this long (0 = always)
  desktopPopup: true, // also show a desktop notification when possible
};

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
}

function randomTopic() {
  return 'alektor-' + crypto.randomBytes(9).toString('hex');
}

function loadConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (_) {
    /* no config yet */
  }
  cfg = Object.assign({}, DEFAULTS, cfg);
  // environment overrides
  const env = process.env;
  if (env.ALEKTOR_MODE) cfg.mode = env.ALEKTOR_MODE;
  if (env.ALEKTOR_BEEPS) cfg.beeps = Number(env.ALEKTOR_BEEPS);
  if (env.ALEKTOR_TOPIC) cfg.topic = env.ALEKTOR_TOPIC;
  if (env.ALEKTOR_SERVER) cfg.ntfyServer = env.ALEKTOR_SERVER;
  if (env.ALEKTOR_LANG) cfg.language = env.ALEKTOR_LANG;
  if (env.ALEKTOR_MIN_SECONDS) cfg.minSeconds = Number(env.ALEKTOR_MIN_SECONDS);
  if (!TEXTS[cfg.language]) cfg.language = 'en';
  return cfg;
}

function saveConfig(cfg) {
  ensureDir(HOME_DIR);
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = cfg[k];
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(out, null, 2) + '\n', 'utf8');
}

function ensureConfig() {
  const exists = fs.existsSync(CONFIG_FILE);
  const cfg = loadConfig();
  if (!cfg.topic) cfg.topic = randomTopic();
  if (!exists) {
    // guess language from the system locale
    const loc = (Intl.DateTimeFormat().resolvedOptions().locale || '').toLowerCase();
    if (!process.env.ALEKTOR_LANG && loc.startsWith('el')) cfg.language = 'el';
  }
  saveConfig(cfg);
  return cfg;
}

function t(cfg) {
  return TEXTS[cfg.language] || TEXTS.en;
}

// ---------------------------------------------------------------- sound
/** Build a small WAV file with N short "tik" beeps. */
function buildBeepWav(beeps, freq, volume) {
  const rate = 22050;
  const tone = 0.09; // seconds per tik
  const gap = 0.16; // silence between tiks
  const n = Math.max(1, Math.min(20, Math.round(beeps)));
  const total = Math.round(rate * (n * (tone + gap)));
  const data = Buffer.alloc(total * 2);
  const vol = Math.max(0.05, Math.min(1, volume)) * 32767;
  const toneLen = Math.round(rate * tone);
  const step = Math.round(rate * (tone + gap));
  for (let b = 0; b < n; b++) {
    const start = b * step;
    for (let i = 0; i < toneLen; i++) {
      const env = Math.min(1, i / 60, (toneLen - i) / 200); // soft attack/decay, no clicks
      const s = Math.sin((2 * Math.PI * freq * i) / rate) * vol * env;
      data.writeInt16LE(Math.round(s), (start + i) * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function which(cmd) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
  return r.status === 0;
}

function playSound(cfg) {
  const wav = buildBeepWav(cfg.beeps, cfg.beepFrequency, cfg.beepVolume);
  const file = path.join(os.tmpdir(), `alektor-${process.pid}-${Date.now()}.wav`);
  fs.writeFileSync(file, wav);
  const cleanup = () => {
    try {
      fs.unlinkSync(file);
    } catch (_) {}
  };
  const opts = { stdio: 'ignore', windowsHide: true, timeout: 20000 };
  let ok = false;
  if (process.platform === 'win32') {
    const ps = `(New-Object System.Media.SoundPlayer '${file.replace(/'/g, "''")}').PlaySync()`;
    ok = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], opts).status === 0;
  } else if (process.platform === 'darwin') {
    ok = spawnSync('afplay', [file], opts).status === 0;
  } else {
    for (const [cmd, args] of [
      ['paplay', [file]],
      ['pw-play', [file]],
      ['aplay', ['-q', file]],
      ['ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', file]],
    ]) {
      if (which(cmd) && spawnSync(cmd, args, opts).status === 0) {
        ok = true;
        break;
      }
    }
  }
  cleanup();
  if (!ok) {
    // last resort: terminal bell
    try {
      fs.writeSync(process.stderr.fd, '\x07'.repeat(Math.max(1, cfg.beeps)));
    } catch (_) {}
  }
  return ok;
}

// ---------------------------------------------------------------- desktop popup
function desktopPopup(title, message) {
  const opts = { stdio: 'ignore', windowsHide: true, timeout: 15000 };
  try {
    if (process.platform === 'darwin') {
      const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      spawnSync('osascript', ['-e', `display notification "${esc(message)}" with title "${esc(title)}"`], opts);
    } else if (process.platform === 'win32') {
      const esc = (s) => String(s).replace(/'/g, "''");
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -AssemblyName System.Drawing',
        '$n = New-Object System.Windows.Forms.NotifyIcon',
        '$n.Icon = [System.Drawing.SystemIcons]::Information',
        `$n.BalloonTipTitle = '${esc(title)}'`,
        `$n.BalloonTipText = '${esc(message)}'`,
        '$n.Visible = $true',
        '$n.ShowBalloonTip(8000)',
        'Start-Sleep -Seconds 6',
        '$n.Dispose()',
      ].join('; ');
      // run detached so we don't wait for the popup to close
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        stdio: 'ignore',
        windowsHide: true,
        detached: true,
      });
      child.unref();
    } else if (which('notify-send')) {
      spawnSync('notify-send', [title, message], opts);
    }
  } catch (_) {}
}

// ---------------------------------------------------------------- phone push (ntfy)
async function sendPush(cfg, { title, message, event }) {
  if (!cfg.topic) return { ok: false, error: 'no topic configured (run: alektor init)' };
  const priority = event === 'approval' ? 5 : 4; // 5 = urgent: long vibration bursts
  const tags = event === 'approval' ? ['warning', 'raising_hand'] : event === 'done' ? ['white_check_mark'] : ['bell'];
  const body = JSON.stringify({ topic: cfg.topic, title, message, priority, tags });
  try {
    const res = await fetch(cfg.ntfyServer.replace(/\/+$/, ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { ok: false, error: `ntfy responded ${res.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// ---------------------------------------------------------------- notify (core)
function formatDuration(sec, cfg) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts = [];
  if (h) parts.push(h + 'h');
  if (m) parts.push(m + 'm');
  if (!h && s) parts.push(s + 's');
  return `${t(cfg).took} ${parts.join(' ') || '0s'}`;
}

/**
 * @param {object} p { event: 'done'|'approval'|'info', title?, message?, seconds?, mode? }
 */
async function notify(p = {}) {
  const cfg = loadConfig();
  const tx = t(cfg);
  const event = ['done', 'approval', 'info'].includes(p.event) ? p.event : 'info';
  const mode = p.mode || cfg.mode;
  let title = p.title || (event === 'done' ? tx.doneTitle : event === 'approval' ? tx.approvalTitle : tx.infoTitle);
  let message = p.message || (event === 'done' ? tx.doneMsg : event === 'approval' ? tx.approvalMsg : tx.infoTitle);
  if (message.length > 300) message = message.slice(0, 297) + '...';
  if (typeof p.seconds === 'number' && p.seconds > 0) message += ` (${formatDuration(p.seconds, cfg)})`;

  const result = { event, sound: null, push: null, popup: false };
  if (mode === 'off') return result;

  const pushPromise = mode === 'push' || mode === 'both' ? sendPush(cfg, { title, message, event }) : null;
  if (cfg.desktopPopup && (mode === 'sound' || mode === 'both')) {
    desktopPopup(title, message);
    result.popup = true;
  }
  if (mode === 'sound' || mode === 'both') result.sound = playSound(cfg);
  if (pushPromise) result.push = await pushPromise;
  return result;
}

// ---------------------------------------------------------------- session timing (for hooks)
function sessionFile(id) {
  return path.join(SESSIONS_DIR, String(id || 'default').replace(/[^a-zA-Z0-9_-]/g, '_') + '.json');
}
function markStart(id) {
  ensureDir(SESSIONS_DIR);
  fs.writeFileSync(sessionFile(id), JSON.stringify({ start: Date.now() }));
  // tidy old session files (> 3 days)
  try {
    for (const f of fs.readdirSync(SESSIONS_DIR)) {
      const fp = path.join(SESSIONS_DIR, f);
      if (Date.now() - fs.statSync(fp).mtimeMs > 3 * 86400000) fs.unlinkSync(fp);
    }
  } catch (_) {}
}
function elapsedSeconds(id) {
  try {
    const { start } = JSON.parse(fs.readFileSync(sessionFile(id), 'utf8'));
    return (Date.now() - start) / 1000;
  } catch (_) {
    return null;
  }
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let data = '';
    const timer = setTimeout(() => resolve(data), 3000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on('error', () => resolve(data));
  });
}

// ---------------------------------------------------------------- hooks
async function hookClaude() {
  let input = {};
  try {
    input = JSON.parse((await readStdin()) || '{}');
  } catch (_) {}
  const cfg = loadConfig();
  const ev = input.hook_event_name || '';
  const sid = input.session_id;
  if (ev === 'UserPromptSubmit') {
    markStart(sid);
    return;
  }
  if (ev === 'Notification') {
    // permission requests and "waiting for your input"
    await notify({ event: 'approval', message: input.message || undefined });
    return;
  }
  if (ev === 'Stop' || ev === 'SubagentStop') {
    if (ev === 'SubagentStop') return; // only the main agent finishing matters
    const secs = elapsedSeconds(sid);
    if (secs !== null && cfg.minSeconds > 0 && secs < cfg.minSeconds) return;
    await notify({ event: 'done', seconds: secs || undefined });
  }
}

async function hookCodex(argv) {
  // Codex passes a JSON payload as the last argument
  let payload = {};
  const raw = argv[argv.length - 1];
  try {
    payload = JSON.parse(raw);
  } catch (_) {}
  const type = String(payload.type || '');
  if (/approval|permission|input/i.test(type)) {
    await notify({ event: 'approval' });
  } else {
    let msg = payload['last-assistant-message'];
    if (typeof msg === 'string') msg = msg.replace(/\s+/g, ' ').trim();
    await notify({ event: 'done', message: msg || undefined });
  }
}

// ---------------------------------------------------------------- setup (install hooks)
function installSelf() {
  ensureDir(HOME_DIR);
  const src = fs.realpathSync(__filename);
  if (path.resolve(src) !== path.resolve(INSTALLED_SCRIPT)) fs.copyFileSync(src, INSTALLED_SCRIPT);
  return INSTALLED_SCRIPT;
}

function fwd(p) {
  return p.replace(/\\/g, '/');
}

function hookCommand(kind) {
  return `"${fwd(process.execPath)}" "${fwd(INSTALLED_SCRIPT)}" hook ${kind}`;
}

function setupClaude() {
  const dir = path.join(os.homedir(), '.claude');
  const file = path.join(dir, 'settings.json');
  ensureDir(dir);
  let settings = {};
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8');
    try {
      settings = raw.trim() ? JSON.parse(raw) : {};
    } catch (e) {
      throw new Error(`Could not read ${file} (invalid JSON). Fix it and run setup again.`);
    }
    fs.writeFileSync(file + '.alektor-backup', raw, 'utf8');
  }
  settings.hooks = settings.hooks || {};
  const cmd = hookCommand('claude');
  for (const ev of ['UserPromptSubmit', 'Notification', 'Stop']) {
    const list = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
    // remove older alektor entries, keep everything else untouched
    const cleaned = list
      .map((g) => Object.assign({}, g, { hooks: (g.hooks || []).filter((h) => !/alektor/.test(h.command || '')) }))
      .filter((g) => g.hooks.length > 0);
    cleaned.push({ matcher: '', hooks: [{ type: 'command', command: cmd, timeout: 30 }] });
    settings.hooks[ev] = cleaned;
  }
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  return file;
}

function tomlString(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function setupCodex() {
  const dir = path.join(os.homedir(), '.codex');
  const file = path.join(dir, 'config.toml');
  ensureDir(dir);
  let raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (raw) fs.writeFileSync(file + '.alektor-backup', raw, 'utf8');
  const line = `notify = [${[fwd(process.execPath), fwd(INSTALLED_SCRIPT), 'hook', 'codex'].map(tomlString).join(', ')}] # alektor`;
  const lines = raw.split(/\r?\n/);
  // top-level keys end at the first [table]
  const firstTable = lines.findIndex((l) => /^\s*\[/.test(l));
  const topEnd = firstTable === -1 ? lines.length : firstTable;
  const existing = lines.findIndex((l, i) => i < topEnd && /^\s*notify\s*=/.test(l));
  if (existing !== -1) {
    if (!/alektor/.test(lines[existing])) {
      return { file, skipped: true, reason: 'a different "notify" command already exists in config.toml' };
    }
    lines[existing] = line;
  } else {
    lines.splice(0, 0, line);
  }
  fs.writeFileSync(file, lines.join('\n').replace(/\n*$/, '\n'), 'utf8');
  return { file, skipped: false };
}

function mcpSnippet() {
  return JSON.stringify(
    { mcpServers: { 'alektor': { command: fwd(process.execPath), args: [fwd(INSTALLED_SCRIPT), 'mcp'] } } },
    null,
    2
  );
}

// ---------------------------------------------------------------- MCP server (stdio, JSON-RPC 2.0)
const MCP_TOOL = {
  name: 'notify_user',
  description:
    'Alert the human user with beeps on their computer and/or a vibrating push notification on their phone. ' +
    'Call this when you finish a long task, or BEFORE you stop to wait for the user\'s approval or input, ' +
    'so a user who stepped away (or fell asleep) knows you need them.',
  inputSchema: {
    type: 'object',
    properties: {
      event: {
        type: 'string',
        enum: ['done', 'approval', 'info'],
        description: "'done' = task finished, 'approval' = waiting for the user's OK, 'info' = anything else",
      },
      message: { type: 'string', description: 'Short message for the user (one sentence).' },
      title: { type: 'string', description: 'Optional short title.' },
    },
    required: ['event'],
  },
  annotations: { title: 'Notify user', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
};

function runMcp() {
  let buffer = '';
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line) handle(line);
    }
  });
  async function handle(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (_) {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const { id, method, params } = msg;
    const isRequest = id !== undefined && id !== null;
    try {
      if (method === 'initialize') {
        return send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: (params && params.protocolVersion) || '2025-06-18',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'alektor', version: VERSION },
            instructions:
              'Use notify_user to alert the user when a long task is done or when you need their approval.',
          },
        });
      }
      if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
      if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [MCP_TOOL] } });
      if (method === 'tools/call') {
        const name = params && params.name;
        if (name !== 'notify_user') {
          return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } });
        }
        const a = (params && params.arguments) || {};
        const r = await notify({ event: a.event, message: a.message, title: a.title });
        const parts = [];
        if (r.sound !== null) parts.push(`sound: ${r.sound ? 'played' : 'fallback bell'}`);
        if (r.push) parts.push(`phone: ${r.push.ok ? 'sent' : 'failed (' + r.push.error + ')'}`);
        return send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: `User notified (${parts.join(', ') || 'muted'}).` }] },
        });
      }
      if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
      // notifications (no id) are ignored
    } catch (e) {
      if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(e && e.message) } });
    }
  }
}

// ---------------------------------------------------------------- CLI
function parseFlags(args) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) flags[k] = args[++i];
      else flags[k] = true;
    } else rest.push(a);
  }
  return { flags, rest };
}

const HELP = `alektor ${VERSION} — wake the human when the AI agent is done or needs approval

Usage:
  alektor setup [claude|codex|all]   Install + hook into Claude Code / Codex (default: all)
  alektor test                       Send a test alert (beeps + phone)
  alektor notify [message] [--event done|approval|info] [--title T]
  alektor phone                      Show how to get alerts on your phone
  alektor config [key value]         Show or change settings
  alektor mcp                        Run as an MCP server (tool: notify_user)
  alektor mcp-config                 Print MCP config for Cursor / Claude Desktop / others

Settings (alektor config <key> <value>):
  mode         both | sound | push | off   (default: both)
  beeps        number of "tik" beeps        (default: 5)
  language     en | el                      (default: system language)
  minSeconds   alert "done" only if the task took at least N seconds (default: 30)
  ntfyServer   ntfy server URL              (default: https://ntfy.sh)
  topic        your secret ntfy topic       (auto-generated)
`;

function phoneInfo(cfg) {
  const url = `${cfg.ntfyServer.replace(/\/+$/, '')}/${cfg.topic}`;
  return [
    'Phone alerts (vibration) — one-time setup:',
    '  1. Install the free "ntfy" app (App Store / Google Play).',
    '  2. In the app tap "+" (Subscribe to topic) and enter this topic:',
    `       ${cfg.topic}`,
    '     (or open this link on the phone: ' + url + ' )',
    '  3. Run "alektor test" — your phone should buzz.',
    '  Keep the topic secret: anyone who knows it can send you alerts.',
  ].join('\n');
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || 'help';
  const { flags, rest } = parseFlags(argv.slice(1));

  switch (cmd) {
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return;
    case 'version':
    case '--version':
    case '-v':
      console.log(VERSION);
      return;
    case 'init': {
      const cfg = ensureConfig();
      installSelf();
      console.log(`Config: ${CONFIG_FILE}\n`);
      console.log(phoneInfo(cfg));
      return;
    }
    case 'setup': {
      const target = rest[0] || 'all';
      const cfg = ensureConfig();
      const script = installSelf();
      console.log(`✔ alektor installed at ${script}`);
      if (target === 'claude' || target === 'all') {
        try {
          console.log(`✔ Claude Code hooks added: ${setupClaude()}`);
        } catch (e) {
          console.log(`✘ Claude Code: ${e.message}`);
        }
      }
      if (target === 'codex' || target === 'all') {
        try {
          const r = setupCodex();
          if (r.skipped) console.log(`! Codex: skipped — ${r.reason} (${r.file})`);
          else console.log(`✔ Codex notify added: ${r.file}`);
        } catch (e) {
          console.log(`✘ Codex: ${e.message}`);
        }
      }
      console.log('\nOther agents (Cursor, Claude Desktop, Windsurf, Cline...) — add this MCP server:');
      console.log(mcpSnippet());
      console.log('\n' + phoneInfo(cfg));
      console.log('\nRestart Claude Code / Codex, then run: alektor test');
      return;
    }
    case 'phone': {
      console.log(phoneInfo(ensureConfig()));
      return;
    }
    case 'config': {
      const cfg = ensureConfig();
      if (rest.length >= 2) {
        const [k, v] = rest;
        if (!(k in DEFAULTS)) {
          console.error(`Unknown setting: ${k}`);
          process.exitCode = 1;
          return;
        }
        cfg[k] = typeof DEFAULTS[k] === 'number' ? Number(v) : typeof DEFAULTS[k] === 'boolean' ? v === 'true' : v;
        saveConfig(cfg);
      }
      console.log(JSON.stringify(loadConfig(), null, 2));
      return;
    }
    case 'test': {
      ensureConfig();
      const cfg = loadConfig();
      const r = await notify({ event: 'info', title: t(cfg).testTitle, message: t(cfg).testMsg });
      console.log(`sound: ${r.sound === null ? 'off' : r.sound ? 'played' : 'fallback bell'}`);
      console.log(`phone: ${r.push === null ? 'off' : r.push.ok ? 'sent' : 'FAILED — ' + r.push.error}`);
      return;
    }
    case 'notify': {
      ensureConfig();
      const r = await notify({
        event: flags.event || 'done',
        title: typeof flags.title === 'string' ? flags.title : undefined,
        message: rest.join(' ') || undefined,
        mode: typeof flags.mode === 'string' ? flags.mode : undefined,
      });
      if (r.push && !r.push.ok) console.error(`phone: failed — ${r.push.error}`);
      return;
    }
    case 'hook': {
      const kind = rest[0];
      if (kind === 'claude') await hookClaude();
      else if (kind === 'codex') await hookCodex(argv.slice(2));
      else await notify({ event: 'done' });
      return;
    }
    case 'mcp':
      runMcp();
      return;
    case 'mcp-config':
      installSelf();
      console.log(mcpSnippet());
      return;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((e) => {
    // never break the agent: hooks must not fail loudly
    console.error('alektor:', e && e.message ? e.message : e);
    process.exitCode = 0;
  });
}

module.exports = { notify, buildBeepWav, VERSION };
