'use strict';
const { preload, workerEnv, drainWorkers, removeHome, closeServer } = require('./workers.cjs');

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'bin', 'alektor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alektor test '));
const join = (...files) => path.join(tmp, ...files);
const read = file => fs.readFileSync(file, 'utf8');
const mkdir = dir => fs.mkdirSync(dir, { recursive: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const linux = process.platform === 'linux';
const base = process.platform === 'win32' ? join('AppData') :
  process.platform === 'darwin' ? join('Library/Application Support') : join('.config');
function env(dir = tmp) {
  return { ...process.env, ...workerEnv(dir), HOME: dir, USERPROFILE: dir, APPDATA: path.join(dir, 'AppData'), LOCALAPPDATA: path.join(dir, 'Local'),
    XDG_CONFIG_HOME: path.join(dir, '.config'), CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
    CODEX_HOME: path.join(dir, '.codex'), ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: 'private-test-topic',
    ALEKTOR_REPEAT: '2', ALEKTOR_REPEAT_GAP: '1', ALEKTOR_LANG: 'en', ALEKTOR_MIN_SECONDS: '0',
    ALEKTOR_SERVER: 'http://127.0.0.1:1', CLAUDE_CODE_REMOTE: '', ALEKTOR_CLOUD: '' };
}
Object.assign(process.env, env());
const { target, safeLink, alertBody, sendPush } = require('../bin/alerts.cjs');
const { saveActivation, activate, showPopup, shortcut } = require('../bin/desktop');
after(() => removeHome(tmp));

function run(args, input = '', extra = {}, bin = cli, cwd = tmp) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd, env: { ...env(), ...extra }, timeout: 20000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', c => stdout += c);
    child.stderr.on('data', c => stderr += c);
    child.on('error', reject);
    child.on('close', status => resolve({ status, stdout, stderr }));
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}
async function ok(...args) {
  const r = await run(...args);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout;
}

async function until(condition, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!condition() && Date.now() < end) await pause(15);
  assert.ok(condition(), 'Timed out awaiting ' + condition);
}
async function ntfy(t, respond = (_index, res) => res.end('{}')) {
  const calls = [];
  const server = http.createServer((request, res) => {
    let raw = '';
    request.on('data', c => raw += c);
    request.on('end', () => {
      calls.push({ time: Date.now(), headers: request.headers, body: JSON.parse(raw) });
      respond(calls.length, res);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    try { await drainWorkers(tmp); } finally { await closeServer(server); }
  });
  return { calls, ALEKTOR_SERVER: 'http://127.0.0.1:' + server.address().port };
}

test('link selection uses real session URLs and rejects unsafe actions', () => {
  const url = 'https://claude.ai/code/session_x';
  assert.equal(target({}, 'claude', { CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_x' }).url, url);
  assert.equal(target({}, 'claude', { CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_x' }).url, url);
  assert.equal(target({ session_id: 'local-uuid' }, 'claude', {}).url, undefined);
  assert.equal(target({}, 'claude', { CLAUDE_CODE_SESSION_URL: url }).url, url);
  assert.equal(target({}, 'claude-desktop', {}).app, 'Claude');
  assert.equal(target({}, 'cursor', {}).app, 'Cursor');
  assert.equal(target({}, 'windsurf', {}).app, 'Windsurf');
  assert.equal(target({}, 'copilot', {}).app, 'Code');
  assert.equal(target({ 'thread-url': url }, 'codex', {}).url, url);
  assert.equal(target({}, 'codex-hook', { CODEX_TASK_URL: url }).url, url);
  const vscode = 'vscode://file/home/a.js:3:2';
  const info = target({ session_url: url, vscode_uri: vscode, window_pid: 333, window_title: 'app' }, 'claude', {});
  assert.deepEqual(info, { url, desktopUrl: vscode, app: 'Code', pid: 333, windowTitle: 'app' });
  assert.equal(target({ terminal_uri: 'iterm2://session/x' }, '', {}).desktopUrl, 'iterm2://session/x');
  for (const unsafe of ['javascript:evil', 'command:run', 'file:///path', 'https://x\ny', 'https://u:pw@test', 'bad']) {
    assert.equal(safeLink(unsafe), undefined);
  }
  assert.equal(alertBody({}, { event: 'done' }).click, 'https://github.com/akariavoulas/alektor');
  assert.match(alertBody({ language: 'el' }, { event: 'done', seconds: 3700 }).message, /διάρκεια 1h 1m/);
});

test('VS Code Claude hook sends the exact Remote Control link or Code list in every ntfy field', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  const local = '039d4a9d-cd82-462c-82c0-08035d71d950';
  const options = { ALEKTOR_SERVER, VSCODE_PID: '456', ALEKTOR_URL: 'claude://code',
    CLAUDE_CODE_SESSION_URL: 'https://claude.ai/code', CLAUDE_CODE_REMOTE_SESSION_ID: '', CLAUDE_CODE_BRIDGE_SESSION_ID: '' };
  for (const [session_id, extra, expected] of [
    [local, { CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_remote', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_other' }, 'claude://code/session_remote'],
    [local, { CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_bad/path', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_cloud' }, 'claude://code/session_cloud'],
    ['session_payload', { CLAUDE_CODE_BRIDGE_SESSION_ID: 'invalid' }, 'claude://code/session_payload'],
    [local, {}, 'claude://code'],
  ]) {
    const index = calls.length;
    await ok(['hook', 'claude'], { cwd: 'C:\\Users\\MaestroDev\\', session_id, hook_event_name: 'Stop' }, { ...options, ...extra });
    await until(() => calls.length > index);
    await drainWorkers(tmp);
    assert.equal(calls.length, index + 1);
    const { headers, body } = calls[index];
    assert.equal(headers.click, expected);
    assert.equal(headers['x-click'], expected);
    assert.equal(body.click, expected);
    assert.deepEqual(body.actions, [{ action: 'view', label: 'Open', url: expected }]);
    assert.doesNotMatch(JSON.stringify(body), /MaestroDev|039d4a9d|vscode/);
  }
  const log = read(join('.alektor/alektor.log'));
  assert.match(log, /Click=claude code-session/);
  assert.match(log, /Click=claude code-list/);
  assert.doesNotMatch(log, /session_remote|cse_cloud|session_payload|039d4a9d|MaestroDev/);
});

test('Claude approval while focused fires exactly twice, in parallel with a delayed response', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t, (index, res) => {
    const timer = setTimeout(() => res.end('{}'), index === 1 ? 1200 : 0);
    res.once('close', () => clearTimeout(timer));
  });
  const options = { ALEKTOR_SERVER, CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_exact' };
  const emit = hook_event_name => ok(['hook', 'claude'], {
    hook_event_name, session_id: 'active', notification_type: 'permission_prompt', focused: true,
  }, options);
  const start = Date.now();
  assert.equal(await emit('PermissionRequest'), '');
  const returned = Date.now() - start;
  await emit('Notification');
  await until(() => calls.length >= 2);
  await pause(500);
  assert.equal(calls.length, 2);
  const gap = calls[1].time - calls[0].time;
  t.diagnostic('Hook returned in ' + returned + ' ms. First POST ' + (calls[0].time - start) + ' ms. Gap ' + gap + ' ms.');
  assert.ok(returned < 1000 && gap > 700 && gap < 1400);
  for (const { body, headers } of calls) {
    assert.equal(body.priority, 5);
    assert.equal(headers.click, 'claude://code/session_exact');
    assert.equal(body.click, headers.click);
    assert.deepEqual(body.actions, [{ action: 'view', label: 'Open', url: body.click }]);
  }
});

test('Claude subagent gets its own duration, main Stop is distinct, no duplicate idle alert', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  const emit = (hook_event_name, notification_type) => ok(['hook', 'claude'], {
    hook_event_name, notification_type, agent_id: 'sub', session_id: 'main', agent_type: 'Explore',
  }, { ALEKTOR_SERVER });
  await emit('SubagentStart');
  fs.writeFileSync(join('.alektor/sessions/main-sub.json'), JSON.stringify({ start: Date.now() - 61000 }));
  await emit('SubagentStop');
  await until(() => calls.length === 1);
  assert.match(calls[0].body.title, /Explore/);
  assert.match(calls[0].body.message, /1m/);
  await emit('Stop');
  await emit('Notification', 'idle_prompt');
  await emit('Notification', 'agent_completed');
  await until(() => calls.length === 2);
  await pause(200);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.body.priority === 4));
});

test('off returns without stdin, blocks queued repeats, MCP and CLI. On restores previous mode', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  await ok(['hook', 'generic'], { hook_event_name: 'approval' }, { ALEKTOR_SERVER });
  await until(() => calls.length === 1);
  await ok(['off']);
  const p = spawn(process.execPath, [cli, 'hook', 'claude'], { env: env(), timeout: 1500 });
  assert.equal(await new Promise(resolve => p.on('close', resolve)), 0);
  await ok(['notify', '--mode', 'push'], '', { ALEKTOR_SERVER });
  const result = await ok(['mcp'], JSON.stringify({ id: 1, method: 'tools/call',
    params: { name: 'notify_user', arguments: { event: 'done' } } }) + '\n', { ALEKTOR_SERVER });
  assert.match(result, /muted/);
  await pause(1100);
  assert.equal(calls.length, 1);
  await ok(['on']);
  await ok(['notify', '--url=https://example.com/a?x=3'], '', { ALEKTOR_SERVER });
  assert.equal(calls[1].headers.click, 'https://example.com/a?x=3');
});

test('retry once on transient HTTP errors, bounded timeouts, clear non-retriable 403', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t, (index, res) => {
    if (index >= 4) return;
    res.writeHead([0, 503, 200, 403][index]); res.end();
  });
  const cfg = { ntfyServer: ALEKTOR_SERVER, topic: 'test' };
  const send = () => sendPush(cfg, { topic: 'test' });
  assert.ok((await send()).ok);
  assert.equal(calls.length, 2);
  assert.match((await send()).error, /HTTP 403.*network blocks/);
  assert.equal(calls.length, 3);
  const start = Date.now();
  assert.match((await send()).error, /timed out/);
  assert.ok(Date.now() - start < 5000);
  assert.equal(calls.length, 5);
});

