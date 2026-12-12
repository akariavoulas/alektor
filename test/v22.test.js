'use strict';
const { workerEnv } = require('./workers.cjs');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const cli = path.join(root, 'bin/alektor.js');
const filename = 'claude_desktop_config.json';
const current = 'Local/Claude-Data/claude_pzs8sxrjxfjjc/' + filename;
const classic = 'Roaming/Claude/' + filename;
const legacy = 'Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/' + filename;
const read = f => fs.readFileSync(f, 'utf8');
const mkdir = dir => fs.mkdirSync(dir, { recursive: true });
const json = f => JSON.parse(read(f).replace(/^\uFEFF/, ''));
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor Ελληνικά '));
  const file = f => path.join(home, f);
  const old = { ...process.env };
  Object.assign(process.env, {
    ...workerEnv(home), HOME: home, USERPROFILE: home, LOCALAPPDATA: file('Local'), APPDATA: file('Roaming'),
    XDG_CONFIG_HOME: file('cfg'), PATH: home, CODEX_HOME: file('custom/codex'),
    CLAUDE_CONFIG_DIR: file('custom/claude'), COPILOT_HOME: file('custom/copilot'),
    GEMINI_CLI_HOME: home, GROK_HOME: file('.grok'), ALEKTOR_MODE: 'off',
    ProgramFiles: file('programs'), 'ProgramFiles(x86)': file('programs86'),
  });
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
    fs.rmSync(home, { recursive: true, force: true });
  });
  for (const id of Object.keys(require.cache)) if (id.startsWith(path.join(root, 'bin') + path.sep)) delete require.cache[id];
  require('../bin/claude').controller = null;
  const api = require('../bin/integrations');
  const script = api.installSelf();
  function write(f, text = '{}') {
    mkdir(path.dirname(file(f)));
    fs.writeFileSync(file(f), text);
    return file(f);
  }
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: 'pipe', timeout: 15000 });
  const automatic = (host = null, silent = true) => api.setup('all', 'win32', { automatic: true, silent, host });
  const update = (enabled, host = null) => api.updateDesktop('win32', enabled, { host });
  return { api, file, write, run, automatic, update, script };
}

test('Claude-Data wins over both older configs, preserves every unrelated byte and saves private snapshots', t => {
  const { api, file, write, update } = fixture(t);
  const extra = 'Local/Claude-Data/Another profile/' + filename;
  const raw = '\uFEFF{\r\n "id": 90071992547409931234, "odd": [{"q":"}\\\"[,"},false], "a": "' +
    'x'.repeat(47000) + '", "mcpSe\\u0072vers": { "other" : {"args":[1,2], "id":"\\u0041"} }, "theme": "dark"\r\n}\r\n';
  const config = write(current, raw);
  const second = write(extra, '{ "a": 22 }');
  mkdir(file('Local/Claude-Data/empty'));
  for (const old of [classic, legacy]) write(old, '{"old":true}');
  assert.deepEqual(new Set(api.claudeDesktopFiles('win32')), new Set([config, second]));
  const result = update(true);
  assert.equal(result.result, 'ok');
  const data = json(config);
  const added = ',"alektor":' + JSON.stringify(data.mcpServers.alektor);
  assert.equal(read(config).replace(added, ''), raw);
  assert.ok(json(second).mcpServers.alektor);
  assert.equal(fs.existsSync(config + '.alektor-backup'), false);
  assert.deepEqual(fs.readdirSync(file('Local/Claude-Data/empty')), []);
  for (const old of [classic, legacy]) assert.equal(read(file(old)), '{"old":true}');
  const dir = file('.alektor/backups');
  assert.ok(fs.readdirSync(dir).some(f => read(path.join(dir, f)) === raw));
  const written = fs.statSync(config).mtimeMs;
  update(true);
  assert.equal(fs.statSync(config).mtimeMs, written);
  const doctor = api.claudeDiagnostics('win32', { running: () => true }).join('\n');
  assert.match(doctor, /Claude.exe — running/);
  assert.ok(doctor.includes(config + ' — exists, alektor present'));
  assert.ok(doctor.includes(file(legacy) + ' — exists, alektor absent'));
  assert.match(doctor, /empty.* — absent/);
  assert.ok(!doctor.includes('900719925474'));
  api.switchChannel(false, 'code', 'win32', null);
  assert.ok(json(config).mcpServers.alektor);
  api.switchChannel(false, 'chat', 'win32', null);
  assert.equal(read(config), raw);
  assert.ok(fs.existsSync(file('.alektor/off-chat')));
  api.switchChannel(true, 'chat', 'win32', null);
  assert.ok(json(config).mcpServers.alektor);
  assert.ok(fs.existsSync(file('.alektor/off-code')));
  fs.writeFileSync(config, read(config).replace('"dark"', '"blue"'));
  api.uninstall('win32');
  assert.equal(read(config), raw.replace('"dark"', '"blue"'));
  assert.equal(read(second), '{ "a": 22 }');
});

