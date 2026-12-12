'use strict';
const { workerEnv, removeHome, closeServer } = require('./workers.cjs');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn, execFileSync, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'bin', 'alektor.js');
const read = file => fs.readFileSync(file, 'utf8');
const mkdir = dir => fs.mkdirSync(dir, { recursive: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function profile(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor 2.1 '));
  const shutdown = {};
  t.after(async () => {
    try { await shutdown.mcp?.(); }
    finally {
      try { await removeHome(home); }
      finally { await shutdown.receiver?.(); }
    }
  });
  const file = name => path.join(home, name);
  const env = {
    ...process.env, ...workerEnv(home), HOME: home, USERPROFILE: home, LOCALAPPDATA: file('Local'), APPDATA: file('Roaming'),
    XDG_CONFIG_HOME: file('.config'), CODEX_HOME: file('.codex'), CLAUDE_CONFIG_DIR: file('.claude'),
    ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: 'test-only', ALEKTOR_SERVER: 'http://127.0.0.1:1',
    ALEKTOR_REPEAT: '2', ALEKTOR_REPEAT_GAP: '1', ALEKTOR_MIN_SECONDS: '0',
  };
  // Do not let a real CLI on the runner's PATH trigger extra doctor alerts.
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  env.PATH = home;
  const options = { cwd: root, env, encoding: 'utf8', timeout: 10000, stdio: 'pipe' };
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], options);
  // Only the profile layout changes. Use real setup, stdio and uninstall.
  const simulate = (platform, action) => execFileSync(process.execPath, ['-e', `
    const { installSelf, setup, uninstall, detectAgents } = require('./bin/integrations');
    const [platform, action] = process.argv.slice(1);
    if (action === 'setup') { installSelf(); setup('chat', platform); }
    if (action === 'doctor') console.log(detectAgents(platform).get('Claude Desktop'));
    if (action === 'uninstall') uninstall(platform);
  `, platform, action], options);
  return { file, env, run, simulate, options, shutdown };
}

const name = 'claude_desktop_config.json';
const standard = 'Roaming/Claude/' + name;
const family = 'Local/Packages/Claude_pzs8sxrjxfjjc';
const msix = family + '/LocalCache/Roaming/Claude/' + name;
const mac = 'Library/Application Support/Claude/' + name;
const original = '\uFEFF{ "preferences": { "theme": "dark" }, "mcpServers": { "other": { "command": "keep" } } }\r\n';

for (const [label, platform, files, initial] of [
  ['Windows classic first launch', 'win32', [standard], []],
  ['Windows MSIX first launch', 'win32', [msix], []],
  ['Windows MSIX with a redirected profile and a classic profile', 'win32', [msix, standard], [msix, standard]],
  ['Windows MSIX with only a shared AppData file', 'win32', [standard], [standard]],
  ['macOS first launch', 'darwin', [mac], []],
  ['macOS existing MCP servers', 'darwin', [mac], [mac]],
]) {
  test(label + ' — automatic registration, launch and restore', t => {
    const { file, simulate, options } = profile(t);
    if (label.includes('MSIX')) mkdir(file(family));
    for (const f of initial) {
      mkdir(path.dirname(file(f)));
      fs.writeFileSync(file(f), original);
    }
    for (let i = 0; i < 2; i++) assert.match(simulate(platform, 'setup'), /notify_user verified/);
    const report = simulate(platform, 'doctor');
    assert.match(report, /MCP installed/);
    assert.doesNotMatch(report, /missing|invalid/);
    for (const f of [msix, standard, mac]) assert.equal(fs.existsSync(file(f)), files.includes(f), f);
    for (const f of files) {
      const data = JSON.parse(read(file(f)));
      if (initial.includes(f)) {
        assert.equal(data.preferences.theme, 'dark');
        assert.equal(data.mcpServers.other.command, 'keep');
        assert.equal(read(file(f) + '.alektor-backup'), original);
      }
      const { command, args } = data.mcpServers.alektor;
      assert.equal(command, process.execPath);
      assert.deepEqual(args, [file('.alektor/alektor.js'), 'mcp']);
      const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n';
      const reply = execFileSync(command, args, { ...options, input });
      assert.equal(JSON.parse(reply).result.tools[0].name, 'notify_user');
      assert.ok(!read(file(f)).includes('test-only'));
    }
    simulate(platform, 'uninstall');
    for (const f of files) {
      if (initial.includes(f)) assert.equal(read(file(f)), original);
      else assert.ok(!fs.existsSync(file(f)));
    }
  });
}

