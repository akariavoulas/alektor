'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { read, json, parse, patch, save, digest, record, snapshot, atomic } = require('./settings');
const { discover, claudeProfiles, desktop, codex } = require('./discovery');
const { controller, synchronize } = require('./claude');
const { clientId, saveReport, observed } = require('./connections');
const { spawnSync } = require('node:child_process');
const { home, claudeEvents, setEnabled } = require('./alerts.cjs');
const cliAdapters = require('./cli-adapters');
const user = os.homedir();
const script = path.join(home, 'alektor.js');
const assets = ['alektor.js', 'alerts.cjs', 'desktop.js', 'integrations.js', 'windows.ps1', 'tray.ps1', 'sensor.js', 'task-state.js', 'event-broker.js', 'agent-profiles.json', 'cli-adapters.js',
  'health.js', 'labels.js', 'reporting.js', 'vigla-node.mjs',
  'AlektorShortcut.cs', 'delivery.ps1', 'settings.js', 'discovery.js', 'connections.js', 'claude.js', 'claude.ps1', 'toast.ps1', 'notification.jxa'];
const fwd = p => p.replace(/\\/g, '/');
const mcpEntry = () => ({ command: fwd(process.execPath), args: [fwd(script), 'mcp'] });
const codexSettings = hooksFile => path.join(path.dirname(hooksFile), 'config.toml');
function installSelf() {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (path.resolve(__dirname) !== home) {
    for (const asset of assets) fs.copyFileSync(path.join(__dirname, asset), path.join(home, asset));
  }
  return script;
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
const qwenCommand = h => h?.name === 'alektor' && h.command === process.execPath &&
  JSON.stringify(h.args) === JSON.stringify([script, 'hook', 'qwen']);
const isOurs = h => qwenCommand(h) || /(?:^|[/\\])alektor\.js["']?\s+hook\s+(claude|codex-hook|gemini)$/.test(h?.command || '');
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
  const before = fs.existsSync(file) ? read(file) : null;
  const data = parse(before ?? '{}', file).data;
  const initial = JSON.stringify(data.hooks);
  data.hooks ??= {};
  if (Array.isArray(data.hooks) || typeof data.hooks !== 'object') throw new Error('Invalid hooks: ' + file);
  const cloud = kind === 'project';
  stripHooks(data.hooks, cloud ? h => h.command === projectCommand : isOurs);
  for (const event of events) {
    const handler = { type: 'command', command: cloud ? projectCommand : hookCommand(kind), timeout: 30 };
    if (kind === 'claude' && process.platform === 'win32') handler.shell = 'powershell';
    const group = { hooks: [handler] };
    if (kind === 'qwen') {
      Object.assign(handler, { name: 'alektor', command: process.execPath, args: [script, 'hook', 'qwen'] });
      if (event === 'PermissionRequest') group.matcher = '*';
    }
    if (kind === 'gemini') {
      handler.timeout = 10000; // Gemini uses milliseconds.
      group.matcher = '*';
      handler.name = 'alektor';
    }
    // Claude runs async hooks in the background. Start events must commit
    // their timestamps before a very short task can finish.
    if (cloud && !['UserPromptSubmit', 'SubagentStart'].includes(event)) handler.async = true;
    (data.hooks[event] ??= []).push(group);
  }
  if (cloud) fs.writeFileSync(file, stringify(data));
  else if (JSON.stringify(data.hooks) !== initial) save(file, patch(before ?? '{}', file, ['hooks'], data.hooks), before);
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
const foreignNotify = ' (existing notify kept, only approvals installed)';
const passedNotify = ' (notify is passed on to Alektor by another program)';
const samePath = (a, b) => typeof a === 'string' &&
  (process.platform === 'win32' ? fwd(a).toLowerCase() === fwd(b).toLowerCase() : a === b);

// The Codex desktop app puts a program of its own in "notify" and hands it the
// command that was there before, to run next. Our command inside such a line is
// a working connection while both programs exist. Anything that cannot be read
// with certainty stays a foreign notify, which is never touched.
function codexNotify(raw) {
  const top = raw.split(/^\s*\[/m, 1)[0];
  if (ownNotify.test(top)) return 'own';
  if (!/^\s*notify\s*=/m.test(top)) return 'none';
  let list;
  try { list = JSON.parse(/^[ \t]*notify[ \t]*=[ \t]*(\[.*\])[ \t]*\r?$/m.exec(top)[1]); } catch { return 'foreign'; }
  if (!Array.isArray(list) || !list.length || !list.every(item => typeof item === 'string')) return 'foreign';
  if (path.isAbsolute(list[0]) && !fs.existsSync(list[0])) return 'foreign';
  return list.slice(1).some(item => {
    let next;
    try { next = JSON.parse(item); } catch { return false; }
    return Array.isArray(next) && next.length === 4 && typeof next[0] === 'string' && fs.existsSync(next[0])
      && samePath(next[1], script) && next[2] === 'hook' && next[3] === 'codex';
  }) ? 'passed' : 'foreign';
}
function setupCodex(codexConfig) {
  const raw = read(codexConfig);
  const kind = codexNotify(raw);
  if (kind === 'foreign') return foreignNotify;
  if (kind === 'passed') return passedNotify;
  save(codexConfig, kind === 'own' ? raw.replace(ownNotify, () => codexLine) : codexLine + '\n' + raw, fs.existsSync(codexConfig) ? raw : null);
  return '';
}

function claudeDesktopFiles(platform, base) {
  return claudeProfiles(platform, base).targets;
}

const grokBlock = /^# alektor begin\r?\n\[mcp_servers\.alektor\]\r?\ncommand = .*\r?\nargs = .*\r?\n# alektor end\r?\n?/m;
function grokEntry(entry) {
  return '# alektor begin\n[mcp_servers.alektor]\ncommand = ' + JSON.stringify(entry.command)
    + '\nargs = ' + JSON.stringify(entry.args) + '\n# alektor end\n';
}
const ownMcp = entry => Array.isArray(entry?.args) && typeof entry.args[0] === 'string'
  && fwd(entry.args[0]) === fwd(script) && entry.args[1] === 'mcp';

// Only probe our own fixed command and arguments. Never execute arbitrary
// commands or adopt environment settings from an existing client config.
function probe(args) {
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'alektor-check', version: '1' },
    } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ];
  const result = spawnSync(process.execPath, args, {
    input: messages.map(m => JSON.stringify(m) + '\n').join(''),
    encoding: 'utf8', windowsHide: true, timeout: 5000,
  });
  if (result.status !== 0) return false;
  const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  return replies.some(r => r.id === 1 && r.result?.serverInfo?.name === 'alektor')
    && replies.some(r => r.id === 2 && r.result?.tools?.some(tool => tool.name === 'notify_user'));
}
const desktopEntry = { command: process.execPath, args: [script, 'mcp'], env: { ALEKTOR_MCP_SOURCE: 'claude-chat' } };
function entryFor({ name, file, extra }) {
  if (name === desktop) return desktopEntry;
  const entry = mcpEntry();
  entry.args.push('--agent=' + clientId(file));
  return { ...entry, ...extra };
}

