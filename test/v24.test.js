'use strict';
const { closeServer } = require('./workers.cjs');

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor 24 '));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  HOME: dir, USERPROFILE: dir, LOCALAPPDATA: path.join(dir, 'Local'), APPDATA: path.join(dir, 'Roaming'),
  ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: 'private-test-topic', ALEKTOR_URL: '', VSCODE_URI: '', VSCODE_PID: '',
});
const { home, target, alertBody, sendPush, setEnabled } = require('../bin/alerts.cjs');
const { windowsPopup } = require('../bin/desktop');
const read = f => fs.readFileSync(f, 'utf8');
const recent = 'claude://claude.ai/recents';
const exact = 'https://claude.ai/chat/private-conversation';
const generic = 'https://github.com/akariavoulas/alektor';
const log = () => read(path.join(home, 'alektor.log'));

async function receiver(t, statuses = []) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ headers: req.headers, body: JSON.parse(raw) });
    res.writeHead(statuses.shift() || 200).end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => closeServer(server));
  return { calls, server: 'http://127.0.0.1:' + server.address().port };
}

function checkClick({ headers, body }, url) {
  assert.equal(headers.click, url);
  assert.equal(headers['x-click'], url);
  assert.equal(body.click, url);
  assert.deepEqual(body.actions, [{ action: 'view', label: 'Open', url }]);
}