test('project-hooks merges idempotently and works standalone in a cloud checkout', async () => {
  const repo = join('checkout');
  mkdir(path.join(repo, '.claude'));
  const settings = path.join(repo, '.claude/settings.json');
  fs.writeFileSync(settings, '{"model":"keep","hooks":{"Stop":[{"hooks":[{"command":"echo mine"}]}]}}');
  const helper = path.join(repo, '.claude/alektor.cjs');
  for (let i = 0; i < 2; i++) await ok(['project-hooks'], '', {}, cli, repo);
  const { model, hooks } = JSON.parse(read(settings));
  assert.equal(model, 'keep');
  assert.equal(hooks.Stop.length, 2);
  assert.equal(hooks.Stop[0].hooks[0].command, 'echo mine');
  assert.equal(hooks.Stop[1].hooks[0].async, true);
  assert.equal(hooks.UserPromptSubmit[0].hooks[0].async, undefined);
  assert.match(hooks.Notification[0].hooks[0].command, /CLAUDE_PROJECT_DIR/);
  assert.ok(![read(settings), read(helper)].some(s => s.includes('private-test-topic') || s.includes(tmp)));
  const input = { hook_event_name: 'Stop' };
  const mock = join('MAESTR~1', 'Test [profile] Δ', 'mock.cjs');
  mkdir(path.dirname(mock));
  const log = join('cloud-post');
  fs.writeFileSync(mock, `global.fetch = async (server, options) => {
    require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({server, ...options}) + '\\n');
    return { status: 200 };
  };`);
  const options = { ALEKTOR_SERVER: 'https://notify.example/path/', HTTPS_PROXY: '', https_proxy: '',
    NODE_OPTIONS: preload(mock), CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_123', ALEKTOR_MODE: 'both' };
  await ok([], input, options, helper);
  assert.ok(!fs.existsSync(log), 'local checkout does not duplicate user hooks');
  options.CLAUDE_CODE_REMOTE = 'true';
  await ok([], input, options, helper);
  const call = JSON.parse(read(log));
  assert.equal(call.server, 'https://notify.example/path');
  assert.equal(call.headers.Click, 'claude://code/session_123');
  assert.equal(JSON.parse(call.body).topic, 'private-test-topic');
  assert.equal(JSON.parse(call.body).priority, 4);
  const invalid = await run(['--test'], '', { ...options, ALEKTOR_SERVER: 'http://insecure.example' }, helper);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /HTTPS/);
  const missing = await run(['project-hooks', '--test'], '', { ...options, ALEKTOR_TOPIC: '' });
  assert.match(missing.stderr, /ALEKTOR_TOPIC/);
  assert.equal(missing.status, 1);
});