function mcpPlan(client, enabled = true) {
  const { name, file, key = 'mcpServers', jsonc } = client;
  const before = fs.existsSync(file) ? read(file) : null;
  const expected = entryFor(client);
  if (key === 'toml') {
    const raw = before ?? '';
    if (raw.includes(grokEntry(expected))) return;
    const clean = raw.replace(grokBlock, '');
    if (/^\s*\[mcp_servers\.alektor\]/m.test(clean)) throw new Error('Existing Grok alektor entry kept');
    return () => save(file, clean + (clean && !clean.endsWith('\n') ? '\n' : '') + grokEntry(expected), before);
  }
  const text = before ?? '{}';
  const data = parse(text, file, jsonc).data;
  const current = data[key]?.alektor;
  if (current !== undefined && !ownMcp(current)) throw new Error('Existing alektor entry kept in ' + file);
  const desired = enabled ? { ...current, ...expected } : undefined;
  if (enabled && name === desktop) desired.env = { ...current?.env, ...expected.env };
  let updated = patch(text, file, [key, 'alektor'], desired, jsonc);
  if (JSON.stringify(current) === JSON.stringify(desired)) return;
  // Older clients expect BOM-free JSON. Their original backup keeps the BOM.
  if (name === desktop && !/[\\/]Claude-Data[\\/]/i.test(file)) updated = updated.replace(/^\uFEFF/, '');
  parse(updated, file, jsonc);
  return () => save(file, updated, before, name === desktop);
}

