#!/usr/bin/env node
/*
 * alektor — wake the human when the AI agent is done or needs approval.
 *
 * Zero dependencies. Node 18+. Windows, macOS, Linux.
 *   - Sound: a short "tik-tik-tik" (N beeps) on the computer
 *   - Phone: push notification with vibration via Bark on iPhone and ntfy on Android (free, open source)
 *   - Hooks for Claude Code and OpenAI Codex (automatic, no prompt needed)
 *   - MCP server with a `notify_user` tool for any MCP-capable agent
 *
 * License: MIT
 */
'use strict';

const reporting = require('./reporting');
if (require.main === module) reporting.watch();
const fs = require('fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { home: HOME_DIR, logStep, TEXTS, t, disabled, target, alertBody, sendPush,
  pushSeries, pushPhones, repeatCount, claudeEvent, reportFailure, cloudHook, bark, barkPairing } = require('./alerts.cjs');
const { registeredName, observe, summary } = require('./connections');
const { removeInstalledFiles, installSelf, setup, switchChannel, claudeDiagnostics, mcpEntry, detectAgents, projectHooks, uninstall } = require('./integrations');
const { playSound, desktopPopup, desktopInstall, activate } = require('./desktop');
const crypto = require('node:crypto');
const broker = require('./event-broker');
const { Hooks } = require('./agent-profiles.json');
const { apps, identity, conversation } = require('./task-state');
const VERSION = '2.6.2';
const CONFIG_FILE = path.join(HOME_DIR, 'config.json');

// ---------------------------------------------------------------- config
const DEFAULTS = {
  mode: 'both', // 'sound' | 'push' | 'both' | 'off'
  beeps: 5, // how many "tik" beeps on the computer
  beepFrequency: 1400, // Hz
  beepVolume: 1, // 0..1 of the system volume: 1 = loudness follows the computer's own volume control
  ntfyServer: 'https://ntfy.sh',
  topic: '', // secret ntfy topic (random by default)
  barkKey: '', // iPhone: key of the free Bark app. With it alerts go straight to Apple and not through ntfy
  barkServer: 'https://api.day.app',
  language: 'en',
  minSeconds: 0, // "done" alerts only for tasks that ran at least this long (0 = always alert)
  phonePlatform: 'ios', // 'ios' | 'android' | 'both'. Android uses verified HTTPS App Links where available.
  exactPhoneLinks: false, // opt into supported conversation links on sensor installs
  desktopPopup: true, // also show a desktop notification when possible
  labelUpdates: true, // once a day, fetch the current button names of the supported apps (names only, never code)
  approvalRepeat: 2, // phone alerts sent for each approval request (each one rings + vibrates)
  repeatGapSeconds: 1, // seconds between the repeated phone alerts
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
  // Keep the collector settings out of delivery, environment overrides and
  // the output of "config". Only "vigla on/off" may change them.
  delete cfg.vigla;
  // environment overrides
  const env = process.env;
  if (env.ALEKTOR_MODE) cfg.mode = env.ALEKTOR_MODE;
  if (env.ALEKTOR_BEEPS) cfg.beeps = Number(env.ALEKTOR_BEEPS);
  if (env.ALEKTOR_TOPIC) cfg.topic = env.ALEKTOR_TOPIC;
  if (env.ALEKTOR_SERVER) cfg.ntfyServer = env.ALEKTOR_SERVER;
  if (env.ALEKTOR_BARK_KEY) cfg.barkKey = env.ALEKTOR_BARK_KEY;
  if (env.ALEKTOR_LANG) cfg.language = env.ALEKTOR_LANG;
  if (env.ALEKTOR_MIN_SECONDS) cfg.minSeconds = Number(env.ALEKTOR_MIN_SECONDS);
  if (env.ALEKTOR_REPEAT) cfg.approvalRepeat = Number(env.ALEKTOR_REPEAT);
  if (env.ALEKTOR_REPEAT_GAP) cfg.repeatGapSeconds = Number(env.ALEKTOR_REPEAT_GAP);
  if (!TEXTS[cfg.language]) cfg.language = 'en';
  return cfg;
}