test('cloud test reports proxy block without exposing topic', { skip: !linux }, async t => {
  const proxy = http.createServer();
  proxy.on('connect', (_, socket) => socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => closeServer(proxy));
  const address = 'http://127.0.0.1:' + proxy.address().port;
  const r = await run(['project-hooks', '--test'], '', { HTTPS_PROXY: address, https_proxy: address,
    NO_PROXY: '', no_proxy: '', ALEKTOR_SERVER: 'https://test.invalid' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /test.invalid HTTP 403.*ALEKTOR_SERVER/);
  assert.ok(!r.stderr.includes('private-test-topic'));
});

test('doctor checks every detected client, tests each once and reports missing config', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  for (const dir of ['.cursor', '.grok', '.gemini', '.codeium/windsurf', '.copilot']) mkdir(join(dir));
  mkdir(path.join(base, 'Claude'));
  mkdir(path.join(base, 'Code/User'));
  const original = '{ "theme": "user", "hooks": { "Stop": [{ "hooks": [{ "command": "echo alektor" }] }] } }\r\n';
  mkdir(join('.claude'));
  fs.writeFileSync(join('.claude/settings.json'), original);
  fs.writeFileSync(join('.grok/config.toml'), 'model = "my-model"');
  for (let i = 0; i < 2; i++) await ok(['setup'], '', { ALEKTOR_SERVER });
  assert.equal(read(join('.grok/config.toml')).match(/mcp_servers.alektor/g).length, 1);
  assert.equal(JSON.parse(read(join('.copilot/mcp-config.json'))).mcpServers.alektor.type, 'local');
  assert.equal(JSON.parse(read(path.join(base, 'Code/User/mcp.json'))).servers.alektor.type, 'stdio');
  const installed = join('.alektor/alektor.js');
  const output = await ok(['doctor'], '', { ALEKTOR_SERVER }, installed);
  const names = ['Claude Code', 'OpenAI Codex', 'Gemini CLI', 'Cursor', 'Windsurf', 'Claude Desktop', 'Grok Build', 'Copilot CLI', 'VS Code / Copilot'];
  for (const name of names) {
    assert.ok(output.includes(name + ' — '), name);
    assert.equal(calls.filter(c => c.body.title.endsWith(name)).length, 1);
  }
  assert.equal(calls.length, names.length);
  assert.doesNotMatch(output, /missing|private-test-topic/);
  fs.writeFileSync(join('.cursor/mcp.json'), '{"mcpServers":{"other":{"command":"keep"}}}');
  const data = JSON.parse(read(join('.gemini/settings.json')));
  data.theme = 'new';
  fs.writeFileSync(join('.gemini/settings.json'), JSON.stringify(data));
  await ok(['off']);
  assert.match(await ok(['doctor'], '', { ALEKTOR_SERVER }), /Cursor — MCP missing/);
  assert.equal(calls.length, names.length);
  await ok(['on']);
  await ok(['uninstall']);
  assert.equal(read(join('.claude/settings.json')), original);
  assert.equal(read(join('.grok/config.toml')), 'model = "my-model"');
  assert.equal(JSON.parse(read(join('.gemini/settings.json'))).theme, 'new');
  assert.match(read(join('.cursor/mcp.json')), /keep/);
  assert.ok(!fs.existsSync(join('.copilot/mcp-config.json')));
});

