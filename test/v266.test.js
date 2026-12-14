'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');

// Spaces, cmd.exe metacharacters, wildcard brackets and non-ASCII letters.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor (card) & 100% ^ [profile] Δ! '));
Object.assign(process.env, { HOME: root, USERPROFILE: root, LOCALAPPDATA: root });
after(() => fs.rmSync(root, { force: true, recursive: true }));
const { cardCommand } = require('../bin/desktop');

test('the Windows card worker starts through cmd.exe with no path on the command line', () => {
  const { file, args, options } = cardCommand({ ALEKTOR_TOAST: '{}' });
  assert.match(file, /cmd\.exe$/i);
  assert.deepEqual(args, ['/d', '/v:off', '/s', '/c',
    '"start "" /b "%ALEKTOR_SHELL%" -STA -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%ALEKTOR_WORKER%" Card"']);
  // Windows PowerShell exits without running a script when it is detached.
  assert.equal(options.detached, undefined);
  assert.equal(options.windowsHide, true);
  assert.equal(options.windowsVerbatimArguments, true);
  assert.equal(options.stdio, 'ignore');
  assert.match(options.env.ALEKTOR_SHELL, /powershell\.exe$/i);
  assert.equal(options.env.ALEKTOR_WORKER, path.join(__dirname, '..', 'bin', 'toast.ps1'));
  assert.equal(options.env.ALEKTOR_TOAST, '{}');
});

test('a real PowerShell worker runs from a hostile profile path and outlives a short-lived parent', {
  skip: process.platform !== 'win32',
}, async () => {
  const worker = path.join(root, 'probe.ps1');
  const mark = path.join(root, 'ran.txt');
  fs.writeFileSync(worker, 'param($Action)\r\nStart-Sleep -Milliseconds 1500\r\n' +
    '[IO.File]::WriteAllText($env:ALEKTOR_PROBE, $Action)\r\n');
  // Like a hook or the Test command, the parent has nothing else to do after
  // the launch. It must not end, and take cmd.exe with it, before the worker exists.
  const parent = `
    const { cardCommand, launchCard } = require(${JSON.stringify(path.join(__dirname, '..', 'bin', 'desktop'))});
    launchCard({ ...process.env, ALEKTOR_PROBE: ${JSON.stringify(mark)} }, () => {}, env => {
      const command = cardCommand(env);
      command.options.env.ALEKTOR_WORKER = ${JSON.stringify(worker)};
      return command;
    });
  `;
  const started = Date.now();
  execFileSync(process.execPath, ['-e', parent], { timeout: 15000 });
  assert.ok(Date.now() - started < 5000, 'the parent waited for more than the launch');
  assert.equal(fs.existsSync(mark), false);
  const deadline = Date.now() + 20000;
  while (!fs.existsSync(mark) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(fs.readFileSync(mark, 'utf8'), 'Card');
});

test('C# is compiled from the framework folder, not from the folder the worker was started in', () => {
  for (const name of ['toast.ps1', 'windows.ps1']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'bin', name), 'utf8');
    const compiles = text.match(/Add-Type (?!-AssemblyName)/g) || [];
    const guarded = text.match(/Invoke-AlektorCompiler \{ Add-Type (?!-AssemblyName)/g) || [];
    assert.equal(compiles.length, 2, name);
    assert.equal(guarded.length, compiles.length, name);
  }
});