function desktopFiles(platform, enabled) {
  const files = claudeDesktopFiles(platform);
  if (enabled) return files;
  // A v2.1 install may also have an Alektor entry in the older MSIX store.
  for (const file of claudeProfiles(platform).all) {
    if (!files.includes(file) && fs.existsSync(file) && ownMcp(json(file).mcpServers?.alektor)) files.push(file);
  }
  return files.filter(fs.existsSync);
}

function updateDesktop(platform, enabled, { host = controller, silent = false, repair = false, upgrade = false } = {}) {
  const plans = () => desktopFiles(platform, enabled).map(file => mcpPlan({ name: desktop, file }, enabled)).filter(Boolean);
  const result = synchronize({
    // The previous MCP process can still be running the old JavaScript
    // even when an upgrade leaves identical command and arguments.
    host, silent, reload: enabled && (repair || upgrade), plan: plans,
    verify: () => !plans().length && (!enabled || probe(desktopEntry.args)),
  });
  const files = desktopFiles(platform, enabled);
  if (repair && host && !silent) host.message(result === 'retried'
    ? 'Η ρύθμιση του Claude αποθηκεύτηκε με τη δεύτερη προσπάθεια.'
    : enabled ? 'Η ρύθμιση του Claude αποθηκεύτηκε και το notify_user ελέγχθηκε τοπικά.' : 'Οι συνομιλίες είναι ανενεργές.');
  return { files, result };
}

const enabled = channel => !['off', 'off-' + channel].some(f => fs.existsSync(path.join(home, f)));
function switchChannel(enabled, channel, platform = process.platform, host = controller) {
  // Sensor installations keep MCP registered independently of the two mute flags.
  if (fs.existsSync(path.join(home, 'sensor-installed'))) return setEnabled(enabled, channel);
  if ((!channel || channel === 'chat') && discover(platform).hasDesktop) {
    if (enabled && !fs.existsSync(script)) installSelf();
    try {
      const { result } = updateDesktop(platform, enabled, { host });
      if (result === 'retried') host?.message('Η ρύθμιση του Claude αποθηκεύτηκε με τη δεύτερη προσπάθεια.');
    } catch (e) {
      host?.message('Δεν ολοκληρώθηκε η αλλαγή στο Claude Desktop.\n' + e.message);
      throw e;
    }
  }
  setEnabled(enabled, channel);
}

function hooksOk({ file, events, kind }) {
  const data = json(file);
  if (data.disableAllHooks) return false;
  return events.every(event => data.hooks?.[event]?.some(g => g.hooks?.some(h => kind === 'qwen' ? qwenCommand(h) : h.command === hookCommand(kind))));
}