test('rejects broken, empty, ambiguous, conflicting and invalid UTF-8 profiles before touching any', t => {
  const { file, write, update } = fixture(t);
  const good = write('Local/Claude-Data/AAA/' + filename, '{}');
  for (const invalid of ['{broken', '', 'null', '[]', '{"mcpServers":[]}', '{"mcpServers":null}',
    '{"mcpServers":{},"mcpServers":{}}', '{"mcpServers":{"alektor":{"command":"foreign"}}}',
    '{"mcpServers":{/* comment */}}', Buffer.from([123,34,120,34,58,34,255,34,125])]) {
    const config = write(current, invalid);
    assert.throws(() => update(true), /Invalid|Duplicate|Existing/);
    assert.deepEqual(fs.readFileSync(config), Buffer.from(invalid));
    assert.equal(read(good), '{}');
    assert.equal(fs.existsSync(file('.alektor/backups')), false);
  }
});

test('racing writes and failed backups never replace the live file or leave temporary files', t => {
  const { file, write, update } = fixture(t);
  const config = write(current);
  const { atomic } = require('../bin/settings');
  assert.throws(() => atomic(config, '{"new":1}', '{"old":0}'), /changed/);
  write('.alektor/backups', 'blocked');
  assert.throws(() => update(true));
  assert.equal(read(config), '{}');
  assert.deepEqual(fs.readdirSync(path.dirname(file(current))), [filename]);
});

function runningHost(onReopen, onClose) {
  let open = true;
  const events = [];
  return {
    events, running: () => open,
    close(attempt) { events.push('quit' + attempt); open = false; onClose?.(); return 'Claude.exe'; },
    reopen(target) {
      assert.equal(target, 'Claude.exe');
      events.push('start');
      open = true;
      onReopen?.(events.length / 2);
    },
  };
}

test('reads fresh settings after exit, relaunches, verifies and retries once for ON and OFF', t => {
  const { write, update, api } = fixture(t);
  const config = write(current);
  const host = runningHost(count => {
    if (count === 1) write(current, '{"latest":true}');
  }, () => {
    const data = json(config);
    write(current, JSON.stringify({ ...data, savedOnQuit: true }));
  });
  const [row] = api.setup('chat', 'win32', { host: { ...host, message() {} } });
  assert.equal(row.retried, true);
  assert.deepEqual(host.events, ['quit0', 'start', 'quit1', 'start']);
  const installed = read(config);
  assert.ok(json(config).latest && json(config).savedOnQuit);
  const off = runningHost(count => { if (count === 1) write(current, installed); });
  assert.equal(update(false, off).result, 'retried');
  assert.deepEqual(off.events, ['quit0', 'start', 'quit1', 'start']);
  assert.ok(!json(config).mcpServers.alektor);
});

test('cancel leaves the switch alone, persistent rewrites stop after one retry and errors still reopen Claude', t => {
  const { api, file, write, update } = fixture(t);
  const config = write(current);
  update(true);
  const host = { running: () => true, close() { throw new Error('cancel'); }, message() {} };
  assert.throws(() => api.switchChannel(false, 'chat', 'win32', host), /cancel/);
  assert.ok(json(config).mcpServers.alektor);
  assert.ok(!fs.existsSync(file('.alektor/off-chat')));
  write(current);
  const loop = runningHost(() => write(current));
  assert.throws(() => update(true, loop), /δύο προσπάθειες/);
  assert.equal(loop.events.length, 4);
  const invalid = runningHost(null, () => write(current, '{broken'));
  assert.throws(() => update(true, invalid), /Invalid JSON/);
  assert.equal(read(config), '{broken');
  assert.deepEqual(invalid.events, ['quit0', 'start']);
});