test('a foreign System.dll in the current folder, as inside the installer, does not stop the card', {
  skip: process.platform !== 'win32',
}, () => {
  // NSIS unpacks its own native System.dll into the folder the installer runs in.
  const folder = path.join(root, 'installer-folder');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'System.dll'), 'not a .NET assembly');
  const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const run = script => execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { cwd: folder, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const source = name => `'public static class ${name} { public static int X = 7; }'`;
  // The trap is real: csc.exe looks in the current folder first.
  assert.equal(run(`try { Add-Type ${source('AlektorTrap')}; 'compiled' } catch { 'failed' }`), 'failed');
  const delivery = path.join(__dirname, '..', 'bin', 'delivery.ps1');
  assert.equal(run(`. '${delivery}'; $Before = [Environment]::CurrentDirectory; ` +
    `Invoke-AlektorCompiler { Add-Type ${source('AlektorSafe')} }; ` +
    `"$([AlektorSafe]::X) $([Environment]::CurrentDirectory -eq $Before)"`), '7 True');
  // A failed compilation still returns to the folder it came from.
  assert.equal(run(`. '${delivery}'; $Before = [Environment]::CurrentDirectory; ` +
    `try { Invoke-AlektorCompiler { Add-Type 'not C#' } } catch { }; [Environment]::CurrentDirectory -eq $Before`), 'True');
});

test('iPhone alerts for ChatGPT and Codex use universal links that open the app, or Safari without it', () => {
  const { alertBody } = require('../bin/alerts.cjs');
  const { privateAlert } = require('../bin/alektor');
  const home = 'https://chatgpt.com/#native';
  for (const [app, url] of [['ChatGPT', 'https://chatgpt.com/c/0123abcd-private'],
    ['Codex', 'https://chatgpt.com/codex/tasks/task_e_private']]) {
    const p = { app, target: { app: 'chrome', url }, event: 'done', sensor: true };
    // Private by default: only the fixed app root leaves the computer.
    const body = alertBody({}, privateAlert({}, p));
    assert.equal(body.click, home);
    assert.equal(body.actions[0].url, home);
    assert.doesNotMatch(JSON.stringify(body), /private/);
    // Opted in: the tap opens the same conversation or task.
    const cfg = { exactPhoneLinks: true };
    const exact = alertBody(cfg, privateAlert(cfg, p));
    assert.equal(exact.click, url);
    assert.deepEqual(exact.actions, [{ action: 'view', label: 'Open', url }]);
    // Android keeps its verified HTTPS App Links.
    assert.equal(alertBody({ ...cfg, phonePlatform: 'android' }, privateAlert(cfg, p)).click, url);
    // Queries, fragments, other hosts and the non-universal Codex home never become the tap.
    for (const bad of [url + '?token=secret', url + '#secret', url.replace('chatgpt.com', 'chatgpt.com.example'),
      'https://chatgpt.com/codex', 'https://chatgpt.com/c/a/b']) {
      p.target.url = bad;
      assert.equal(alertBody(cfg, privateAlert(cfg, p)).click, home, bad);
    }
  }
});

// A server that leaves the first requests unanswered, like a connection that lost a packet.
async function stalling(t, unanswered) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push(Date.now());
    req.resume();
    if (calls.length > unanswered) res.end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { calls, cfg: { ntfyServer: 'http://127.0.0.1:' + server.address().port, topic: 'test' } };
}

test('a background alert keeps trying the phone after both quick attempts time out', async t => {
  const { sendPush, pushSeries } = require('../bin/alerts.cjs');
  const { calls, cfg } = await stalling(t, 2);
  const result = await pushSeries(cfg, { event: 'done', channel: 'code', deliveryId: 'sensor' }, { topic: 'test' });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 3);
  // The third attempt waits first: the stall is rarely over at once.
  assert.ok(calls[2] - calls[1] >= 2400, 'no pause before the slow attempt');
  assert.match(fs.readFileSync(path.join(root, '.alektor', 'alektor.log'), 'utf8'), /\[sensor\] phone attempt 3 Click=default\r?\n.*phone HTTP 200/);
  // Somebody waits for a direct call: two quick attempts, as before.
  const quick = await stalling(t, 9);
  let started = Date.now();
  assert.match((await sendPush(quick.cfg, { topic: 'test' })).error, /timed out/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(quick.calls.length, 2);
  // A cloud hook is waited for too. Its server must be HTTPS, so a silent socket stands in.
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return;
  const sockets = new Set();
  const silent = net.createServer(socket => { sockets.add(socket); socket.on('error', () => {}); });
  await new Promise(resolve => silent.listen(0, '127.0.0.1', resolve));
  t.after(() => { for (const socket of sockets) socket.destroy(); silent.close(); });
  started = Date.now();
  const cloud = { ntfyServer: 'https://127.0.0.1:' + silent.address().port, topic: 'test', cloud: true };
  assert.match((await pushSeries(cloud, { event: 'done', channel: 'code' }, { topic: 'test' })).error, /timed out/);
  assert.ok(Date.now() - started < 5000);
});