test('Codex respects a pre-existing notify and an invalid file is never overwritten', async () => {
  const own = join('other');
  mkdir(path.join(own, '.codex'));
  mkdir(path.join(own, '.claude'));
  const toml = path.join(own, '.codex/config.toml');
  fs.writeFileSync(toml, 'notify = ["custom"]\n');
  const file = path.join(own, '.claude/settings.json');
  fs.writeFileSync(file, '{invalid');
  const r = await run(['setup'], '', env(own));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Invalid JSON/);
  assert.match(r.stdout, /existing notify kept/);
  assert.equal(read(file), '{invalid');
  assert.equal(read(toml), 'notify = ["custom"]\n');
});

test('Codex and MCP pass task URLs through without inventing a URL from a local thread ID', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  const url = 'https://chatgpt.com/codex/tasks/task_abc';
  await ok(['hook', 'codex', JSON.stringify({ 'task-url': url, 'thread-id': 'local' })], '', { ALEKTOR_SERVER });
  await until(() => calls.length === 1);
  await ok(['mcp'], JSON.stringify({ id: 2, method: 'tools/call', params: {
    name: 'notify_user', arguments: { event: 'done', url } } }) + '\n', { ALEKTOR_SERVER });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.body.click === url));
  assert.equal(target({ 'thread-id': 'local' }, 'codex', {}).url, undefined);
});

