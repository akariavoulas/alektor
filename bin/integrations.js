'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { home, claudeEvents } = require('./alerts.cjs');
const user = os.homedir();
const script = path.join(home, 'alektor.js');
const assets = ['alektor.js', 'alerts.cjs', 'desktop.js', 'integrations.js', 'windows.ps1', 'toast.ps1', 'notification.jxa'];
const fwd = p => p.replace(/\\/g, '/');
const mcpEntry = () => ({ command: fwd(process.execPath), args: [fwd(script), 'mcp'] });
const codexDir = process.env.CODEX_HOME || path.join(user, '.codex');
const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(user, '.claude');
const codexConfig = path.join(codexDir, 'config.toml');
const grokConfig = path.join(user, '.grok', 'config.toml');
const hookAgents = [
  ['Claude Code', path.join(claudeDir, 'settings.json'), 'claude', claudeEvents],
  ['OpenAI Codex', path.join(codexDir, 'hooks.json'), 'codex-hook', ['PermissionRequest']],
  ['Gemini CLI', path.join(user, '.gemini', 'settings.json'), 'gemini', ['Notification', 'AfterAgent']],
];

function installSelf() {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (path.resolve(__dirname) !== home) {
    for (const asset of assets) fs.copyFileSync(path.join(__dirname, asset), path.join(home, asset));
  }
  return script;
}