function setup(target, platform = process.platform, options = {}) {
  const { automatic, silent, host = platform === 'win32' ? controller : null } = options;
  const { hooks, adapters, clients, hasDesktop } = discover(platform);
  const rows = [];
  function step(label, row, fn) {
    try {
      const message = fn();
      rows.push(row);
      if (!silent) console.log('✔ ' + label + (message || ''));
    } catch (e) {
      row.state = 'failed';
      if (row.name === desktop) {
        row.message = /^[Α-Ω]/.test(e.message) ? e.message : 'Το Claude έχει μη έγκυρες ή ασύμβατες ρυθμίσεις.';
        if (!automatic && !silent) host?.message(row.message);
      }
      rows.push(row);
      if (!silent) console.error('✘ ' + label + ': ' + e.message);
      if (!automatic) process.exitCode = 1;
    }
  }
  function ensure(apply, check) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = apply();
        if (check()) return result;
      } catch (e) {
        if (attempt || !['EBUSY', 'EPERM', 'EAGAIN'].includes(e.code)) throw e;
      }
    }
    throw new Error('Configuration verification failed after retry');
  }
  for (const hook of hooks) {
    const { name, file, kind, events, found } = hook;
    if (target !== 'all' && target !== kind.replace('-hook', '')) continue;
    if (!found && (automatic || (target === 'all' && ['gemini', 'qwen'].includes(kind)))) continue;
    const row = { name, file, id: kind, state: enabled('code') ? 'ready' : 'off' };
    step(name + ' hooks ' + file, row, () => {
      if (json(file).disableAllHooks) throw new Error('Hooks disabled by host');
      ensure(() => addHooks(file, kind, events), () => hooksOk(hook));
      if (name === codex) {
        const codexConfig = codexSettings(file);
        for (let attempt = 0; attempt < 2; attempt++) {
          const kept = setupCodex(codexConfig);
          if (kept === foreignNotify) {
            rows.push({ name, file: codexConfig, state: 'failed' });
            return kept;
          }
          if (kept || read(codexConfig).includes(codexLine)) {
            rows.push({ name, file: codexConfig, id: 'codex', state: row.state });
            return kept;
          }
        }
        throw new Error('Codex notify did not persist');
      }
    });
  }
  for (const adapter of adapters) {
    const { name, kind, file, found } = adapter;
    if (target !== kind && (target !== 'all' || !found)) continue;
    const row = { name, file, id: kind, state: enabled('code') ? 'ready' : 'off' };
    step(name + ' notifications ' + file, row, () => cliAdapters.install(adapter));
  }
  const chat = enabled('chat');
  if (['all', 'mcp', 'chat', 'claude'].includes(target)
      && (hasDesktop || (!automatic && ['win32', 'darwin'].includes(platform)))) {
    const row = { name: desktop, id: 'desktop', state: chat ? 'ready' : 'off' };
    step(desktop + ' MCP', row, () => {
      const sensor = fs.existsSync(path.join(home, 'sensor-installed'));
      if (sensor && !chat) return 'muted';
      const { files, result } = updateDesktop(platform, chat, {
        silent: silent || (sensor && automatic), host, repair: target === 'chat', upgrade: automatic && !silent && !sensor,
      });
      row.file = files[0];
      if (result === 'pending') row.state = 'pending';
      if (result === 'retried') row.retried = true;
      return ' ' + files.join(', ') + (row.state === 'ready' ? ' (notify_user verified)' : ' (' + row.state + ')');
    });
  }
  if (target === 'all' || target === 'mcp') {
    for (const client of clients) {
      const { name, file } = client;
      const row = { name, file, id: clientId(file), state: chat ? 'ready' : 'off' };
      step(name + ' MCP ' + file, row, () => {
        ensure(() => mcpPlan(client)?.(), () => !mcpPlan(client) && probe(entryFor(client).args));
        return ' (notify_user verified)';
      });
    }
  }
  if (automatic) saveReport(rows, silent);
  return rows;
}

function claudeDiagnostics(platform = process.platform, host = controller) {
  const { targets, all } = claudeProfiles(platform);
  let status = 'not checked on this platform';
  try { if (host) status = host.running() ? 'running' : 'stopped'; } catch { status = 'unknown'; }
  const lines = ['Claude.exe — ' + status];
  for (const file of all) {
    let details = 'absent';
    if (fs.existsSync(file)) {
      try {
        const entry = json(file).mcpServers?.alektor;
        details = 'exists, alektor ' + (entry === undefined ? 'absent' : ownMcp(entry) ? 'present' : 'conflict');
      } catch { details = 'exists, invalid JSON'; }
    }
    lines.push((targets.includes(file) ? 'Primary' : 'Other') + ' · ' + file + ' — ' + details);
  }
  return lines;
}

