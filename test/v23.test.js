'use strict';
const { workerEnv, removeHome, closeServer } = require('./workers.cjs');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const root = path.join(__dirname, '..');
const cli = path.join(root, 'bin/alektor.js');
const { alertBody, safeLink, target } = require('../bin/alerts.cjs');
const id = 'b5f6c1c2-1111-2222-3333-444455556666';
const codex = 'https://chatgpt.com/codex';
const chat = 'https://claude.ai/chat/' + id;
const desktop = 'codex://threads/' + id;
const body = target => alertBody({ language: 'en' }, { event: 'done', target });
const read = f => fs.readFileSync(f, 'utf8');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor 23 '));
  t.after(() => removeHome(dir));
  return { ...process.env, ...workerEnv(dir), HOME: dir, USERPROFILE: dir, ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: 'test',
    ALEKTOR_REPEAT: '1', ALEKTOR_MIN_SECONDS: '0', ALEKTOR_URL: '', VSCODE_URI: '', VSCODE_PID: '' };
}

test('phone app fallbacks with no usable HTTPS link and no invented session from a local UUID', () => {
  for (const [agent, address] of [
    ['Claude Desktop', 'claude://'], ['claude-ai', 'claude://'], ['Cowork', 'claude://'],
    ['claude', 'claude://code'], ['codex', codex], ['OpenAI Codex', codex], ['codex-hook', codex],
    ['cursor', 'https://cursor.com/'], ['Windsurf', 'https://windsurf.com/'], ['Grok Build', 'https://grok.com/'],
    ['Gemini CLI', 'https://gemini.google.com/app'], ['VS Code / Copilot', 'https://code.visualstudio.com/'],
    ['Copilot CLI', 'https://github.com/copilot'], ['vscode', 'https://code.visualstudio.com/'],
  ]) {
    const result = body(target({ session_id: id, url: 'javascript:alert(1)' }, agent, {}));
    assert.equal(result.click, address, agent);
    assert.deepEqual(result.actions, [{ action: 'view', label: 'Open', url: address }]);
  }
  assert.equal(body(target({}, 'Claude', {}, true)).click, 'claude://');
  assert.equal(body(target({ client: 'Cursor' }, 'generic', {})).click, 'https://cursor.com/');
  assert.equal(body(target({ home_url: 'https://example.org/' }, 'new client', {})).click, 'https://example.org/');
  assert.equal(body(target({}, 'new client', { ALEKTOR_HOME_URL: 'https://example.org/' })).click, 'https://example.org/');
  assert.equal(body(target({ url: 'file:///home/secret' }, 'unknown', {})).click, 'https://github.com/akariavoulas/alektor');
});