test('a Claude Code helper that ends a few seconds after Stop is not a second "finished"', () => {
  const { claudeEvent } = require('../bin/alerts.cjs');
  const cfg = { minSeconds: 0 };
  const session_id = 'session-with-helper';
  claudeEvent({ hook_event_name: 'UserPromptSubmit', session_id }, cfg);
  assert.equal(claudeEvent({ hook_event_name: 'Stop', session_id }, cfg).event, 'done');
  // Prompt suggestions and side questions run as internal agents: SubagentStop with no SubagentStart.
  assert.equal(claudeEvent({ hook_event_name: 'SubagentStop', session_id, agent_id: 'helper', agent_type: '' }, cfg), undefined);
  // A subagent started with the Agent tool is announced first and still alerts.
  claudeEvent({ hook_event_name: 'SubagentStart', session_id, agent_id: 'real', agent_type: 'Explore' }, cfg);
  const done = claudeEvent({ hook_event_name: 'SubagentStop', session_id, agent_id: 'real', agent_type: 'Explore' }, cfg);
  assert.equal(done.event, 'done');
  assert.match(done.title, /^Explore/);
});

// Chrome and Edge stop updating a window that another window covers completely.
// The helper keeps reading the old picture there, while the extension sees the end.
function covered() {
  const { createBroker } = require('../bin/event-broker');
  let now = 0;
  const calls = [];
  const broker = createBroker({ switches: () => 3, config: () => ({}), deliver: p => calls.push(p),
    diagnostic() {}, now: () => now });
  const at = async (ms, State, Scope = '42.1-100', Tab = '42.1') => {
    now = ms;
    await broker.observe({ App: 'Codex', State, Process: 'chrome', Window: 51, Scope, Tab, Pid: 44, Source: 'uia' });
  };
  const hidden = (ms, event, duration) => {
    now = ms;
    return broker.extension({ app: 'Codex', event, browser: 'chrome', duration }, () => true);
  };
  return { at, calls, hidden, events: () => calls.map(c => [c.event, c.source]) };
}

test('a covered browser window still reads "running": its turn ends once, and the alert knows the window', async () => {
  const { at, calls, hidden, events } = covered();
  for (let t = 0; t < 19000; t += 1300) await at(t, 'running');
  await hidden(19000, 'done', 18200);
  assert.deepEqual(events(), [['done', 'extension']]);
  const { pid, hwnd, process: name, tab, background, sensor } = calls[0].target;
  assert.deepEqual({ pid, hwnd, name, tab, background, sensor },
    { pid: 44, hwnd: 51, name: 'chrome', tab: '42.1', background: true, sensor: true });
  // Still covered: the helper repeats the old picture.
  for (let t = 20300; t < 62000; t += 1300) await at(t, 'running');
  // The user comes back and the page shows Send.
  await at(62000, 'settling'); await at(64200, 'complete'); await at(66400, 'complete');
  assert.deepEqual(events(), [['done', 'extension']]);
  // The next turn in the same tab is a new turn.
  await at(70000, 'running'); await at(75000, 'running'); await at(80000, 'settling'); await at(82200, 'complete');
  assert.deepEqual(events(), [['done', 'extension'], ['done', 'uia']]);
});