function saveConfig(cfg) {
  ensureDir(HOME_DIR);
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = cfg[k];
  // Keep the Windows ACL. Open before reading consent so a concurrent
  // "vigla off" (atomic replacement) can't be undone by this writer.
  const fd = fs.openSync(CONFIG_FILE, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
  try {
    const before = fs.readFileSync(CONFIG_FILE, 'utf8');
    try { out.vigla = JSON.parse(before)?.vigla; } catch { /* same defaults as loadConfig */ }
    const text = JSON.stringify(out, null, 2) + '\n';
    if (text !== before) {
      fs.ftruncateSync(fd);
      fs.writeFileSync(fd, text);
    }
  } finally { fs.closeSync(fd); }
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

// Hooks send only a short event record to a worker. No message or link is
// placed on the process command line. The agent can close stdout at once.
function background(command, payload) {
  const child = spawn(process.execPath, [__filename, command], {
    stdio: ['pipe', 'ignore', process.stderr.isTTY ? 'inherit' : 'ignore'], detached: true, windowsHide: true,
  });
  child.on('error', e => {
    logStep('worker launch error ' + e.code, payload.deliveryId);
    if (command !== '_mark') reporting.report('AlertDeliveryError');
    reportFailure('Could not launch notification worker');
  });
  child.stdin.on('error', e => logStep('worker pipe error ' + e.code, payload.deliveryId));
  child.stdin.end(JSON.stringify(payload));
  child.unref();
}

// Sensor installs also redact the hook/MCP event when it wins correlation.
// A URL for the local desktop must never become an implicit phone destination.
function privateAlert(cfg, p) {
  let app = p.app || (p.target.app === 'Code' || p.target.app === 'Code - Insiders' ? 'VS Code' : p.target.app);
  if (p.source === 'hook' && Object.hasOwn(Hooks, p.kind) && !['VS Code', 'Windsurf', 'Cursor', 'Zed'].includes(app))
    app = ['codex', 'codex-hook'].includes(p.kind) ? 'Codex' : Hooks[p.kind];
  const event = p.event === 'approval' ? 'approval' : 'done';
  const agent = p.kind === 'claude' ? 'Claude' : ['codex', 'codex-hook'].includes(p.kind) ? 'Codex' :
    p.kind === 'gemini' ? 'Gemini' : p.kind === 'copilot' ? 'GitHub Copilot' : app;
  const fallback = agent === 'Claude' && p.channel === 'code' ? 'claude://code' :
    apps.get(agent)?.[2] || target({}, p.kind || app, {}).homeUrl;
  const url = cfg.exactPhoneLinks === true ? conversation(agent, p.target.url) : undefined;
  const title = app + ' · ' + (event === 'approval' ? t(cfg).approvalTitle : t(cfg).doneTitle);
  return { event, channel: p.channel, app, title, message: app, target: p.target,
    phoneTarget: { url, homeUrl: fallback, agent }, source: p.source, sensor: p.sensor };
}

async function notify(p = {}, worker = false) {
  const cfg = loadConfig();
  const mode = p.mode || cfg.mode;
  const result = { event: p.event || 'info', sound: null, push: null, popup: false };
  if (disabled(p.channel) || mode === 'off') return result;
  if (p.sensor || (p.source && broker.installed())) {
    const { id, pid, subagent } = p;
    p = privateAlert(cfg, p);
    if (!p.sensor && apps.get(p.app)?.[0] === p.channel) {
      const accepted = await broker.request({ app: p.app, event: p.event, source: p.source, id, pid, subagent });
      if (accepted === false || disabled(p.channel)) return result;
    }
  }
  p.deliveryId = p.sensor ? 'sensor' : crypto.randomBytes(5).toString('hex');
  const trace = step => logStep(step, p.deliveryId);
  p.target ||= target(p);
  const body = alertBody(cfg, p);
  if (p.sensor) trace('event ' + (apps.has(p.app) ? p.app : 'Agent') + ' ' + p.event);
  else trace('alert ' + (p.channel || 'manual') + ' app=' + p.target.app + ' link=' + (p.target.url ? 'exact' : 'home'));
  const local = mode === 'sound' || mode === 'both';
  const push = mode === 'push' || mode === 'both';
  // Start the request and all repeats before creating the WAV or popup.
  const sent = !push ? null : pushPhones(cfg, p, (phone, alert) =>
    worker ? pushSeries(phone, p, alert) : sendPush(phone, alert, p.channel, p.deliveryId));
  if (!push) trace('phone disabled');
  if (!worker && push && (cfg.topic || bark(cfg)) && repeatCount(cfg, p) > 1) {
    p.sentAt = Date.now();
    background('_repeat', p);
  }
  trace('sound ' + (local ? 'start' : 'disabled'));
  const sound = local ? playSound(cfg, step => trace('sound ' + step)).then(played => {
    trace('sound ' + (played ? 'played' : 'fallback bell'));
    return played;
  }).catch(e => {
    reporting.report('AlertDeliveryError');
    trace('sound error ' + (e.code || e.name));
    return false;
  }) : null;
  if (local && cfg.desktopPopup) {
    desktopPopup(body.title, body.message, p.target, p.channel, p.deliveryId);
    result.popup = true;
  } else trace('desktop disabled');
  [result.push, result.sound] = await Promise.all([sent, sound]);
  if (result.push && !result.push.ok) reporting.report('AlertDeliveryError');
  if (worker && !p.sensor && result.push && !result.push.ok) reportFailure(result.push.error);
  return result;
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  process.stdin.setEncoding('utf8');
  let data = '';
  // A misconfigured hook host can leave its input pipe open indefinitely.
  const timer = setTimeout(() => process.stdin.destroy(), 750);
  try {
    for await (const chunk of process.stdin) data += chunk;
  } finally { clearTimeout(timer); }
  return data;
}

async function hook(kind, raw) {
  if (disabled('code') || loadConfig().mode === 'off') return;
  let input;
  if (['opencode', 'amp', 'aider'].includes(kind)) input = {};
  else try { input = JSON.parse((kind === 'codex' ? raw : await readStdin()) || '{}'); } catch { return; }
  if (!input || typeof input !== 'object') return;
  if (Object.hasOwn(Hooks, kind)) observe(kind);
  let p;
  if (kind === 'claude') {
    p = claudeEvent(input, loadConfig());
  } else if (kind === 'codex') {
    // One fixed line, so that a log can show that the hidden turn was seen and dropped.
    if (require('./cli-adapters').codexTitleTurn(input)) return logStep('hook Codex title turn');
    const message = input['last-assistant-message'];
    p = /approval|permission|input/i.test(input.type) ? { event: 'approval' }
      : { event: 'done', message: typeof message === 'string' ? message.replace(/\s+/g, ' ').trim() : undefined };
  } else if (kind === 'codex-hook') {
    if (input.hook_event_name === 'PermissionRequest') {
      const tool = input.tool_input || {};
      const what = tool.description || tool.command || input.tool_name;
      p = { event: 'approval', message: Array.isArray(what) ? what.join(' ') : what };
    } else if (input.hook_event_name === 'Stop') p = { event: 'done' };
  } else if (kind === 'gemini') {
    if (input.hook_event_name === 'Notification' && (!input.notification_type || input.notification_type === 'ToolPermission'))
      p = { event: 'approval', message: input.message };
    else if (['AfterAgent', 'Stop'].includes(input.hook_event_name)) p = { event: 'done' };
  } else if (Object.hasOwn(Hooks, kind)) {
    const event = require('./cli-adapters').classify(kind, input, raw);
    if (event) p = { event };
  } else {
    const approval = /permission|approval|confirm|input/i.test(input.hook_event_name || input.notification_type)
      || /permission_prompt/i.test(JSON.stringify(input));
    p = { event: approval ? 'approval' : 'done', message: input.message };
  }
  if (p) {
    p.message = p.message ? String(p.message).slice(0, 301) : undefined;
    // Additional adapters never forward host messages, commands or paths.
    const extra = ['amp', 'opencode', 'copilot', 'aider', 'qwen'].includes(kind);
    const dest = target(extra ? {} : input, kind === 'copilot' ? 'Copilot CLI' : kind);
    background('_deliver', { ...p, channel: 'code', target: dest, source: 'hook', kind,
      id: identity(input, dest), pid: input.window_pid || input.vscode_pid, subagent: !!input.agent_id });
  } else if (kind === 'claude' && typeof input.session_id === 'string' && broker.installed()) {
    // Nothing to announce, but the broker learns that the hooks of this session
    // run, and that a turn began which the hooks will also end. No text leaves.
    const dest = target(input, kind);
    const editor = { Code: 'VS Code', 'Code - Insiders': 'VS Code', Cursor: 'Cursor', Windsurf: 'Windsurf', Zed: 'Zed' }[dest.app];
    background('_mark', { mark: input.hook_event_name === 'UserPromptSubmit' ? 'start' : 'seen',
      app: editor || Hooks.claude, id: identity({ session_id: input.session_id }, dest), pid: editor ? dest.pid : undefined,
      host: /desktop/i.test(process.env.CLAUDE_CODE_ENTRYPOINT || '') ? 'desktop' : undefined });
  }
}

function mcpSnippet() {
  return JSON.stringify({ mcpServers: { alektor: mcpEntry() } }, null, 2);
}

function showResult(r) {
  console.log(`sound: ${r.sound === null ? 'off' : r.sound ? 'played' : 'fallback bell'}`);
  console.log(`phone: ${r.push === null ? 'off' : r.push.ok ? 'sent' : 'FAILED — ' + r.push.error}`);
  if (r.push && !r.push.ok) process.exitCode = 1;
}

const enabled = channel => !disabled(channel) && loadConfig().mode !== 'off';
function status() {
  console.log('Alektor · Chat ' + (enabled('chat') ? 'ON' : 'OFF') + ' · Code ' + (enabled('code') ? 'ON' : 'OFF'));
  console.log(reporting.status());
}

async function doctor(noTest) {
  const agents = detectAgents();
  status();
  for (const line of claudeDiagnostics()) console.log(line);
  const log = path.join(HOME_DIR, 'last-error.txt');
  if (fs.existsSync(log)) console.log('Last background error: ' + fs.readFileSync(log, 'utf8').trim());
  if (!agents.size) console.log('No supported agent configuration directories found.');
  for (const [name, checks] of agents) {
    console.log(name + ' — ' + checks.join(', '));
    const channel = checks.some(item => item.startsWith('hooks ')) ? 'code' : 'chat';
    if (!noTest && enabled(channel)) showResult(await notify({ channel, event: 'info', title: 'Alektor · ' + name, message: 'Test / Δοκιμή', target: target({}, name) }));
  }
}

// ---------------------------------------------------------------- MCP server (stdio, JSON-RPC 2.0)
const MCP_TOOL = {
  name: 'notify_user',
  description:
    'Call notify_user once at the END of every task, including short tasks, with event="done". ' +
    'Call it BEFORE asking the user for any approval, clarification or input with event="approval". ' +
    'Include a short message and the exact chat or session URL in url when known. Never invent a link. ' +
    'This can play a sound and send a phone alert. It does not grant approval.',
  inputSchema: {
    type: 'object',
    properties: {
      event: {
        type: 'string',
        enum: ['done', 'approval'],
        description: "'done' = task finished, 'approval' = waiting for user input or approval",
      },
      message: { type: 'string', description: 'Short message for the user (one sentence).' },
      title: { type: 'string', description: 'Optional short title.' },
      url: { type: 'string', description: 'Exact HTTPS link to this chat, task or session, or a Claude Code app link when known. Omit otherwise.' },
      conversation_id: { type: 'string', description: 'Claude Desktop conversation ID, only when supplied by the host.' },
      home_url: { type: 'string', description: 'Optional official HTTPS home of the source app if no session link is available.' },
    },
    required: ['event', 'message'],
  },
  annotations: { title: 'Notify user', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
};

function runMcp(agent) {
  let buffer = '', client = '', initialized = false;
  // Desktop clients can omit clientInfo or advertise a generic MCP host.
  // The registration is authoritative even when the handshake is ambiguous.
  const registered = !agent && process.env.ALEKTOR_MCP_SOURCE === 'claude-chat' ? 'Claude Desktop' : registeredName(agent);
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
        client = String(params?.clientInfo?.name || '').toLowerCase();
        return send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: (params && params.protocolVersion) || '2025-06-18',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'alektor', version: VERSION },
            instructions: MCP_TOOL.description,
          },
        });
      }
      if (method === 'notifications/initialized') {
        initialized = !!client;
        return;
      }
      if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
      if (method === 'tools/list') {
        // A self-test is never evidence that a host loaded the tool.
        if (initialized && client !== 'alektor-check') {
          if (/^[0-9a-f]{24}$/.test(agent)) observe(agent);
          else if (registered === 'Claude Desktop' || /^claude([ -](ai|desktop|for desktop))?$/.test(client)) observe('desktop');
        }
        return send({ jsonrpc: '2.0', id, result: { tools: [MCP_TOOL] } });
      }
      if (method === 'tools/call') {
        const name = params && params.name;
        if (name !== 'notify_user') {
          return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } });
        }
        const a = (params && params.arguments) || {};
        const dest = target(a, registered || client, process.env, true);
        const coding = ['Code', 'Code - Insiders', 'Cursor', 'Codex'].includes(dest.app);
        const r = await notify({ channel: coding && broker.installed() ? 'code' : 'chat',
          event: a.event, message: a.message, title: a.title, target: dest,
          source: 'mcp', id: identity(a, dest) });
        const parts = [];
        if (r.sound !== null) parts.push(`sound: ${r.sound ? 'played' : 'fallback bell'}`);
        if (r.push) parts.push(`phone: ${r.push.ok ? 'sent' : 'failed (' + r.push.error + ')'}`);
        return send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: parts.length ? `User notified (${parts.join(', ')}).` : 'OK (muted).' }] },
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
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) flags[k] = v;
      // A base64url ingest key can itself start with two hyphens.
      else if (args[i + 1] !== undefined && (k === 'key' || !args[i + 1].startsWith('--'))) flags[k] = args[++i];
      else flags[k] = true;
    } else rest.push(a);
  }
  return { flags, rest };
}