test('Claude-Data upgrade tags the MCP server and routes real calls with ambiguous or absent client names', async t => {
  const file = path.join(process.env.LOCALAPPDATA, 'Claude-Data/claude_pzs8sxrjxfjjc/claude_desktop_config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = { command: process.execPath, args: [path.join(home, 'alektor.js'), 'mcp'], env: { PRESERVE: 'yes' } };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { alektor: old }, theme: 'dark' }));
  const env = { ...process.env, PATH: dir, CLAUDE_CONFIG_DIR: path.join(dir, '.claude') };
  execFileSync(process.execPath, ['-e',
    "const api = require('./bin/integrations'); api.installSelf(); api.setup('chat', 'win32', {host:null})"],
  { cwd: root, env, timeout: 15000 });
  const config = JSON.parse(read(file));
  assert.equal(config.theme, 'dark');
  const entry = config.mcpServers.alektor;
  assert.deepEqual(entry.env, { PRESERVE: 'yes', ALEKTOR_MCP_SOURCE: 'claude-chat' });
  for (const asset of ['AlektorShortcut.cs', 'delivery.ps1', 'toast.ps1']) assert.ok(fs.existsSync(path.join(home, asset)));
  const { calls, server } = await receiver(t);
  for (const [name, url] of [['claude-code'], [undefined], ['mcp-host', exact]]) {
    const child = spawn(entry.command, entry.args, { timeout: 10000, env: { ...env, ...entry.env,
      ALEKTOR_SERVER: server, CLAUDE_CODE_SESSION_URL: 'https://claude.ai/code/session_wrong' } });
    let text = '';
    child.stdout.on('data', chunk => text += chunk);
    const status = new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
    child.stdin.end([
      { id: 1, method: 'initialize', params: { clientInfo: { name } } },
      { id: 2, method: 'tools/call', params: { name: 'notify_user', arguments: { event: 'done', message: 'private-text', url } } },
    ].map(request => JSON.stringify({ jsonrpc: '2.0', ...request }) + '\n').join(''));
    assert.equal(await status, 0);
    assert.match(text, /phone: sent/);
    assert.equal(calls.length, 1);
    checkClick(calls.shift(), url || 'claude://');
  }
  assert.match(log(), /alert chat app=Claude link=home/);
  assert.match(log(), /alert chat app=Claude link=exact/);
  assert.doesNotMatch(log(), /private-|claude\.ai/);
});

test('both screens use official app destinations, reject ntfy links and prefer exact tasks', () => {
  for (const [agent, address] of [
    ['claude-chat', 'claude://'], ['Claude Code', 'claude://code'], ['ChatGPT', 'https://chatgpt.com/codex'],
    ['Codex', 'https://chatgpt.com/codex'], ['Cursor', 'https://cursor.com/'], ['VS Code', 'https://code.visualstudio.com/'],
    ['Windsurf', 'https://windsurf.com/'], ['Unknown', generic],
  ]) {
    for (const url of [undefined, 'http://ntfy.sh/topic', 'https://ntfy.sh/', 'https://private.ntfy.sh./topic', exact]) {
      const expected = url === exact ? exact : address;
      const dest = target({ url }, agent, {}, true);
      const laptop = agent === 'claude-chat' ? (url === exact ? exact.replace('https:', 'claude:') : recent) : expected;
      assert.equal(dest.desktopUrl, laptop, agent);
      assert.equal(alertBody({}, { target: dest }).click, expected, agent);
    }
  }
});

test('sendPush enforces Click even for raw payloads and on retry', async t => {
  const { calls, server } = await receiver(t, [503, 200]);
  const cfg = { ntfyServer: server, topic: 'private-test-topic' };
  for (const click of [undefined, 'javascript:bad()', 'https://ntfy.sh/topic', exact]) {
    const result = await sendPush(cfg, { topic: cfg.topic, message: 'private-text', click });
    assert.ok(result.ok);
  }
  assert.equal(calls.length, 5);
  calls.forEach((request, i) => checkClick(request, i === 4 ? exact : generic));
  assert.match(log(), /phone HTTP 503/);
  assert.match(log(), /phone attempt 2 Click=default/);
  assert.doesNotMatch(log(), /private-|claude\.ai/);
});

test('only a verified visible toast suppresses a separate clickable card on Windows', async () => {
  for (const [status, fallback] of [['banner-visible', false], ['accepted', true], ['', true], [null, true], ['timeout', true]]) {
    const data = { title: 'private-title', message: 'private-text', deliveryId: '01234abcde', channel: 'chat',
      target: target({ url: status === 'timeout' ? exact : undefined }, 'Claude Desktop', {}, true) };
    let shown, card;
    await windowsPopup(data, async (command, args, { env, timeout }) => {
      assert.match(command, /powershell\.exe$/i);
      assert.equal(args.at(-1), 'Show');
      assert.ok(timeout > 0 && timeout <= 5000);
      shown = env;
      if (status === 'timeout') throw Object.assign(new Error('private-error'), { code: 'ETIMEDOUT' });
      return status;
    }, env => { card = env; });
    assert.ok(shown);
    assert.equal(card, fallback ? shown : undefined);
    const toast = JSON.parse(shown.ALEKTOR_TOAST);
    assert.equal(toast.message, data.message);
    assert.equal(toast.uri, 'alektor-open:' + path.basename(shown.ALEKTOR_TARGET_FILE));
    const saved = JSON.parse(read(shown.ALEKTOR_TARGET_FILE));
    assert.deepEqual(saved, toast.target);
    assert.equal(saved.deliveryId, data.deliveryId);
    assert.equal(saved.desktopUrl, status === 'timeout' ? exact.replace('https:', 'claude:') : recent);
  }
  assert.match(log(), /\[01234abcde\] desktop banner confirmed/);
  assert.match(log(), /toast error ETIMEDOUT/);
  assert.match(log(), /banner unconfirmed, starting independent card/);
  assert.doesNotMatch(log(), /private-|claude\.ai|alektor-open:/);
});

test('a click or switch-off during verification cancels the queued fallback', async () => {
  const data = { target: target({}, 'Claude Desktop', {}, true), channel: 'chat' };
  const noCard = () => assert.fail('Unexpected card');
  await windowsPopup(data, async (cmd, args, { env }) => fs.unlinkSync(env.ALEKTOR_TARGET_FILE), noCard);
  try { await windowsPopup(data, async () => setEnabled(false, 'chat'), noCard); }
  finally { setEnabled(true, 'chat'); }
  assert.match(log(), /already activated/);
  assert.match(log(), /muted before card/);
});

test('installation and tray start both repair System.AppUserModel.ID and the card requests topmost display', () => {
  const script = read(path.join(root, 'bin/windows.ps1'));
  assert.match(script, /if \(\$Action -eq 'Install'\)[\s\S]*?Repair-AlektorNotifications\s+New-AlektorShortcut \$Startup/);
  assert.match(script, /if \(-not \$NewInstance\) \{ exit 0 \}\s+Repair-AlektorNotifications/);
  const identity = read(path.join(root, 'bin/AlektorShortcut.cs'));
  assert.match(identity, /9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"\), Id = 5/);
  assert.match(identity, /persist.Save\(file, true\)/);
  assert.match(identity, /return Check\(file, false\)/);
  const toast = read(path.join(root, 'bin/toast.ps1'));
  assert.match(toast, /CreateToastNotifier\('Alektor.Notify'\)/);
  assert.match(toast, /SetWindowPos\(Handle, new IntPtr\(-1\).*IsWindowVisible\(Handle\)/);
  assert.match(toast, /if \(\$Action -eq 'Card'\)[\s\S]*Show-AlektorCard \$Data/);
});

test('PowerShell checks shortcut repair, banner visibility and error logging in an isolated profile', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, () => {
  const exe = process.env.ALEKTOR_TEST_PWSH || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const output = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'delivery.ps1'), path.join(root, 'bin')], { timeout: 25000, encoding: 'utf8' });
  assert.match(output, /Windows delivery checks passed/);
});