test('older Windows paths are upgraded, unrelated servers and later edits survive', t => {
  const { file, simulate } = profile(t);
  const config = file(msix);
  mkdir(path.dirname(config));
  const script = file('.alektor/alektor.js').replace(/\\/g, '/');
  fs.writeFileSync(config, JSON.stringify({ mcpServers: { alektor: { command: 'node', args: [script, 'mcp'] } } }));
  simulate('win32', 'setup');
  const data = JSON.parse(read(config));
  assert.equal(data.mcpServers.alektor.command, process.execPath);
  data.mcpServers.other = { command: 'keep' };
  fs.writeFileSync(config, JSON.stringify(data));
  simulate('win32', 'uninstall');
  assert.deepEqual(JSON.parse(read(config)).mcpServers, { other: { command: 'keep' } });
});

test('registration refuses malformed settings or a name conflict and doctor does not run foreign commands', t => {
  const { file, simulate } = profile(t);
  mkdir(path.dirname(file(mac)));
  for (const raw of ['{broken', '{"mcpServers":{"alektor":{"command":"unrelated"}}}']) {
    fs.writeFileSync(file(mac), raw);
    assert.throws(() => simulate('darwin', 'setup'), /Invalid JSON|Existing alektor/);
    assert.equal(read(file(mac)), raw);
    assert.match(simulate('darwin', 'doctor'), /invalid config|missing/);
  }
  fs.writeFileSync(file(mac), '{}');
  simulate('darwin', 'setup');
  const data = JSON.parse(read(file(mac)));
  data.mcpServers.alektor.command = file('unknown');
  fs.writeFileSync(file(mac), JSON.stringify(data));
  assert.match(simulate('darwin', 'doctor'), /missing/);
});

async function receiver(shutdown, env) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => { calls.push(JSON.parse(raw)); res.end('{}'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  shutdown.receiver = () => closeServer(server);
  env.ALEKTOR_SERVER = 'http://127.0.0.1:' + server.address().port;
  return calls;
}

async function until(condition) {
  const end = Date.now() + 4000;
  while (!condition() && Date.now() < end) await pause(20);
  assert.ok(condition(), String(condition));
}

function liveServer(shutdown, config, env) {
  const { command, args } = JSON.parse(read(config)).mcpServers.alektor;
  const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 25000 });
  const closed = new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
  const stream = readline.createInterface({ input: child.stdout });
  const lines = stream[Symbol.asyncIterator]();
  shutdown.mcp = async () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    try { assert.equal(await closed, 0, 'MCP did not stop cleanly'); }
    finally { clearTimeout(timer); stream.close(); }
  };
  let id = 0;
  function write(method, params, id) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n');
  }
  async function rpc(method, params) {
    write(method, params, ++id);
    const line = await lines.next();
    assert.ok(!line.done, 'MCP exited before replying');
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.ok(!reply.error && !reply.result.isError);
    return reply.result;
  }
  return {
    rpc, write,
    call: (event, message) => rpc('tools/call', { name: 'notify_user',
      arguments: { event, message, url: 'https://claude.ai/chat/test-chat' } }),
  };
}