test('hook latency to local HTTP receiver and start of WAV player with simulated slow audio', { skip: !linux }, async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  const dir = join('sound');
  mkdir(dir);
  const log = join('speaker-start');
  fs.writeFileSync(path.join(dir, 'paplay'), '#!/bin/sh\n/bin/date +%s%3N > "$BEEP_LOG"\n/bin/sleep 2\n', { mode: 0o755 });
  const start = Date.now();
  await ok(['hook', 'gemini'], { hook_event_name: 'AfterAgent' }, {
    ALEKTOR_SERVER, PATH: dir, BEEP_LOG: log, ALEKTOR_MODE: 'both',
  });
  const returned = Date.now() - start;
  await until(() => calls.length && fs.existsSync(log) && Number(read(log)));
  const beep = Number(read(log)) - start;
  const push = calls[0].time - start;
  t.diagnostic('Hook returned in ' + returned + ' ms, HTTP receiver ' + push + ' ms, WAV player ' + beep + ' ms');
  assert.ok(returned < 1000 && beep < 2000 && push < 2000);
});

test('editor click focuses once per activation without dispatching a file URL', { skip: !linux }, async () => {
  const dir = join('desktop');
  mkdir(dir);
  const log = join('clicked');
  for (const name of ['notify-send', 'wmctrl', 'xdg-open']) {
    fs.writeFileSync(path.join(dir, name), '#!/bin/sh\necho "$0 $*" >> "$CLICK_LOG"\ncase "$0" in *notify-send) echo open;; *wmctrl) echo "0xabc 0 42 app";; esac\n', { mode: 0o755 });
  }
  fs.writeFileSync(path.join(dir, 'xdg-mime'), '#!/bin/sh\necho code.desktop\n', { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = dir;
  process.env.CLICK_LOG = log;
  try {
    const destination = { pid: 42, app: 'Code', desktopUrl: 'vscode://file/path/file.js' };
    await showPopup({ title: 'test', message: 'hello', target: destination });
    const uri = saveActivation(destination);
    await activate('alektor-open:../bad');
    await activate(uri);
    await activate(uri);
    assert.doesNotMatch(read(log), /xdg-open|vscode:\/\//);
    assert.equal(read(log).match(/wmctrl -ia 0xabc/g).length, 2);
    assert.match(read(log), /--action=open=Open/);
  } finally { process.env.PATH = old; }
});

test('desktop shortcut formats and uninstall cleanup', { skip: !linux }, async () => {
  const dir = join('desktop install');
  mkdir(dir);
  assert.match(shortcut('on', true), /^#!\/bin\/sh\nexec .* on/);
  await ok(['desktop-install'], '', env(dir));
  const toggle = path.join(dir, 'Desktop/Alektor OFF.desktop');
  assert.match(read(toggle), /Exec=".*" ".*" off/);
  await ok(['uninstall', '--purge'], '', env(dir));
  assert.ok(!fs.existsSync(toggle));
  assert.ok(!fs.existsSync(path.join(dir, '.alektor/alektor.js')));
  assert.ok(fs.existsSync(path.join(dir, '.alektor/config.json')));
});

test('version, tray, toast, JXA and installer entry points', () => {
  assert.equal(require('../package.json').version, require('../bin/alektor.js').VERSION);
  const tray = read(path.join(root, 'bin/windows.ps1'));
  for (const item of ['LimeGreen', 'Gray', 'Test', 'Settings', 'Exit', 'Startup', 'Programs', 'alektor-open']) {
    assert.ok(tray.includes(item));
  }
  const toast = read(path.join(root, 'bin/toast.ps1'));
  assert.match(toast, /activationType="protocol"/);
  assert.match(toast, /SetForegroundWindow/);
  assert.match(toast, /Start-Process -FilePath \$Target.desktopUrl/);
  new Function(read(path.join(root, 'bin/notification.jxa')));
  const setup = read(path.join(root, 'installer/windows.ps1'));
  assert.match(setup, /winget.exe install .*--silent/);
  assert.match(setup, /uninstall --purge/);
});

const psDirs = ['bin', 'installer', 'test'];
const scripts = psDirs.flatMap(dir => fs.readdirSync(path.join(root, dir))
  .filter(name => /\.ps1$/i.test(name)).map(name => path.join(dir, name)));
test('PowerShell sources have exactly one UTF-8 BOM, including the unpacked installer', () => {
  const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  assert.ok(scripts.includes(path.join('installer', 'windows.ps1')));
  for (const script of scripts) {
    const source = decode.decode(fs.readFileSync(path.join(root, script)));
    assert.match(source, /^\uFEFF(?!\uFEFF)/, script);
  }
});

// Always use the actual inbox Windows PowerShell parser on Windows, even
// when PowerShell 7 is also installed. Other hosts can exercise the same files.
const parser = process.platform === 'win32' ? 'powershell.exe' : process.env.ALEKTOR_TEST_PWSH;
test('PowerShell sources parse from disk with Windows PowerShell 5.1 on Windows', { skip: !parser }, () => {
  execFileSync(parser, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    if ($env:OS -eq 'Windows_NT' -and $PSVersionTable.PSVersion.ToString(2) -ne '5.1') { throw 'Expected Windows PowerShell 5.1' }
    $files = @(Get-ChildItem -LiteralPath bin,installer,test -Filter '*.ps1' -File)
    if ($files.Count -ne ${scripts.length}) { throw 'Incomplete PowerShell file list' }
    foreach ($file in $files) {
      $tokens = $errors = $null
      [void][System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors)
      if ($errors) { throw ($file.Name + ' ' + $errors[0].ToString()) }
    }
  `], { cwd: root, timeout: 20000 });
});

test('doctor finds a first-run agent on PATH and setup can register it', { skip: !linux }, async () => {
  const dir = join('first-use');
  mkdir(dir);
  fs.writeFileSync(path.join(dir, 'grok'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const options = { ...env(dir), PATH: dir, ALEKTOR_MODE: 'off' };
  assert.match(await ok(['doctor'], '', options), /Grok Build — MCP missing/);
  await ok(['setup', 'mcp'], '', options);
  assert.match(await ok(['doctor'], '', options), /Grok Build — MCP installed/);
});

test('old permission markers cannot swallow new notification-only approvals', async t => {
  const { calls, ALEKTOR_SERVER } = await ntfy(t);
  const marker = join('.alektor/sessions/old.permission');
  fs.writeFileSync(marker, '');
  fs.utimesSync(marker, 0, 0);
  await ok(['hook', 'claude'], {
    session_id: 'old', hook_event_name: 'Notification', notification_type: 'permission_prompt',
  }, { ALEKTOR_SERVER, ALEKTOR_REPEAT: '1' });
  await until(() => calls.length === 1);
  assert.equal(calls[0].body.priority, 5);
});

test('real HTTPS cloud hook posts to a private server, no local install or sound required', { skip: !linux }, async t => {
  const dir = join('cloud');
  mkdir(dir);
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-x509', '-keyout', key, '-out', cert,
    '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const calls = [];
  const server = require('node:https').createServer({ key: read(key), cert: read(cert) }, (req, res) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => { calls.push({ headers: req.headers, body: JSON.parse(body) }); res.end('{}'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => closeServer(server));
  await ok(['project-hooks'], '', env(dir), cli, dir);
  const helper = path.join(dir, '.claude/alektor.cjs');
  const options = {
    ...env(dir), CLAUDE_CODE_REMOTE: 'true', HTTPS_PROXY: '', https_proxy: '', NODE_EXTRA_CA_CERTS: cert,
    ALEKTOR_SERVER: 'https://127.0.0.1:' + server.address().port, CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_abc',
  };
  await ok([], { hook_event_name: 'PermissionRequest' }, options, helper);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].headers.click, 'claude://code/session_abc');
  assert.equal(calls[1].body.priority, 5);
  assert.ok(!fs.existsSync(path.join(dir, '.alektor/alektor.js')));
});

test('hook returns quietly even when a host leaves its input pipe open', async () => {
  const child = spawn(process.execPath, [cli, 'hook', 'claude'], { env: env(), timeout: 3000 });
  let stdout = '';
  child.stdout.on('data', chunk => stdout += chunk);
  const started = Date.now();
  assert.equal(await new Promise(resolve => child.on('close', resolve)), 0);
  assert.equal(stdout, '');
  assert.ok(Date.now() - started < 2000);
});