function detectAgents(platform = process.platform) {
  const { hooks, adapters, clients, profiles, hasDesktop } = discover(platform);
  const agents = new Map();
  function inspect(name, file, label, check, id) {
    if (!agents.has(name)) agents.set(name, []);
    let status;
    try { status = check() && assets.every(f => fs.existsSync(path.join(home, f))) ? 'installed' : 'missing'; }
    catch { status = 'invalid config'; }
    const seen = status === 'installed' && id && observed(id, file);
    agents.get(name).push(label + ' ' + status + (seen ? ' (host contact observed)' : '') + ' · ' + file);
  }
  for (const hook of hooks.filter(h => h.found)) {
    const { name, file, kind } = hook;
    inspect(name, file, 'hooks', () => hooksOk(hook), kind);
    if (name === codex) {
      const settings = codexSettings(file);
      inspect(name, settings, 'notify', () => read(settings).includes(codexLine) || codexNotify(read(settings)) === 'passed', 'codex');
    }
  }
  for (const a of adapters.filter(a => a.found))
    inspect(a.name, a.file, 'hooks', () => cliAdapters.installed(a), a.kind);
  if (hasDesktop) for (const file of profiles.targets) clients.push({ name: desktop, file });
  for (const client of clients) {
    const { name, file } = client;
    inspect(name, file, 'MCP', () => !mcpPlan(client) && probe(entryFor(client).args), name === desktop ? 'desktop' : clientId(file));
  }
  return agents;
}

function uninstall(platform = process.platform) {
  const { hooks, adapters, clients, profiles } = discover(platform);
  for (const file of profiles.all) clients.push({ name: desktop, file, key: 'mcpServers' });
  const configs = new Set(hooks.filter(h => h.name === codex).map(h => codexSettings(h.file)));
  const files = new Set([...configs, ...hooks.map(a => a.file), ...clients.map(c => c.file)]);
  const removed = [];
  for (const adapter of adapters) {
    try { if (cliAdapters.remove(adapter)) removed.push(adapter.file); }
    catch (e) { console.error('Could not restore ' + adapter.file + ': ' + e.message); process.exitCode = 1; }
  }
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try {
      const client = clients.find(c => c.file === file);
      const state = json(record(file));
      const raw = read(file);
      const backup = state.private ? record(file).replace(/\.json$/, '-' + state.original + '.json') : file + '.alektor-backup';
      const unchanged = state.installed === digest(raw) && !state.edited;
      if (client?.name === desktop) {
        parse(raw, file);
        if (!state.installed && !ownMcp(json(file).mcpServers?.alektor)) continue;
        snapshot(file, raw);
      }
      if (unchanged && state.created) {
        fs.unlinkSync(file);
      } else if (unchanged && fs.existsSync(backup) && state.original === digest(read(backup))) {
        atomic(file, read(backup), raw);
      } else {
        let cleaned = raw;
        if (configs.has(file)) cleaned = raw.replace(ownNotify, '');
        else if (client?.key === 'toml') cleaned = raw.replace(grokBlock, '');
        else {
          const data = parse(raw, file, client?.jsonc).data;
          if (hooks.some(a => a.file === file)) {
            const before = JSON.stringify(data.hooks);
            stripHooks(data.hooks);
            if (before !== JSON.stringify(data.hooks)) cleaned = patch(cleaned, file, ['hooks'], data.hooks);
          }
          if (client && ownMcp(data[client.key]?.alektor)) {
            cleaned = patch(cleaned, file, [client.key, 'alektor'], undefined, client.jsonc);
            parse(cleaned, file, client.jsonc);
          }
        }
        if (cleaned !== raw) atomic(file, cleaned, raw);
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
  for (const file of [...assets, 'sensor-installed', 'sensor-pipe', 'uninstall.command', 'agents.json', 'installer-report.json',
    'health.json', 'labels.json', 'labels.json.previous', 'labels-state.json']) fs.rmSync(path.join(home, file), { force: true });
  if (process.execPath === path.join(home, 'node')) fs.unlinkSync(process.execPath);
}

module.exports = { removeInstalledFiles, installSelf, setup, mcpEntry, detectAgents, projectHooks, uninstall, assets,
  switchChannel, claudeDiagnostics, claudeDesktopFiles, updateDesktop, codexNotify };