test('unattended recheck discovers the moved profile and repairs resets, without prompts, restarts or unmuting', t => {
  const { api, write, automatic } = fixture(t);
  const old = write(legacy);
  automatic();
  assert.ok(json(old).mcpServers.alektor);
  const config = write(current);
  const host = runningHost();
  assert.equal(automatic(host)[0].state, 'pending');
  assert.deepEqual(host.events, []);
  assert.equal(read(config), '{}');
  automatic();
  assert.ok(json(config).mcpServers.alektor);
  write(current, '{"reset":true}');
  automatic();
  assert.ok(json(config).reset && json(config).mcpServers.alektor);
  api.switchChannel(false, 'chat', 'win32', null);
  automatic();
  assert.ok(!json(config).mcpServers.alektor && !json(old).mcpServers.alektor);
});

function contact(config, client) {
  const input = [
    { method: 'initialize', id: 1, params: { clientInfo: { name: client } } },
    { method: 'notifications/initialized' },
    { method: 'tools/list', id: 2 },
  ].map(msg => JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n').join('');
  const responses = execFileSync(config.command, config.args, { input, encoding: 'utf8', timeout: 10000 });
  assert.equal(JSON.parse(responses.trim().split('\n')[1]).result.tools[0].name, 'notify_user');
}

test('discover apps, overridden roots, editor profiles, plugins, and schema-matched MCP clients, and distinguish host contact from probes', t => {
  const { file, write, automatic, api, run } = fixture(t);
  for (const dir of ['custom/claude', 'Local/Packages/OpenAI.Codex_new/LocalState/.codex', '.gemini', 'Local/Programs/Cursor', 'Roaming/Windsurf',
    'custom/copilot', '.grok', '.kiro/settings', '.qwen', '.lmstudio', '.aws/amazonq', '.gemini/antigravity',
    'Roaming/Code/User/profiles/abc', 'Roaming/Code - Insiders/User', 'Roaming/VSCodium/User',
    'Roaming/Code/User/globalStorage/saoudrizwan.claude-dev', 'Roaming/Code/User/globalStorage/rooveterinaryinc.roo-cline',
    'Roaming/Code/User/globalStorage/kilocode.kilo-code']) mkdir(file(dir));
  const config = write(current);
  const extra = write('Roaming/OtherAI/profiles/A/mcp.json', '{"mcpServers":{"other":{}}}');
  const unrelated = write('Roaming/Library/mcp.json', '{"something":true}');
  const outside = write('Project/mcp.json', '{"mcpServers":{}}');
  const editor = write('Roaming/Code/User/profiles/abc/mcp.json', '{ // hi\n"servers": { "one": {}, }, }');
  const zed = write('Roaming/Zed/settings.json', '{/* foo */"ui_font_size":16,}');
  const rows = automatic();
  assert.ok(rows.every(r => r.state === 'ready'), JSON.stringify(rows));
  for (const name of ['Claude Desktop', 'OpenAI Codex', 'Gemini CLI', 'Claude Code', 'VS Code / Copilot', 'VS Code Insiders',
    'VSCodium', 'Cline', 'Kilo Code', 'Roo Code', 'Cursor', 'Windsurf', 'Grok Build', 'Copilot CLI', 'Kiro', 'Amazon Q',
    'Qwen Code', 'Antigravity', 'LM Studio', 'OtherAI', 'Zed']) assert.ok(rows.some(r => r.name === name), name);
  assert.match(read(file('custom/codex/config.toml')), /# alektor/);
  assert.match(read(file('Local/Packages/OpenAI.Codex_new/LocalState/.codex/config.toml')), /# alektor/);
  assert.ok(json(file('custom/claude/settings.json')).hooks.Stop);
  assert.equal(json(file('custom/copilot/mcp-config.json')).mcpServers.alektor.type, 'local');
  assert.equal(read(unrelated), '{"something":true}');
  assert.equal(read(outside), '{"mcpServers":{}}');
  const { json: parseJSON } = require('../bin/settings');
  assert.equal(parseJSON(editor, true).servers.alektor.type, 'stdio');
  assert.ok(parseJSON(zed, true).context_servers.alektor);
  assert.match(read(editor), /\/\/ hi/);
  assert.doesNotMatch(run('_summary'), /Επιβεβαιωμένη/);
  contact(json(config).mcpServers.alektor, 'Claude Desktop');
  contact(json(extra).mcpServers.alektor, 'OtherAI');
  const summary = run('_summary');
  assert.match(summary, /Επιβεβαιωμένη επικοινωνία .*Claude Desktop.*OtherAI/);
  assert.doesNotMatch(summary, /Επιβεβαιωμένη επικοινωνία .*Cursor/);
  assert.ok(!summary.includes(file('Roaming')));
  api.uninstall('win32');
  assert.equal(read(editor), '{ // hi\n"servers": { "one": {}, }, }');
  assert.equal(read(zed), '{/* foo */"ui_font_size":16,}');
  assert.equal(read(extra), '{"mcpServers":{"other":{}}}');
});

test('installer isolates broken clients and preserves the successful ones', t => {
  const { file, write, automatic, run } = fixture(t);
  const broken = write(current, '{broken');
  write('.cursor/mcp.json');
  write('custom/claude/settings.json', '{"disableAllHooks":true}');
  const statuses = automatic();
  assert.equal(statuses.filter(row => row.state === 'failed').length, 2);
  assert.equal(read(broken), '{broken');
  assert.ok(json(file('.cursor/mcp.json')).mcpServers.alektor);
  assert.match(run('_summary'), /Δεν ολοκληρώθηκε.*Claude Code.*Claude Desktop/);
  assert.match(run('doctor', '--no-test'), /Claude.exe.*\n/);
});

test('Windows Startup tray schedules hidden checks and installer has one Greek result summary', () => {
  const tray = read(path.join(root, 'bin/windows.ps1'));
  assert.match(tray, /New-AlektorShortcut \$Startup 'Tray'/);
  assert.match(tray, /AddMinutes\(5\)/);
  assert.match(tray, /_recheck.*-WindowStyle Hidden/);
  assert.match(tray, /Add_Tick\(\{[\s\S]*Start-AlektorCheck/);
  const installer = read(path.join(root, 'installer/windows.ps1'));
  assert.match(installer, /setup --installer/);
  assert.match(installer, /_summary/);
  assert.equal(installer.match(/Show-AlektorMessage \$Summary/g).length, 1);
});

test('PowerShell process detection, cancel, MSIX activation and scheduled checks with stand-ins', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, t => {
  fixture(t);
  const out = execFileSync(process.env.ALEKTOR_TEST_PWSH || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'claude.ps1')],
    { timeout: 10000, encoding: 'utf8' });
  assert.match(out, /MSIX and login passed/);
});

test('a deleted managed Claude file is recreated after launch, without populating empty profiles', t => {
  const { write, update } = fixture(t);
  const config = write(current);
  const host = runningHost(count => { if (count === 1) fs.unlinkSync(config); });
  assert.equal(update(true, host).result, 'retried');
  assert.ok(json(config).mcpServers.alektor);
});

test('installed recheck is silent, respects removal and repairs settings after an update', t => {
  const { file, write, script } = fixture(t);
  const config = write('.cursor/mcp.json', '{"mcpServers":{}}');
  const check = () => execFileSync(process.execPath, [script, '_recheck'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(check(), '');
  assert.equal(json(config).mcpServers.alektor, undefined);
  const marker = write('.alektor/desktop-installed', '');
  const unlock = require('../bin/settings').lockSettings(false);
  assert.equal(check(), '');
  assert.equal(json(config).mcpServers.alektor, undefined);
  unlock();
  assert.equal(check(), '');
  assert.ok(json(config).mcpServers.alektor);
  write('.cursor/mcp.json', '{"mcpServers":{},"kept":45}');
  assert.equal(check(), '');
  assert.ok(json(config).mcpServers.alektor && json(config).kept === 45);
  fs.unlinkSync(marker);
  write('.cursor/mcp.json');
  check();
  assert.equal(read(config), '{}');
});

test('installer reloads an already registered MCP server once, scheduled checks leave it running', t => {
  const { write, update, automatic } = fixture(t);
  const config = write(current);
  update(true);
  const before = read(config);
  const host = runningHost();
  const result = automatic(host, false);
  assert.equal(result.find(row => row.name === 'Claude Desktop').state, 'ready');
  assert.deepEqual(host.events, ['quit0', 'start']);
  automatic(host, true);
  assert.deepEqual(host.events, ['quit0', 'start']);
  assert.equal(read(config), before);
});