test('an approval reported from a covered window is not repeated when the window comes back', async () => {
  const { at, calls, hidden, events } = covered();
  for (let t = 0; t < 5000; t += 1300) await at(t, 'running');
  await hidden(5000, 'approval', 4800);
  assert.equal(calls[0].target.hwnd, 51);
  for (let t = 6300; t < 30000; t += 1300) await at(t, 'running');
  await at(30000, 'approval'); await at(31300, 'approval');
  assert.deepEqual(events(), [['approval', 'extension']]);
  await at(40000, 'running'); await at(45000, 'running'); await at(50000, 'settling'); await at(52200, 'complete');
  assert.deepEqual(events(), [['approval', 'extension'], ['done', 'uia']]);
});

test('a hidden page the helper never saw does not end the turn of another tab', async () => {
  const { at, calls, hidden, events } = covered();
  // One visible tab has been working for a minute.
  for (let t = 0; t < 61000; t += 1300) await at(t, 'running', '42.2-200', '42.2');
  // Another tab, opened in the background, ends a five-second turn.
  await hidden(61000, 'done', 5000);
  assert.deepEqual(events(), [['done', 'extension']]);
  assert.equal(calls[0].target.hwnd, undefined);
  await at(62000, 'running', '42.2-200', '42.2'); await at(70000, 'settling', '42.2-200', '42.2');
  await at(72200, 'complete', '42.2-200', '42.2');
  assert.deepEqual(events(), [['done', 'extension'], ['done', 'uia']]);
  assert.equal(calls[1].target.tab, '42.2');
});

test('a clicked card stands in front before it opens the agent, and opens it before it closes', () => {
  const card = fs.readFileSync(path.join(__dirname, '..', 'bin', 'toast.ps1'), 'utf8');
  const click = card.match(/\$Open = \{[\s\S]*?\r?\n    \}\r?\n/)[0];
  const order = ['$Choice.Open = $true', '[AlektorWindow]::GetForegroundWindow()',
    '[AlektorWindow]::SetForegroundWindow($Form.Handle)', '$Lease.Dispose()', 'Open-AlektorCardTarget $Data', '$Form.Close()']
    .map(text => click.indexOf(text));
  assert.ok(order.every(index => index >= 0), 'missing step: ' + order);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // Nothing is opened after the card has gone: Windows has withdrawn the right by then.
  const after = card.slice(card.indexOf('[Windows.Forms.Application]::Run($Form)'), card.indexOf("if ($Action -eq 'Card')"));
  assert.doesNotMatch(after, /Open-AlektorTarget|_open/);
  const open = card.match(/function Open-AlektorCardTarget[\s\S]*?\r?\n\}\r?\n/)[0];
  // A hidden-tab alert that knows its window raises it here. A browser may not bring itself forward.
  assert.match(open, /if \(\$Exact\) \{ Write-AlektorLog "source window focus=\$\(Set-AlektorForeground \$Exact \$Data\.target\.pid\)" \}/);
  assert.match(open, /elseif \(\$Data\.target\.background\) \{ \[void\]\[AlektorWindow\]::AllowSetForegroundWindow\(\[uint32\]::MaxValue\) \}/);
  assert.match(open, /\$Node\.WaitForExit\(5000\)/);
  // The window that was in front when the card was clicked still counts as the active one.
  assert.match(card, /"\$Handle" -eq \$env:ALEKTOR_FRONT/);
});

// ntfy.sh reaches iPhones through one shared Firebase project that fails at set
// minutes of every hour. Bark hands the alert to Apple itself.
function phoneServer(t, status = 200) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => {
      seen.push({ path: req.url, headers: req.headers, body: JSON.parse(data) });
      res.statusCode = status;
      res.end('{}');
    });
  });
  t.after(() => server.close());
  return new Promise(resolve => server.listen(0, '127.0.0.1', () =>
    resolve({ seen, url: 'http://127.0.0.1:' + server.address().port })));
}