test('host URLs win over home pages, local links and environment fallbacks stay separate', () => {
  for (const payload of [{ url: chat }, { chatUrl: chat }, { conversation: { url: chat } }, { task: { url: chat } },
    { sessionUrl: chat }, { 'thread-url': chat }]) {
    const dest = target(payload, 'Cowork', { CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_unrelated' }, true);
    assert.equal(dest.desktopUrl, 'claude://claude.ai/chat/' + id);
    assert.equal(body(dest).click, chat);
  }
  const exact = 'claude://code/session_live';
  const remote = target({ session_id: 'session_live', terminal_uri: 'iterm2://session/example' }, 'claude', {});
  assert.equal(remote.desktopUrl, 'iterm2://session/example');
  assert.equal(body(remote).click, exact);
  const external = target({ url: chat, vscode_uri: 'vscode://file/home/agent/project/' }, 'custom', { HOME: '/home/agent' });
  assert.equal(external.desktopUrl, 'vscode://file/home/agent/project/');
  assert.equal(body(external).click, chat);
  const profile = target({ url: chat, vscode_uri: 'vscode://file/home/agent/' }, 'custom', { HOME: '/home/agent' });
  assert.equal(profile.desktopUrl, chat);
  assert.equal(body(profile).click, chat);
});

test('Codex thread links accept canonical thread IDs and never cross into the phone payload', () => {
  for (const [kind, input, env] of [
    ['codex', { 'thread-id': id }, {}], ['codex-hook', { session_id: id }, {}],
    ['codex', { thread_id: id }, {}], ['codex', {}, { CODEX_THREAD_ID: id }], ['codex', { url: desktop }, {}],
  ]) {
    const dest = target(input, kind, env);
    assert.equal(dest.desktopUrl, desktop);
    assert.equal(body(dest).click, codex);
    assert.ok(!JSON.stringify(body(dest)).includes(id));
  }
  const url = codex + '/tasks/task_abc';
  const both = target({ task_url: url, thread_id: id }, 'codex', {});
  assert.equal(both.desktopUrl, desktop);
  assert.equal(body(both).click, url);
  assert.equal(target({ thread_id: 'local' }, 'codex', {}).desktopUrl, codex);
  for (const value of [desktop + '?tool=foo', desktop + '#fragment', desktop + '/extra', 'codex://new/', 'codex://threads/abc',
    'vscode://chat-plugin/install?source=other', 'javascript:bad', 'iterm2://run/foo', 'file:///tmp/session']) {
    assert.equal(safeLink(value), undefined, value);
  }
});

test('derive the originating project from hook input, without leaking private paths or desktop schemes', () => {
  const win = target({ cwd: 'C:\\Private\\My Project#1' }, 'gemini', { VSCODE_PID: '456' });
  assert.equal(win.desktopUrl, 'vscode://file/C:/Private/My%20Project%231/');
  assert.equal(win.pid, 456);
  assert.equal(win.windowTitle, 'My Project#1');
  assert.equal(win.app, 'Code');
  assert.doesNotMatch(JSON.stringify(body(win)), /Project|Private|vscode/);
  const unix = target({ cwd: '/home/secret/Εργασία/', client: 'vscode' }, 'claude', {});
  assert.equal(unix.windowTitle, 'Εργασία');
  assert.equal(decodeURI(unix.desktopUrl), 'vscode://file/home/secret/Εργασία/');
  assert.equal(body(unix).click, 'claude://code');
  const terminal = target({ cwd: '/tmp/project', terminal_pid: 789 }, 'gemini', { WT_SESSION: '123' });
  assert.equal(terminal.app, 'WindowsTerminal');
  assert.equal(terminal.windowTitle, 'project');
  assert.equal(terminal.pid, 789);
  assert.equal(terminal.desktopUrl, 'https://gemini.google.com/app');
  assert.equal(target({ cwd: '//server/share' }, 'vscode', {}).desktopUrl, 'https://code.visualstudio.com/');
});

test('real MCP and hook delivery send text, Click, X-Click and Open to ntfy', { timeout: 20000 }, async t => {
  const env = home(t);
  const calls = [];
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', chunk => raw += chunk);
    request.on('end', () => { calls.push([request.headers, JSON.parse(raw)]); response.end('{}'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => closeServer(server));
  env.ALEKTOR_SERVER = 'http://127.0.0.1:' + server.address().port;
  async function send(args, input, url) {
    const child = spawn(process.execPath, [cli, ...args], { env, timeout: 10000, stdio: ['pipe', 'ignore', 'ignore'] });
    const close = new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
    child.stdin.end(input);
    assert.equal(await close, 0);
    const until = Date.now() + 4000;
    while (!calls.length && Date.now() < until) await new Promise(r => setTimeout(r, 20));
    assert.equal(calls.length, 1);
    const [headers, payload] = calls.shift();
    assert.equal(headers.click, url);
    assert.equal(headers['x-click'], url);
    assert.equal(payload.click, url);
    assert.equal(payload.actions[0].url, url);
    assert.ok(payload.title && payload.message);
  }
  for (const url of [chat, undefined]) {
    const messages = [
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'Claude Desktop' } } },
      { id: 2, method: 'tools/call', params: { name: 'notify_user', arguments: { event: 'done', message: 'Έτοιμο', url } } },
    ];
    await send(['mcp'], messages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n').join(''), url || 'claude://');
  }
  await send(['hook', 'codex', JSON.stringify({ 'thread-id': id, cwd: '/home/secret' })], '', codex);
  await send(['hook', 'gemini'], '{"hook_event_name":"AfterAgent"}', 'https://gemini.google.com/app');
  await send(['hook', 'claude'], '{"hook_event_name":"Stop","session_id":"session_test"}', 'claude://code/session_test');
});

test('Windows foreground selection and native signatures, without touching live processes', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, t => {
  const exe = process.env.ALEKTOR_TEST_PWSH || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const out = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'toast.ps1'), path.join(root, 'bin')], { env: home(t), timeout: 20000, encoding: 'utf8' });
  assert.match(out, /Windows routing passed/);
});