test('notify_user plays sound and starts a clickable Windows card even when the OS accepts a silent toast', () => {
  // Exercise the real MCP process, WAV generation, dispatch and activation
  // file. Only replace the Win32 calls, never launch an actual notification.
  const mock = path.join(dir, 'windows.cjs');
  const capture = path.join(dir, 'dispatch.jsonl');
  fs.writeFileSync(mock, `
    const { EventEmitter } = require('node:events');
    const fs = require('node:fs');
    Object.defineProperty(process, 'platform', { value: 'win32' });
    require('node:child_process').spawn = (cmd, args, opts) => {
      // The card worker starts through cmd.exe. See cardCommand in bin/desktop.js.
      const card = /cmd\.exe$/i.test(cmd);
      if (!card && !cmd.endsWith('powershell.exe')) throw Error('Unexpected executable');
      const action = card ? 'Card' : args.includes('-Command') ? 'sound' : args.at(-1);
      const toast = opts.env && JSON.parse(opts.env.ALEKTOR_TOAST);
      const saved = opts.env && JSON.parse(fs.readFileSync(opts.env.ALEKTOR_TARGET_FILE));
      fs.appendFileSync(process.env.TEST_CAPTURE, JSON.stringify({ action, toast, saved, detached: opts.detached,
        command: card ? args.at(-1) : undefined, worker: opts.env && opts.env.ALEKTOR_WORKER }) + '\\n');
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.unref = () => {};
      process.nextTick(() => {
        child.emit('spawn');
        child.emit('close', 0);
      });
      return child;
    };
  `);
  const request = { id: 1, method: 'tools/call', params: { name: 'notify_user', arguments: { event: 'done', message: 'private-text' } } };
  const stdout = execFileSync(process.execPath, ['-r', mock, path.join(root, 'bin/alektor.js'), 'mcp'], {
    env: { ...process.env, TEST_CAPTURE: capture, TEMP: dir, TMP: dir, ALEKTOR_MODE: 'sound', ALEKTOR_MCP_SOURCE: 'claude-chat',
      VSCODE_URI: 'vscode://file/unrelated', VSCODE_PID: '501' },
    input: JSON.stringify(request) + '\n', encoding: 'utf8', timeout: 10000,
  });
  assert.match(stdout, /sound: played/);
  const calls = read(capture).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls.map(c => c.action).sort(), ['Card', 'Show', 'sound']);
  const card = calls.find(c => c.action === 'Card');
  // Windows PowerShell never runs a detached worker. Keep the paths out of the command.
  assert.notEqual(card.detached, true);
  assert.match(card.command, /^"start "" \/b "%ALEKTOR_SHELL%" [^"%]* -File "%ALEKTOR_WORKER%" Card"$/);
  assert.match(card.worker, /toast\.ps1$/);
  assert.equal(card.toast.message, 'private-text');
  assert.match(card.toast.title, /Claude/);
  assert.equal(card.saved.desktopUrl, recent);
  assert.equal(card.saved.pid, process.pid);
  assert.deepEqual(card.toast, calls.find(c => c.action === 'Show').toast);
  const steps = log().split('\n').filter(line => line.includes(card.saved.deliveryId)).join('\n');
  for (const step of ['sound played', 'desktop dispatch win32', 'toast request', 'card process launched']) {
    assert.ok(steps.includes(step), steps);
  }
  assert.doesNotMatch(steps, /private-|claude\.ai|alektor-open:/);
});