test('a running MCP server sees live changes, approvals repeat and all hooks use Code', { timeout: 20000 }, async t => {
  const { env, run, simulate, file, options, shutdown } = profile(t);
  const calls = await receiver(shutdown, env);
  mkdir(file(family));
  simulate('win32', 'setup');
  const { rpc, write, call } = liveServer(shutdown, file(msix), env);
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'Claude Desktop' } });
  write('notifications/initialized');
  const [tool] = (await rpc('tools/list')).tools;
  assert.equal(tool.description, init.instructions);
  assert.match(tool.description, /END of every task.*BEFORE asking.*approval.*input.*short message.*URL/);
  assert.deepEqual(tool.inputSchema.properties.event.enum, ['done', 'approval']);
  assert.deepEqual(tool.inputSchema.required, ['event', 'message']);
  async function hook(kind) {
    const input = JSON.stringify({ hook_event_name: kind === 'gemini' ? 'AfterAgent' : 'Stop' });
    // Never block the event loop that runs the local HTTP receiver.
    const child = spawn(process.execPath, [cli, 'hook', kind, '{}'], { ...options, stdio: ['pipe', 'ignore', 'ignore'] });
    const status = new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
    child.stdin.end(input);
    assert.equal(await status, 0);
  }
  await call('done', 'initial chat');
  await hook('claude');
  await until(() => calls.length >= 2);
  assert.deepEqual(calls.map(c => c.priority), [4, 4]);
  run('off', 'chat');
  assert.match((await call('approval', 'silent')).content[0].text, /muted/);
  for (const kind of ['claude', 'codex', 'codex-hook', 'gemini', 'generic']) await hook(kind);
  await until(() => calls.length >= 7);
  assert.ok(calls.every(c => c.priority === 4));
  run('on', 'chat');
  run('off', 'code');
  for (const kind of ['claude', 'codex', 'codex-hook', 'gemini', 'generic']) await hook(kind);
  await call('approval', 'approve');
  await until(() => calls.length >= 9);
  assert.equal(calls.length, 9);
  for (const c of calls.slice(7)) {
    assert.equal(c.message, 'approve');
    assert.equal(c.priority, 5);
    assert.equal(c.click, 'https://claude.ai/chat/test-chat');
  }
  await call('approval', 'cancel repeat');
  run('off', 'chat');
  run('on', 'code');
  await pause(1250);
  assert.equal(calls.length, 10);
  assert.match((await call('done', 'silent')).content[0].text, /muted/);
  await hook('claude');
  await until(() => calls.length === 11);
});

test('legacy global mute, saved switch settings, invalid input and desktop shortcuts', t => {
  const { file, run, options } = profile(t);
  run('off');
  assert.match(run('doctor'), /Chat OFF · Code OFF/);
  run('on', 'chat');
  assert.match(run('doctor'), /Chat ON · Code OFF/);
  run('off', 'chat');
  run('on', 'code');
  run('init');
  assert.match(run('doctor'), /Chat OFF · Code ON/);
  for (const args of [['off', 'typo'], ['on', '--chat'], ['off', 'chat', 'code']]) {
    assert.equal(spawnSync(process.execPath, [cli, ...args], options).status, 1);
  }
  assert.match(run('doctor'), /Chat OFF · Code ON/);
  run('on');
  assert.match(run('doctor'), /Chat ON · Code ON/);
  if (process.platform === 'win32') return; // Real shell integration belongs to a Windows account.
  run('desktop-install');
  const ext = process.platform === 'darwin' ? '.command' : '.desktop';
  const files = [];
  for (const channel of ['Chat', 'Code']) {
    for (const action of ['OFF', 'ON']) {
      const shortcut = file('Desktop/Alektor ' + channel + ' ' + action + ext);
      files.push(shortcut);
      assert.ok(read(shortcut).includes(' ' + action.toLowerCase() + ' ' + channel.toLowerCase()));
      const marker = file('.alektor/off-' + channel.toLowerCase());
      if (ext === '.command') execFileSync(shortcut, [], options);
      else execFileSync('/bin/sh', ['-c', read(shortcut).match(/^Exec=(.*)$/m)[1]], options);
      assert.equal(fs.existsSync(marker), action === 'OFF');
    }
  }
  run('uninstall');
  assert.ok(files.every(f => !fs.existsSync(f)));
});

test('both channels use sound and push, silencing Chat stops sound and phone together', { skip: process.platform !== 'linux' }, async t => {
  const { env, file, run, simulate, options, shutdown } = profile(t);
  const calls = await receiver(shutdown, env);
  env.ALEKTOR_MODE = 'both';
  env.PATH = env.HOME;
  fs.writeFileSync(file('paplay'), '#!/bin/sh\necho beep >> "$HOME/sound"\n', { mode: 0o755 });
  run('init');
  simulate('darwin', 'setup');
  const { call } = liveServer(shutdown, file(mac), env);
  await call('done', 'chat');
  run('off', 'chat');
  await call('done', 'silent');
  execFileSync(process.execPath, [cli, 'hook', 'codex', '{}'], options);
  await until(() => calls.length === 2 && fs.existsSync(file('sound')) && read(file('sound')).trim().split('\n').length === 2);
  assert.equal(calls[0].message, 'chat');
  assert.equal(calls[1].priority, 4);
});

test('PowerShell tray menu, tooltip, icon and shortcut arguments', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, t => {
  const { options } = profile(t);
  const out = execFileSync(process.env.ALEKTOR_TEST_PWSH || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'tray.ps1'),
      process.execPath, cli], options);
  assert.match(out, /Tray and shortcuts passed/);
});