const HELP = `alektor ${VERSION} — wake the human when the AI agent is done or needs approval

Usage:
  alektor setup [chat|claude|codex|gemini|qwen|copilot|aider|opencode|amp|mcp|all]  Install + hook into your agents (default: all)
  alektor uninstall                  Remove Alektor hooks, MCP entries and shortcuts
  alektor project-hooks [--test]     Write cloud Claude hooks here or test HTTPS delivery
  alektor doctor [--no-test]         Inspect integrations, optionally skip delivery tests
  alektor status                     Show alert switches and crash reporting state
  alektor vigla on --endpoint <https-origin> --key <public-ingest-key>
  alektor vigla off|status            Remove or check optional crash reporting
  alektor on|off [chat|code]         Switch MCP, hooks or both (no argument)
  alektor desktop-install            Install tray / desktop shortcuts
  alektor test                       Send a test alert (beeps + phone)
  alektor notify [message] [--event done|approval|info] [--title T] [--url URL] [--agent NAME]
  alektor phone                      Show how to get alerts on your phone
  alektor config [key value]         Show or change settings
  alektor mcp                        Run as an MCP server (tool: notify_user)
  alektor mcp-config                 Print MCP config for Cursor / Claude Desktop / others

Settings (alektor config <key> <value>):
  mode         both | sound | push | off   (default: both)
  beeps        number of "tik" beeps        (default: 5)
  language     en | el                      (default: system language)
  minSeconds   alert "done" only if the task took at least N seconds (default: 0 = always)
  approvalRepeat    phone alerts per approval request (default: 2)
  repeatGapSeconds  seconds between them (default: 1)
  ntfyServer   ntfy server URL              (default: https://ntfy.sh)
  topic        your secret ntfy topic       (auto-generated)
  phonePlatform     ios | android | both    (default: ios; both = iPhone with Bark and Android with ntfy)
  barkKey      iPhone: the address or key shown by the free Bark app
`;