test('single bilingual interruption warning, silent recheck and Windows clickable fallback', () => {
  const source = read(path.join(root, 'bin/claude.js'));
  assert.match(source, /αυτόματα.*Claude Desktop/);
  assert.match(source, /εργασία σε εξέλιξη μπορεί να διακοπεί/);
  assert.match(source, /automatically close and reopen Claude Desktop/);
  assert.match(source, /running Claude task may be interrupted/);
  assert.doesNotMatch(source, /ALEKTOR_QUIT/);
  const win = read(path.join(root, 'bin/toast.ps1'));
  assert.match(win, /GetForegroundWindow/);
  assert.match(win, /History.GetHistory/);
  assert.match(win, /Show-AlektorCard \$Data/);
  assert.match(win, /\$Label.Add_Click\(\$Open\)/);
  assert.match(win, /_open ' \+ \$Data.uri/);
});

test('desktop click dismisses an active window and raises an installed editor without opening a browser on Linux and macOS', {
  skip: process.platform !== 'linux',
}, t => {
  const env = home(t);
  env.PATH = env.HOME;
  env.LOG = path.join(env.HOME, 'calls');
  for (const command of ['wmctrl', 'xprop', 'xdg-open', 'osascript', 'open']) {
    fs.writeFileSync(path.join(env.HOME, command), `#!/bin/sh
case "$0" in
  *wmctrl) if [ "$1" = "-lpx" ]; then echo "0x000abc 0 42 code.Code host Project"; else echo raised >> "$LOG"; fi;;
  *xprop) echo "_NET_ACTIVE_WINDOW = $ACTIVE";;
  *osascript) if [ "$ACTIVE" = "0xabc" ]; then echo active; else echo raised >> "$LOG"; echo raised; fi;;
  *) echo "$1" >> "$LOG";;
esac\n`, { mode: 0o755 });
  }
  for (const platform of ['darwin', 'linux']) {
    function click(active) {
      fs.writeFileSync(env.LOG, '');
      const script = `Object.defineProperty(process,'platform',{value:'${platform}'});
        require('./bin/desktop').focus({app:'Code',pid:42,windowTitle:'Project',desktopUrl:'${chat}'});`;
      execFileSync(process.execPath, ['-e', script], { cwd: root, env: { ...env, ACTIVE: active }, timeout: 8000 });
      return read(env.LOG);
    }
    assert.equal(click('0xabc'), '', platform);
    assert.equal(click('0xdef').trim(), 'raised', platform);
  }
});

test('protocol launcher accepts only an opaque token and calls the local CLI once', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, t => {
  const env = home(t);
  const exe = process.env.ALEKTOR_TEST_PWSH || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const dir = path.join(env.HOME, '.alektor');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'alektor.js'), 'console.log(process.argv.slice(2).join(" "));');
  const run = token => execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(root, 'bin/windows.ps1'), '-Action', 'Open', '-Node', process.execPath, '-Uri', token],
  { env, encoding: 'utf8', timeout: 10000 }).trim();
  assert.equal(run('alektor-open:../bad'), '');
  const token = 'alektor-open:' + 'b'.repeat(32);
  assert.equal(run(token), '_open ' + token);
});

test('both mode produces visible, clickable text from a real hook even without a session link', {
  skip: process.platform !== 'linux', timeout: 10000,
}, async t => {
  const env = home(t);
  env.PATH = env.HOME;
  env.ALEKTOR_MODE = 'both';
  env.ALEKTOR_SERVER = 'http://127.0.0.1:1';
  env.LOG = path.join(env.HOME, 'popup');
  for (const [command, script] of Object.entries({
    'notify-send': 'echo "$*" >> "$LOG"; echo default',
    'xdg-open': 'echo "$1" >> "$LOG"',
    paplay: 'exit 0',
  })) fs.writeFileSync(path.join(env.HOME, command), '#!/bin/sh\n' + script + '\n', { mode: 0o755 });
  execFileSync(process.execPath, [cli, 'hook', 'gemini'], { env, timeout: 8000,
    input: '{"hook_event_name":"Notification","message":"Review the update"}', stdio: 'pipe' });
  const until = Date.now() + 4500;
  while (Date.now() < until && (!fs.existsSync(env.LOG) || !read(env.LOG).includes('gemini.google.com'))) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.match(read(env.LOG), /--action=default=Open.*Review the update/);
  assert.ok(read(env.LOG).includes('https://gemini.google.com/app'));
});