test('an iPhone with a Bark key gets the alert through Bark, straight to Apple, and ntfy is not contacted', async t => {
  const { alertBody, sendPush } = require('../bin/alerts.cjs');
  const bark = await phoneServer(t), ntfy = await phoneServer(t);
  const key = 'Kq7' + 'x'.repeat(19);
  const cfg = { phonePlatform: 'ios', barkKey: key, barkServer: bark.url + '/', ntfyServer: ntfy.url, topic: 'secret-topic', language: 'en' };
  const codex = alertBody(cfg, { event: 'done', title: 'Codex · finished', message: 'Codex', target: {},
    phoneTarget: { agent: 'Codex', homeUrl: 'https://chatgpt.com/codex' } });
  assert.deepEqual(await sendPush(cfg, codex, 'code', 'bark-1'), { ok: true });
  const claude = alertBody(cfg, { event: 'approval', title: 'Claude · approval', message: 'Claude', target: {},
    phoneTarget: { agent: 'Claude', homeUrl: 'claude://' } });
  assert.deepEqual(await sendPush(cfg, claude, 'chat', 'bark-2'), { ok: true });
  assert.equal(ntfy.seen.length, 0);
  assert.deepEqual(bark.seen.map(r => r.path), ['/push', '/push']);
  // Each alert carries its own id, as text: Bark ignores a number.
  const [first, second] = bark.seen.map(r => r.body);
  assert.match(first.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(first.id, second.id);
  // A tap opens the agent's app: a universal link for ChatGPT, the Claude scheme through iOS.
  assert.deepEqual(first, { device_key: key, title: '✅ Codex · finished', body: 'Codex',
    url: 'https://chatgpt.com/#native', group: 'Alektor', level: 'active', id: first.id });
  assert.deepEqual(second, { device_key: key, title: '⚠️ Claude · approval', body: 'Claude',
    url: 'claude://', group: 'Alektor', level: 'timeSensitive', id: second.id });
  assert.equal(bark.seen[0].headers['x-click'], undefined);
  const log = fs.readFileSync(path.join(root, '.alektor', 'alektor.log'), 'utf8');
  assert.match(log, /\[bark-1\] phone attempt 1 Click=https app bark\r?\n.*\[bark-1\] phone HTTP 200/);
  assert.doesNotMatch(log, new RegExp(key + '|secret-topic'));
});

test('Android, and an iPhone without a usable Bark key, keep ntfy', async t => {
  const { alertBody, sendPush } = require('../bin/alerts.cjs');
  const bark = await phoneServer(t), ntfy = await phoneServer(t);
  const base = { barkServer: bark.url, ntfyServer: ntfy.url, topic: 'secret-topic', language: 'en' };
  const p = { event: 'done', title: 'Codex · finished', message: 'Codex', target: {},
    phoneTarget: { agent: 'Codex', homeUrl: 'https://chatgpt.com/codex' } };
  for (const cfg of [{ ...base, phonePlatform: 'android', barkKey: 'x'.repeat(22) }, { ...base, phonePlatform: 'ios', barkKey: '' },
    { ...base, phonePlatform: 'ios' }, { ...base, phonePlatform: 'ios', barkKey: '../push?x=' + 'y'.repeat(12) }]) {
    assert.deepEqual(await sendPush(cfg, alertBody(cfg, p), 'code', 'ntfy-1'), { ok: true });
  }
  assert.equal(bark.seen.length, 0);
  assert.equal(ntfy.seen.length, 4);
  assert.equal(ntfy.seen[0].body.topic, 'secret-topic');
  assert.equal(ntfy.seen[0].body.click, 'https://chatgpt.com/codex');
  assert.equal(ntfy.seen[1].body.click, 'https://chatgpt.com/#native');
  assert.equal(ntfy.seen[1].headers['x-click'], 'https://chatgpt.com/#native');
});

// The owner has an iPhone and an Android: one setting sends every alert to both.
test('with "both" the iPhone gets the alert through Bark and the Android through ntfy, each with its own links', async t => {
  const { sendPush, pushPhones } = require('../bin/alerts.cjs');
  const bark = await phoneServer(t), ntfy = await phoneServer(t);
  const cfg = { phonePlatform: 'both', barkKey: 'Kq7' + 'x'.repeat(19), barkServer: bark.url, ntfyServer: ntfy.url,
    topic: 'secret-topic', language: 'en' };
  const send = (phone, body) => sendPush(phone, body, 'code', 'both-1');
  const codex = { event: 'done', title: 'Codex · finished', message: 'Codex', target: {},
    phoneTarget: { agent: 'Codex', homeUrl: 'https://chatgpt.com/codex' } };
  assert.deepEqual(await pushPhones(cfg, codex, send), { ok: true });
  assert.equal(bark.seen.length, 1);
  assert.equal(bark.seen[0].body.url, 'https://chatgpt.com/#native');
  assert.equal(ntfy.seen.length, 1);
  assert.equal(ntfy.seen[0].body.topic, 'secret-topic');
  assert.equal(ntfy.seen[0].body.click, 'https://chatgpt.com/codex');
  // Claude has the same link on both phones.
  const claude = { event: 'done', title: 'Claude · finished', message: 'Claude', target: {},
    phoneTarget: { agent: 'Claude', homeUrl: 'claude://' } };
  assert.deepEqual(await pushPhones(cfg, claude, send), { ok: true });
  assert.equal(bark.seen[1].body.url, 'claude://');
  assert.equal(ntfy.seen[1].body.click, 'claude://');
  // No Bark key: one ntfy alert with the Android links, and Bark is not contacted.
  assert.deepEqual(await pushPhones({ ...cfg, barkKey: '' }, codex, send), { ok: true });
  assert.equal(bark.seen.length, 2);
  assert.equal(ntfy.seen.length, 3);
  assert.equal(ntfy.seen[2].body.click, 'https://chatgpt.com/codex');
  // One phone is refused: the caller hears about it and the other phone still has its alert.
  const refusing = await phoneServer(t, 400);
  assert.match((await pushPhones({ ...cfg, barkServer: refusing.url }, codex, send)).error, /HTTP 400\. Check the Bark key/);
  assert.equal(ntfy.seen.length, 4);
  // One phone, as before: nothing is sent twice.
  assert.deepEqual(await pushPhones({ ...cfg, phonePlatform: 'ios' }, codex, send), { ok: true });
  assert.deepEqual(await pushPhones({ ...cfg, phonePlatform: 'android' }, codex, send), { ok: true });
  assert.equal(bark.seen.length, 3);
  assert.equal(ntfy.seen.length, 5);
});

test('a refused Bark key is reported as a Bark problem after one request', async t => {
  const { alertBody, sendPush } = require('../bin/alerts.cjs');
  const bark = await phoneServer(t, 400);
  const cfg = { phonePlatform: 'ios', barkKey: 'x'.repeat(22), barkServer: bark.url, language: 'en' };
  const r = await sendPush(cfg, alertBody(cfg, { event: 'done', target: {} }), 'code', 'bark-3');
  assert.equal(r.ok, false);
  assert.match(r.error, /HTTP 400\. Check the Bark key/);
  assert.equal(bark.seen.length, 1);
  assert.deepEqual(await sendPush({ ...cfg, barkServer: 'https://user:pw@example.org' }, alertBody(cfg, { event: 'done', target: {} }), 'code', 'bark-4'),
    { ok: false, error: 'Invalid Bark server. Use an HTTPS URL without credentials.' });
});

// Bark's own server needs more than a second. Asked again too early it sent the
// alert twice: on 14/12/2026 one "Claude finished" stood twice on the iPhone.
test('a slow Bark server is asked once, and a repeat after a lost answer replaces the alert instead of adding one', async t => {
  const { alertBody, sendPush } = require('../bin/alerts.cjs');
  const ids = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => {
      ids.push(JSON.parse(data).id);
      // An answer after two seconds, then one that never comes, then a prompt one.
      if (ids.length === 1) setTimeout(() => res.end('{}'), 2000);
      else if (ids.length === 3) res.end('{}');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const cfg = { phonePlatform: 'ios', barkKey: 'x'.repeat(22), barkServer: 'http://127.0.0.1:' + server.address().port, language: 'en' };
  const body = alertBody(cfg, { event: 'done', target: {} });
  assert.deepEqual(await sendPush(cfg, body, 'code', 'bark-5'), { ok: true });
  assert.equal(ids.length, 1);
  assert.deepEqual(await sendPush(cfg, body, 'code', 'bark-6'), { ok: true });
  assert.equal(ids.length, 3);
  assert.equal(ids[1], ids[2]);
  assert.notEqual(ids[0], ids[1]);
});

test('"alektor config barkKey" takes the key, the address the Bark app shows or the command its Copy button gives, and refuses anything else', () => {
  const cli = path.join(__dirname, '..', 'bin', 'alektor.js');
  const run = (...args) => {
    try { return { out: execFileSync(process.execPath, [cli, 'config', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), code: 0 }; }
    catch (e) { return { out: String(e.stderr), code: e.status }; }
  };
  const saved = () => JSON.parse(fs.readFileSync(path.join(root, '.alektor', 'config.json'), 'utf8'));
  const key = 'Ab3' + 'z'.repeat(19);
  const short = 'Qw7' + 'k'.repeat(5);
  assert.equal(run('barkKey', "curl -X GET 'https://api.day.app/" + short + "/title/body?group=example&ttl=600'").code, 0);
  assert.equal(saved().barkKey, short);
  assert.equal(run('barkKey', 'curl -X GET http://api.day.app/' + key + '/title').code, 1);
  const blank = run('barkKey', "curl -X GET 'https://api.day.app/YOUR_KEY/title/body?group=example&ttl=600'");
  assert.equal(blank.code, 1);
  assert.match(blank.out, /still says YOUR_KEY/);
  assert.equal(run('barkKey', 'YOUR_KEY').code, 1);
  assert.equal(saved().barkKey, short);
  assert.equal(run('barkKey', 'https://api.day.app/' + key + '/Here is the body').code, 0);
  assert.equal(saved().barkKey, key);
  assert.equal(saved().barkServer, 'https://api.day.app');
  assert.equal(run('barkKey', 'https://bark.example.org/' + key).code, 0);
  assert.equal(saved().barkServer, 'https://bark.example.org');
  const refused = run('barkKey', 'https://api.day.app/');
  assert.equal(refused.code, 1);
  assert.match(refused.out, /not a Bark key/);
  assert.equal(saved().barkKey, key);
  assert.equal(run('barkKey', key).code, 0);
  assert.equal(saved().barkServer, 'https://bark.example.org');
  assert.equal(run('barkKey', '').code, 0);
  assert.equal(saved().barkKey, '');
});

test('"alektor notify" with phonePlatform "both" sends one alert to Bark and one to ntfy', async t => {
  const { execFile } = require('node:child_process');
  const bark = await phoneServer(t), ntfy = await phoneServer(t);
  const key = 'Zt4' + 'm'.repeat(19);
  fs.mkdirSync(path.join(root, '.alektor'), { recursive: true });
  fs.writeFileSync(path.join(root, '.alektor', 'config.json'), JSON.stringify({ mode: 'push', phonePlatform: 'both', barkKey: key,
    barkServer: bark.url, ntfyServer: ntfy.url, topic: 'secret-topic', language: 'en' }));
  // The servers answer from this process, so the command must not block it.
  const code = await new Promise(resolve => execFile(process.execPath,
    [path.join(__dirname, '..', 'bin', 'alektor.js'), 'notify', '--event', 'done', '--agent', 'claude', 'Finished'],
    error => resolve(error ? error.code : 0)));
  assert.equal(code, 0);
  assert.equal(bark.seen.length, 1);
  assert.equal(bark.seen[0].body.device_key, key);
  assert.equal(ntfy.seen.length, 1);
  assert.equal(ntfy.seen[0].body.topic, 'secret-topic');
  assert.equal(bark.seen[0].body.url, ntfy.seen[0].body.click);
});