function phoneInfo(cfg) {
  const url = `${cfg.ntfyServer.replace(/\/+$/, '')}/${cfg.topic}`;
  return [
    'Phone alerts (vibration) — one-time setup:',
    '  iPhone, with the free "Bark" app, which gets alerts from Apple directly:',
    '  1. Install "Bark - Custom Notifications" from the App Store and open it.',
    '  2. Copy the address it shows (https://api.day.app/your-key/...).',
    '  3. On this computer run:  alektor config barkKey <that address>',
    '  Android, with the free "ntfy" app:',
    '  1. Install "ntfy" and run:  alektor config phonePlatform android',
    '     (an iPhone with Bark and an Android together:  alektor config phonePlatform both)',
    '  2. In the app tap "+" (Subscribe to topic) and enter this topic:',
    `       ${cfg.topic}`,
    '     (or open this link on the phone: ' + url + ' )',
    '  3. Open the topic, then menu > Subscription settings, and turn on "Instant delivery".',
    '     Without it the public ntfy server sends through Firebase, which delays or loses alerts.',
    '  Then run "alektor test" — your phone should ring and buzz.',
    '  Sound or vibration only? The phone decides that:',
    '   - iPhone: silent switch / Action button on silent = vibration only;',
    '     Settings > Notifications > Bark to change sound and banners.',
    '   - Android: in the ntfy app, open the topic > Notification settings,',
    '     choose sound and/or vibration for each priority.',
    '  Keep the Bark key and the topic secret: anyone who knows one can send you alerts.',
    '  An iPhone without a Bark key uses ntfy, whose public server misses iPhone alerts at some minutes of every hour.',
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
      if (flags.sensor && flags.installer) fs.writeFileSync(path.join(HOME_DIR, 'sensor-installed'), '');
      setup(target, process.platform, { automatic: !!flags.installer });
      if (target === 'chat' || flags.installer) return;
      console.log('Other agents with MCP can use this configuration:');
      console.log(mcpSnippet());
      console.log('...or let it run the command:  alektor notify --event approval "I need your OK"');
      console.log('\n' + phoneInfo(cfg));
      console.log('\nRestart your agents. In Codex, type /hooks once and trust the alektor hook.');
      console.log('Then run: alektor test');
      return;
    }
    case '_summary':
      console.log(summary());
      return;
    case '_recheck':
      if (fs.existsSync(path.join(HOME_DIR, 'desktop-installed'))) {
        const rows = setup('all', process.platform, { automatic: true, silent: true });
        // Say which connections had to be put back. App names only, no path.
        const { changed } = require('./settings');
        const restored = [...new Set(rows.filter(r => changed.includes(r.file)).map(r => String(r.name).replace(/[^A-Za-z0-9 ]/g, '').trim().replaceAll(' ', '_')))];
        if (restored.length) logStep('self-repair restored ' + restored.filter(Boolean).slice(0, 12).join(' '));
      }
      return;
    case 'on':
    case 'off':
      if (rest.length > 1 || Object.keys(flags).length) throw new Error('Usage: alektor on|off [chat|code]');
      switchChannel(cmd === 'on', rest[0]);
      console.log('Alektor ' + (rest[0] ? rest[0] + ' ' : '') + cmd.toUpperCase());
      return;
    case 'project-hooks':
      if (flags.test) {
        await cloudHook(true);
        if (process.exitCode) reporting.report('AlertDeliveryError');
        return;
      }
      projectHooks(process.cwd());
      console.log('Review and commit .claude/settings.json and .claude/alektor.cjs. Single-repo cloud sessions only.');
      console.log('Set ALEKTOR_TOPIC privately in the cloud environment and allow HTTPS to ntfy.sh or set ALEKTOR_SERVER.');
      console.log('In the cloud run node .claude/alektor.cjs --test to check delivery.');
      return;
    case 'doctor':
      return doctor(flags['no-test']);
    case 'status':
      status();
      return;
    case 'vigla': {
      const action = rest[0];
      if (action !== argv[1] || rest.length !== 1 || Object.keys(flags).some(k => action !== 'on' || !['endpoint', 'key'].includes(k)))
        throw new Error('Usage: alektor vigla on --endpoint <https-origin> --key <public-ingest-key> | off | status');
      if (action !== 'status') reporting.configure(action, flags);
      console.log(reporting.status());
      return;
    }
    case 'desktop-install':
      ensureConfig();
      installSelf();
      desktopInstall(true);
      return;
    case '_open':
      return activate(argv[1]);
    case 'uninstall': {
      desktopInstall(false);
      for (const f of uninstall()) console.log(`✔ removed from ${f}`);
      if (flags.purge && !process.exitCode) removeInstalledFiles();
      else console.log('To remove the program too: npm uninstall -g alektor');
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
        if (!Object.hasOwn(DEFAULTS, k)) {
          console.error(`Unknown setting: ${k}`);
          process.exitCode = 1;
          return;
        }
        const pairing = k === 'barkKey' ? barkPairing(v) : null;
        if (k === 'barkKey' && !pairing) {
          console.error('That is not a Bark key. Copy the address the Bark app shows, or the key inside it. If it still says YOUR_KEY, open Bark on the iPhone, allow notifications and copy it again.');
          process.exitCode = 1;
          return;
        }
        cfg[k] = pairing ? pairing.key
          : typeof DEFAULTS[k] === 'number' ? Number(v) : typeof DEFAULTS[k] === 'boolean' ? v === 'true' : v;
        if (pairing?.server) cfg.barkServer = pairing.server;
        saveConfig(cfg);
      }
      console.log(JSON.stringify(loadConfig(), null, 2));
      return;
    }
    case 'test': {
      ensureConfig();
      const cfg = loadConfig();
      const r = await notify({ event: 'info', title: t(cfg).testTitle, message: t(cfg).testMsg });
      showResult(r);
      return;
    }
    case 'notify': {
      ensureConfig();
      const r = await notify({
        event: flags.event || 'done',
        target: target({ url: flags.url }, flags.agent),
        title: typeof flags.title === 'string' ? flags.title : undefined,
        message: rest.join(' ') || undefined,
        mode: typeof flags.mode === 'string' ? flags.mode : undefined,
      });
      if (r.push && !r.push.ok) { console.error(`phone: failed — ${r.push.error}`); process.exitCode = 1; }
      return;
    }
    case 'hook':
      return hook(rest[0], argv.at(-1));
    case '_deliver':
      return notify(JSON.parse(await readStdin()), true);
    case '_mark':
      await broker.request(JSON.parse(await readStdin()));
      return;
    case '_repeat': {
      const p = JSON.parse(await readStdin());
      const cfg = loadConfig();
      const r = await pushPhones(cfg, p, (phone, alert) => pushSeries(phone, p, alert, 1));
      if (r && !r.ok) {
        reporting.report('AlertDeliveryError');
        reportFailure(r.error);
      }
      return;
    }
    case 'mcp':
      runMcp(flags.agent);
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

async function run() {
  const cmd = process.argv[2];
  if (!['setup', 'uninstall', 'on', 'off', '_recheck'].includes(cmd)) return main();
  const unlock = require('./settings').lockSettings(cmd === '_recheck');
  if (!unlock) return;
  try { await main(); } finally { unlock(); }
}

if (require.main === module) {
  run().catch((e) => {
    // never break the agent: hooks must not fail loudly
    console.error('alektor:', e && e.message ? e.message : e);
    process.exitCode = process.argv[2] === 'hook' ? 0 : 1;
  });
}

module.exports = { loadConfig, privateAlert, notify, buildBeepWav: require('./desktop').buildBeepWav, VERSION };