function read(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}
function json(file) {
  try {
    const data = JSON.parse(read(file).replace(/^\uFEFF/, '').trim() || '{}');
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch { throw new Error('Invalid JSON, left unchanged: ' + file); }
}
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const record = file => path.join(home, 'backups', digest(file) + '.json');

// The first backup stays byte-for-byte intact across upgrades. Record the
// installed hash so uninstall can preserve edits made after setup.
function save(file, content) {
  const before = read(file);
  if (before === content) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backup = file + '.alektor-backup';
  const state = json(record(file));
  if (!state.installed) {
    state.created = !fs.existsSync(file);
    if (!state.created && !fs.existsSync(backup)) fs.writeFileSync(backup, before, { mode: 0o600, flag: 'wx' });
    if (!state.created) {
      state.original = digest(read(backup));
      // Older versions may have left a backup from before a user edit.
      if (state.original !== digest(before)) state.edited = true;
    }
  } else if (digest(before) !== state.installed) state.edited = true;
  fs.mkdirSync(path.dirname(record(file)), { recursive: true, mode: 0o700 });
  fs.writeFileSync(record(file), JSON.stringify({ ...state, installed: digest(content) }));
  fs.writeFileSync(file, content, { mode: 0o600 });
}
const stringify = data => JSON.stringify(data, null, 2) + '\n';

function hookCommand(kind) {
  // Use the absolute Node path under PowerShell even on a fresh install,
  // before GUI applications have inherited the updated PATH.
  if (process.platform === 'win32' && kind === 'claude') {
    const ps = value => "'" + fwd(value).replace(/'/g, "''") + "'";
    return '& ' + ps(process.execPath) + ' ' + ps(script) + ' hook claude';
  }
  const quote = value => '"' + fwd(value).replace(/["$`]/g, '\\$&') + '"';
  const node = process.platform === 'win32' ? 'node' : quote(process.execPath);
  return node + ' ' + quote(script) + ' hook ' + kind;
}

const projectCommand = 'node "$CLAUDE_PROJECT_DIR/.claude/alektor.cjs"';
const isOurs = h => /(?:^|[/\\])alektor\.js["']?\s+hook\s+(claude|codex-hook|gemini)$/.test(h?.command || '');
function stripHooks(hooks, matches = isOurs) {
  for (const [event, groups] of Object.entries(hooks || {})) {
    if (!Array.isArray(groups)) continue;
    const kept = groups.filter(group => {
      if (!Array.isArray(group?.hooks) || !group.hooks.some(matches)) return true;
      group.hooks = group.hooks.filter(h => !matches(h));
      return group.hooks.length;
    });
    if (kept.length) hooks[event] = kept;
    else if (groups.length) delete hooks[event];
  }
}

function addHooks(file, kind, events) {
  const data = json(file);
  data.hooks ??= {};
  if (Array.isArray(data.hooks) || typeof data.hooks !== 'object') throw new Error('Invalid hooks: ' + file);
  const cloud = kind === 'project';
  stripHooks(data.hooks, cloud ? h => h.command === projectCommand : isOurs);
  for (const event of events) {
    const handler = { type: 'command', command: cloud ? projectCommand : hookCommand(kind), timeout: 30 };
    if (kind === 'claude' && process.platform === 'win32') handler.shell = 'powershell';
    const group = { hooks: [handler] };
    if (kind === 'gemini') {
      group.matcher = '*';
      handler.name = 'alektor';
    }
    // Claude runs async hooks in the background. Start events must commit
    // their timestamps before a very short task can finish.
    if (cloud && !['UserPromptSubmit', 'SubagentStart'].includes(event)) handler.async = true;
    (data.hooks[event] ??= []).push(group);
  }
  if (cloud) fs.writeFileSync(file, stringify(data));
  else save(file, stringify(data));
}
function projectHooks(root) {
  const dir = path.join(root, '.claude');
  const file = path.join(dir, 'settings.json');
  const helper = path.join(dir, 'alektor.cjs');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(helper) && !read(helper).startsWith('// MIT. Also copied verbatim into .claude/')) {
    throw new Error('Refusing to overwrite an unrelated file: ' + helper);
  }
  json(file);
  fs.copyFileSync(path.join(__dirname, 'alerts.cjs'), helper);
  addHooks(file, 'project', claudeEvents);
}

const codexLine = 'notify = [' + [fwd(process.execPath), fwd(script), 'hook', 'codex'].map(s => JSON.stringify(s)).join(', ') + '] # alektor';
const ownNotify = /^\s*notify\s*=.*# alektor[ \t]*\r?$/m;
function setupCodex() {
  const raw = read(codexConfig);
  const top = raw.split(/^\s*\[/m, 1)[0];
  if (/^\s*notify\s*=/m.test(top) && !ownNotify.test(top)) return ' (existing notify kept, only approvals installed)';
  save(codexConfig, ownNotify.test(top) ? raw.replace(ownNotify, () => codexLine) : codexLine + '\n' + raw);
  return '';
}

// Claude Desktop's local stdio servers live in its data directory, not
// CLAUDE_CONFIG_DIR. See the Anthropic and Microsoft references in README.
function claudeDesktopFiles(platform, base) {
  const filename = 'claude_desktop_config.json';
  const standard = path.join(base, 'Claude', filename);
  if (platform !== 'win32') return [standard];

  const local = process.env.LOCALAPPDATA || path.join(user, 'AppData', 'Local');
  const packaged = path.join(local, 'Packages', 'Claude_pzs8sxrjxfjjc');
  if (!fs.existsSync(packaged)) return [standard];
  const redirected = path.join(packaged, 'LocalCache', 'Roaming', 'Claude', filename);
  // MSIX reads its private copy first, then falls back to the real AppData
  // file. Don't shadow an existing standard config with an empty new one.
  if (!fs.existsSync(standard)) return [redirected];
  return fs.existsSync(redirected) ? [redirected, standard] : [standard];
}

function mcpClients(platform = process.platform) {
  const base = platform === 'win32' ? process.env.APPDATA || path.join(user, 'AppData', 'Roaming')
    : platform === 'darwin' ? path.join(user, 'Library', 'Application Support')
      : process.env.XDG_CONFIG_HOME || path.join(user, '.config');
  return [
    ['Cursor', path.join(user, '.cursor/mcp.json')],
    ...claudeDesktopFiles(platform, base).map(file => ['Claude Desktop', file]),
    ['Windsurf', path.join(user, '.codeium/windsurf/mcp_config.json')],
    ['Gemini CLI', path.join(user, '.gemini/settings.json')],
    ['Grok Build', grokConfig],
    ['Copilot CLI', path.join(user, '.copilot/mcp-config.json'), 'mcpServers', { type: 'local', tools: ['*'] }],
    ['VS Code / Copilot', path.join(base, 'Code/User/mcp.json'), 'servers', { type: 'stdio' }],
  ];
}
const grokBlock = /^# alektor begin\r?\n\[mcp_servers\.alektor\]\r?\ncommand = .*\r?\nargs = .*\r?\n# alektor end\r?\n?/m;
function grokEntry() {
  const entry = mcpEntry();
  return '# alektor begin\n[mcp_servers.alektor]\ncommand = ' + JSON.stringify(entry.command)
    + '\nargs = ' + JSON.stringify(entry.args) + '\n# alektor end\n';
}
const ownMcp = entry => Array.isArray(entry?.args) && typeof entry.args[0] === 'string'
  && fwd(entry.args[0]) === fwd(script) && entry.args[1] === 'mcp';

// Only probe our own fixed command and arguments. Never execute arbitrary
// commands or adopt environment settings from an existing client config.
function verifyDesktopMcp(file) {
  const entry = json(file).mcpServers?.alektor;
  if (!ownMcp(entry) || entry.args.length !== 2 || typeof entry.command !== 'string'
      || fwd(entry.command) !== fwd(process.execPath)) return false;
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'alektor-check', version: '1' },
    } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ];
  const probe = spawnSync(process.execPath, [script, 'mcp'], {
    input: messages.map(m => JSON.stringify(m) + '\n').join(''),
    encoding: 'utf8', windowsHide: true, timeout: 5000,
  });
  if (probe.status !== 0) return false;
  const replies = probe.stdout.trim().split('\n').map(line => JSON.parse(line));
  return replies.some(r => r.id === 1 && r.result?.serverInfo?.name === 'alektor')
    && replies.some(r => r.id === 2 && r.result?.tools?.some(tool => tool.name === 'notify_user'));
}
function addMcp(file, key = 'mcpServers', extra) {
  if (file === grokConfig) {
    const raw = read(file).replace(grokBlock, '');
    if (/^\s*\[mcp_servers\.alektor\]/m.test(raw)) throw new Error('Existing Grok alektor entry kept');
    return save(file, raw + (raw && !raw.endsWith('\n') ? '\n' : '') + grokEntry());
  }
  const data = json(file);
  data[key] ??= {};
  if (Array.isArray(data[key]) || typeof data[key] !== 'object') throw new Error('Invalid ' + key + ' in ' + file);
  if (data[key].alektor && !ownMcp(data[key].alektor)) throw new Error('Existing alektor entry kept in ' + file);
  data[key].alektor = { ...data[key].alektor, ...mcpEntry(), ...extra };
  save(file, stringify(data));
}

function setup(target, platform = process.platform) {
  function step(label, fn) {
    try { console.log('✔ ' + label + (fn() || '')); }
    catch (e) { console.error('✘ ' + label + ': ' + e.message); process.exitCode = 1; }
  }
  for (const [name, file, kind, events] of hookAgents) {
    if (target !== 'all' && target !== kind.replace('-hook', '')) continue;
    if (target === 'all' && kind === 'gemini' && !fs.existsSync(path.dirname(file)) && !onPath(name)) continue;
    step(name + ' hooks ' + file, () => {
      addHooks(file, kind, events);
      if (kind === 'codex-hook') return setupCodex();
    });
  }
  for (const [name, file, key, extra] of mcpClients(platform)) {
    const desktop = name === 'Claude Desktop';
    if (target !== 'all' && target !== 'mcp' && !(desktop && ['chat', 'claude'].includes(target))) continue;
    // A fresh Windows/macOS install may have no settings directory yet.
    if (!(desktop && ['win32', 'darwin'].includes(platform)) && !fs.existsSync(path.dirname(file)) && !onPath(name)) continue;
    step(name + ' MCP ' + file, () => {
      if (!desktop) return addMcp(file, key, extra);
      addMcp(file, key, { command: process.execPath, args: [script, 'mcp'] });
      if (!verifyDesktopMcp(file)) throw new Error('Alektor did not advertise notify_user over stdio');
      return ' (notify_user verified)';
    });
  }
}

// A first-run CLI can be on PATH before it has created its settings folder.
const binaries = { 'Claude Code': 'claude', 'OpenAI Codex': 'codex', 'Gemini CLI': 'gemini', Cursor: 'cursor',
  Windsurf: 'windsurf', 'Grok Build': 'grok', 'Copilot CLI': 'copilot', 'VS Code / Copilot': 'code' };
function onPath(name) {
  if (!binaries[name]) return false;
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  return (process.env.PATH || '').split(path.delimiter).some(dir => extensions.some(ext => {
    try {
      const file = path.join(dir, binaries[name] + ext);
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch { return false; }
  }));
}
function detectAgents(platform = process.platform) {
  const agents = new Map();
  function inspect(name, file, label, check) {
    if (!fs.existsSync(path.dirname(file)) && !onPath(name)) return;
    if (!agents.has(name)) agents.set(name, []);
    let status;
    try { status = check() && assets.every(f => fs.existsSync(path.join(home, f))) ? 'installed' : 'missing'; }
    catch { status = 'invalid config'; }
    agents.get(name).push(label + ' ' + status);
  }
  for (const [name, file, kind, events] of hookAgents) {
    inspect(name, file, 'hooks', () => {
      const data = json(file);
      if (data.disableAllHooks) return false;
      return events.every(event => data.hooks?.[event]?.some(g => g.hooks?.some(h => h.command === hookCommand(kind))));
    });
    if (kind === 'codex-hook') inspect(name, codexConfig, 'notify', () => read(codexConfig).includes(codexLine));
  }
  for (const [name, file, key = 'mcpServers'] of mcpClients(platform)) {
    if (name === 'Claude Desktop') {
      inspect(name, file, 'MCP', () => verifyDesktopMcp(file));
      if (agents.has(name)) agents.get(name).push(file);
    } else {
      inspect(name, file, 'MCP', () => file === grokConfig ? read(file).includes(grokEntry()) : ownMcp(json(file)[key]?.alektor));
    }
  }
  return agents;
}

function uninstall(platform = process.platform) {
  const clients = mcpClients(platform);
  const files = new Set([codexConfig, ...hookAgents.map(a => a[1]), ...clients.map(c => c[1])]);
  const removed = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try {
      const state = json(record(file));
      const raw = read(file);
      const backup = file + '.alektor-backup';
      if (state.installed === digest(raw) && !state.edited && state.created) {
        fs.unlinkSync(file);
      } else if (state.installed === digest(raw) && !state.edited && state.original === digest(read(backup)) && fs.existsSync(backup)) {
        fs.copyFileSync(backup, file);
      } else {
        let cleaned;
        if (file === codexConfig) cleaned = raw.replace(ownNotify, '');
        else if (file === grokConfig) cleaned = raw.replace(grokBlock, '');
        else {
          const data = json(file);
          const before = stringify(data);
          if (hookAgents.some(a => a[1] === file)) stripHooks(data.hooks);
          const key = clients.find(c => c[1] === file)?.[2] || 'mcpServers';
          if (ownMcp(data[key]?.alektor)) delete data[key].alektor;
          cleaned = stringify(data);
          if (cleaned === before) continue;
        }
        if (cleaned === raw) continue;
        fs.writeFileSync(file, cleaned);
      }
      fs.rmSync(record(file), { force: true });
      removed.push(file);
    } catch (e) { console.error('Could not restore ' + file + ': ' + e.message); process.exitCode = 1; }
  }
  return removed;
}

function removeInstalledFiles() {
  const wrapper = path.join(user, '.local', 'bin', 'alektor');
  if (read(wrapper).startsWith('#!/usr/bin/env bash\n# Alektor installer\n')) fs.unlinkSync(wrapper);
  const mac = path.join(user, 'Desktop', 'Alektor Uninstall.command');
  const uninstaller = path.join(home, 'uninstall.command');
  if (fs.existsSync(uninstaller) && read(mac) === read(uninstaller)) fs.unlinkSync(mac);
  for (const file of [...assets, 'uninstall.command']) fs.rmSync(path.join(home, file), { force: true });
  if (process.execPath === path.join(home, 'node')) fs.unlinkSync(process.execPath);
}

module.exports = { removeInstalledFiles, installSelf, setup, mcpEntry, detectAgents, projectHooks, uninstall, assets };
