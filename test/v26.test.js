'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { EventEmitter, once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor26-'));
Object.assign(process.env, { HOME: dir, USERPROFILE: dir, LOCALAPPDATA: dir,
  ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: 'test-only', ALEKTOR_URL: '' });
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { setEnabled, home, alertBody } = require('../bin/alerts.cjs');
const { privateAlert, notify } = require('../bin/alektor');
const { switchChannel, installSelf } = require('../bin/integrations');
const { saveActivation } = require('../bin/desktop');
const { Tasks, Correlation, observation, identity } = require('../bin/task-state');
const { mask, supervise } = require('../bin/sensor');
const { createBroker, listen, request } = require('../bin/event-broker');
fs.mkdirSync(home, { recursive: true });

test('generated sparse package declares Win32 and listener capabilities and matches the EXE identity', t => {
  // Run the real renderer in isolation, without touching a maintainer's signed staging files.
  const root = path.join(dir, 'manifest-build');
  for (const file of ['package.json', 'installer/sensor-build.js', 'native/windows/Alektor.Sensor/profiles.json',
    'native/windows/identity/AppxManifest.xml', 'native/windows/identity/app.manifest']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', file), path.join(root, file));
  }
  t.mock.method(require('node:child_process'), 'execFileSync', () => {});
  const { prepare, stage } = require(path.join(root, 'installer/sensor-build.js'));
  prepare({ ALEKTOR_PUBLISHER: 'CN=Example & Test', ALEKTOR_REVISION: '12' });
  const pkg = fs.readFileSync(path.join(stage, 'identity/AppxManifest.xml'), 'utf8');
  const exe = fs.readFileSync(path.join(stage, 'app.manifest'), 'utf8');
  const capabilities = pkg.match(/<Capabilities>([\s\S]*?)<\/Capabilities>/)?.[1];
  assert.match(capabilities, /<rescap:Capability\s+Name="runFullTrust"\s*\/>/);
  assert.match(capabilities, /<rescap:Capability\s+Name="unvirtualizedResources"\s*\/>/);
  assert.match(capabilities, /<uap3:Capability\s+Name="userNotificationListener"\s*\/>/);
  assert.match(pkg, /<uap10:AllowExternalContent>true<\/uap10:AllowExternalContent>/);
  const name = pkg.match(/<Identity\b[^>]*\bName="([^"]+)"/)[1];
  const publisher = pkg.match(/<Identity\b[^>]*\bPublisher="([^"]+)"/)[1];
  const id = pkg.match(/<Application\b[^>]*\bId="([^"]+)"/)[1];
  assert.equal(publisher, 'CN=Example &amp; Test');
  const msix = exe.match(/<msix\b[^>]+>/)[0];
  assert.ok(msix.includes('packageName="' + name + '"'));
  assert.ok(msix.includes('publisher="' + publisher + '"'));
  assert.ok(msix.includes('applicationId="' + id + '"'));
});

const snap = (State, Window = 42, Scope = '1') => ({
  App: 'Claude', Source: 'uia', State, Pid: 55, Process: 'Claude', Window, Scope,
});
function fixture() {
  const calls = [], events = [];
  let time = 0, enabled = 3;
  const broker = createBroker({ now: () => time, switches: () => enabled, config: () => ({}),
    deliver: item => calls.push(item), diagnostic: event => events.push(event) });
  return { calls, events, broker, set(mask) { enabled = mask; broker.reset(mask); },
    at(ms, state, ...args) { time = ms; return broker.observe(snap(state, ...args)); } };
}

test('idle, transient streaming pauses and a lone lost Stop are silent; a stable return to Send fires once', async () => {
  const f = fixture();
  for (const [at, state] of [[0, 'ready'], [10, 'running'], [400, 'unknown'], [900, 'ready'],
    [2100, 'running'], [2500, 'ready'], [4000, 'ready']]) await f.at(at, state);
  assert.equal(f.calls.length, 0);
  await f.at(4500, 'ready');
  await f.at(8500, 'ready');
  assert.deepEqual(f.calls.map(x => x.event), ['done']);
  assert.deepEqual(f.events, ['event Claude done uia']);
});

test('Cowork waiting, repeated snapshots, resumed task, second approval and explicit status', async () => {
  const f = fixture();
  for (const state of ['running', 'approval', 'approval', 'ready', 'running', 'approval', 'running']) {
    await f.broker.observe({ ...snap(state), App: 'Cowork' });
  }
  await f.broker.observe({ ...snap('complete'), App: 'Cowork', Source: 'uia5' });
  await f.at(2100, 'unknown', 87);
  await f.broker.observe({ ...snap('complete'), App: 'Cowork' });
  assert.deepEqual(f.calls.map(x => x.event), ['approval', 'approval', 'done']);
});

test('cancel, error, navigation, provider loss and stale snapshots do not finish a task', async () => {
  for (const state of ['cancelled', 'failed', 'lost']) {
    const f = fixture();
    await f.at(0, 'running');
    await f.at(700, 'ready');
    await f.at(950, state);
    await f.at(4000, 'ready');
    await f.at(8000, 'ready');
    assert.equal(f.calls.length, 0);
  }
  const f = fixture();
  await f.at(0, 'running');
  await f.at(500, 'ready', 42, 'other');
  await f.at(3200, 'ready', 42, 'other');
  await f.at(30000, 'ready');
  await f.at(34000, 'ready');
  assert.equal(f.calls.length, 0);
});

test('two simultaneous conversations and a fast second turn survive deduplication', async () => {
  const f = fixture();
  for (const [at, state] of [[1, 'running'], [500, 'ready'], [2500, 'ready']]) {
    for (const window of [42, 43]) await f.at(at, state, window);
  }
  await f.at(2600, 'running');
  await f.at(2800, 'ready');
  await f.at(4900, 'ready');
  assert.deepEqual(f.calls.map(x => x.target.hwnd), [42, 43, 42]);
});

test('only correlate compatible task identity, source and event, including subagents and toast IDs', () => {
  const c = new Correlation();
  const base = { app: 'Codex', event: 'done' };
  const id = identity({ session_id: 'one' }, {});
  assert.equal(id, identity({ 'thread-id': 'one' }, {}));
  assert.equal(c.accept({ ...base, id, source: 'hook' }, 0), true);
  assert.equal(c.accept({ ...base, id, source: 'mcp' }, 30), false);
  assert.equal(c.accept({ ...base, source: 'toast', token: '4' }, 150), false);
  assert.equal(c.accept({ ...base, source: 'toast', token: '4' }, 200), false);
  assert.equal(c.accept({ ...base, source: 'uia5', surface: 'a', cycle: 1 }, 2100), false);
  assert.equal(c.accept({ ...base, id, source: 'hook', event: 'approval' }, 2200), true);
  assert.equal(c.accept({ ...base, id: identity({ session_id: 'two' }, {}), source: 'mcp' }, 2500), true);
  assert.equal(c.accept({ ...base, source: 'toast', token: '8' }, 3100, 2), true);
  assert.equal(c.accept({ ...base, source: 'hook', subagent: true }, 3400), true);
  assert.equal(c.accept({ ...base, source: 'toast', token: '4' }, 10000), true);
});

test('OFF resets incomplete turns, filters a queued toast, and preserves independent channels', async () => {
  const f = fixture();
  await f.at(0, 'running');
  const pending = f.broker.observe({ App: 'Claude', Source: 'toast', State: 'done', Scope: '32' });
  f.set(2);
  await pending;
  await f.at(100, 'approval');
  await f.broker.observe({ ...snap('approval'), Process: 'Code', App: 'VS Code' });
  f.set(3);
  await f.at(200, 'ready');
  await f.at(2300, 'ready');
  assert.deepEqual(f.calls.map(x => x.app), ['VS Code']);
  f.set(0);
  await f.broker.observe({ ...snap('approval'), App: 'Cursor', Process: 'Cursor' });
  assert.equal(f.calls.length, 1);
});

test('minimum duration, UIA5 hints and malformed or untrusted events', () => {
  const tasks = new Tasks();
  for (const [at, state] of [[0, 'running'], [500, 'ready'], [2700, 'ready']])
    assert.equal(tasks.update(observation({ ...snap(state), Source: 'uia5' }), at, 4), undefined);
  for (const bad of [{ App: 'Alektor.Notify' }, { Source: 'other' }, { State: 'done' },
    { Scope: 'private message' }, { Window: 0 }, { Process: 'Other' }, { Process: 112 }])
    assert.equal(observation({ ...snap('running'), ...bad }), undefined);
  assert.equal(observation({ App: 'Alektor.Notify', Source: 'toast', Scope: '34', State: 'done' }), undefined);
  const event = observation({ ...snap('approval'), Body: 'private', Url: 'https://claude.ai.evil/chat/1', Text: 'private' });
  assert.doesNotMatch(JSON.stringify(event), /private|evil/);
});

test('permission denial and revocation keep UIA available; watchdog restarts a failed helper', () => {
  let time = 0, enabled = 3;
  const children = [], events = [], statuses = [];
  const s = supervise({ now: () => time, switches: () => enabled, observe: item => events.push(item),
    reset() {}, status: value => statuses.push(value),
    launch() {
      const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
        kill() { this.emit('close'); } });
      children.push(c);
      return c;
    } });
  s.tick();
  const c = children[0];
  assert.equal(c.stdin.read().toString(), '3\n');
  for (const Status of ['Denied', 'listening', 'Denied']) {
    c.stdout.write(JSON.stringify({ Status }) + '\n');
    c.stdout.write(JSON.stringify(snap('approval')) + '\n');
  }
  assert.equal(events.length, 3);
  enabled = 0;
  s.tick();
  c.stdout.write(JSON.stringify(snap('approval')) + '\n');
  assert.equal(events.length, 3);
  time = 36000;
  s.tick();
  assert.deepEqual(statuses, ['Denied', 'listening', 'Denied', 'offline']);
  time += 1100;
  s.tick();
  assert.equal(children.length, 2);
  assert.equal(children[1].stdin.read().toString(), '0\n');
  s.close();
});

test('live broker exchange claims one private activation and deduplicates hook and MCP', async t => {
  const socket = process.platform === 'win32' ? '\\\\.\\pipe\\AlektorTest-' + process.pid :
    path.join(os.tmpdir(), 'a26-' + process.pid + '.sock');
  const f = fixture();
  const server = listen(f.broker.decide, socket);
  t.after(() => server.close());
  await once(server, 'listening');
  const event = { app: 'Claude', event: 'done', id: identity({ conversation_id: 'one' }, {}) };
  assert.equal(await request({ ...event, source: 'hook' }, socket), true);
  assert.equal(await request({ ...event, source: 'mcp' }, socket), false);
  const target = { ...observation(snap('running')).target, url: 'https://claude.ai/chat/private', windowTitle: 'private' };
  const open = saveActivation(target).slice('alektor-open:'.length);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'open', open))), { app: 'Claude', sensor: true });
  assert.deepEqual(await request({ open }, socket), { pid: 55, hwnd: 42, process: 'Claude' });
  assert.equal(await request({ open }, socket), null);
});

test('exact links require explicit opt-in and official routes, even if a hook or MCP wins', () => {
  for (const [app, base, url] of [['Claude', 'claude://', 'https://claude.ai/chat/private'],
    ['ChatGPT', 'https://chatgpt.com/#native', 'https://chatgpt.com/c/private']]) {
    const p = { app, channel: 'chat', target: { app, url }, message: 'secret', title: 'secret', event: 'done' };
    const body = alertBody({}, privateAlert({}, p));
    assert.equal(body.click, base);
    assert.doesNotMatch(JSON.stringify(body), /private|secret/);
    const cfg = { exactPhoneLinks: true };
    const exact = alertBody(cfg, privateAlert(cfg, p));
    assert.equal(exact.actions.at(-1).url, url);
    // An opted-in conversation is a universal link. The tap itself opens it in the app.
    assert.equal(exact.click, url);
    p.target.url += '?token=secret';
    assert.equal(alertBody(cfg, privateAlert(cfg, p)).click, base);
  }
});

test('full sensor push path sends only safe labels and app home, with a redacted delivery log', async t => {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    calls.push({ headers: req.headers, body: JSON.parse(data) });
    res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); delete process.env.ALEKTOR_SERVER; });
  process.env.ALEKTOR_SERVER = 'http://127.0.0.1:' + server.address().port;
  const result = await notify({ sensor: true, source: 'uia', app: 'Claude', channel: 'chat', event: 'done',
    target: { app: 'Claude', url: 'https://claude.ai/chat/private' }, title: 'private', message: 'private' }, true);
  assert.equal(result.push.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['x-click'], 'claude://');
  assert.equal(calls[0].body.message, 'Claude');
  assert.doesNotMatch(JSON.stringify(calls), /private/);
  const log = fs.readFileSync(path.join(home, 'alektor.log'), 'utf8');
  assert.match(log, /\[sensor\] event Claude done/);
  assert.match(log, /\[sensor\] phone HTTP 200/);
  assert.match(log, /\[sensor\] sound disabled/);
  assert.doesNotMatch(log, /private|test-only|claude:|127\.0\.0\.1/);
});

test('installed switches never manage MCP or restart Claude and upgrades retain both mute files', () => {
  fs.writeFileSync(path.join(home, 'sensor-installed'), '');
  const host = { running() { throw Error('switch tried to restart Claude'); } };
  setEnabled(true);
  for (const [channel, expected] of [['chat', 2], ['code', 0]]) {
    switchChannel(false, channel, 'win32', host);
    assert.equal(mask(), expected);
  }
  installSelf();
  assert.equal(mask(), 0);
  switchChannel(true, 'chat', 'win32', host);
  assert.equal(mask(), 1);
  setEnabled(true);
  assert.equal(mask(), 3);
});

test('PowerShell install, unsigned fallback, upgrade and removal with mocked Windows deployment', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, () => {
  const exe = process.env.ALEKTOR_TEST_PWSH || 'powershell.exe';
  const output = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'sensor.ps1')], { encoding: 'utf8' });
  assert.match(output, /deployment checks passed/);
});

test('toast-only completion reuses a single desktop window, never guesses between two windows', async () => {
  const toast = { App: 'Claude', Source: 'toast', State: 'done' };
  const f = fixture();
  await f.at(0, 'running', 46);
  await f.broker.observe({ ...toast, Scope: '21' });
  assert.equal(f.calls[0].target.hwnd, 46);
  await f.at(50, 'running', 47);
  await f.broker.observe({ ...toast, Scope: '22' });
  assert.equal(f.calls[1].target.hwnd, undefined);
});

test('a waiting task needs a fresh running signal or explicit completion, never a disappearing prompt', async () => {
  const f = fixture();
  for (const [at, state] of [[0, 'running'], [400, 'approval'], [900, 'ready'], [4200, 'ready']])
    await f.at(at, state);
  assert.deepEqual(f.calls.map(x => x.event), ['approval']);
  await f.at(4700, 'complete');
  await f.at(6800, 'complete');
  assert.deepEqual(f.calls.map(x => x.event), ['approval', 'done']);
});

test('sensor installation keeps the Claude Code phone route distinct from the host editor', () => {
  const payload = { source: 'hook', event: 'done', kind: 'claude', channel: 'code',
    target: { app: 'Code', url: 'https://claude.ai/code/session_abc' } };
  assert.equal(alertBody({}, privateAlert({}, payload)).click, 'claude://code');
  const cfg = { exactPhoneLinks: true };
  assert.equal(alertBody(cfg, privateAlert(cfg, payload)).click, 'claude://code/session_abc');
});

function trayFixture(name) {
  const profile = path.join(dir, name, 'Test [profile] Δ');
  const root = path.join(profile, '.alektor');
  const env = { ...process.env, USERPROFILE: profile, HOME: profile, LOCALAPPDATA: profile };
  // Recursive fs.cpSync can corrupt Δ in the destination on Windows Node 22.
  // Exercise the real per-user install without registering hooks or launching apps.
  fs.mkdirSync(profile, { recursive: true });
  execFileSync(process.execPath, [path.resolve(__dirname, '../bin/alektor.js'), 'init'], { env, timeout: 10000 });
  for (const asset of require('../bin/integrations').assets) {
    assert.ok(fs.statSync(path.join(root, asset)).isFile(), asset);
  }
  for (const name of ['desktop-installed', 'sensor-installed']) fs.writeFileSync(path.join(root, name), '');
  // Exercise both directions of the real stream protocol on a host without WinForms.
  fs.writeFileSync(path.join(root, 'test-broker.js'), `
  require('./actual-sensor').start(() => require('node:child_process').spawn(process.execPath, ['test-helper.js'], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  }));
  `);
  fs.writeFileSync(path.join(root, 'test-helper.js'), `
  const input = require('node:readline').createInterface({ input: process.stdin });
  let active = false, pipe = false;
  input.on('line', line => {
    if (line === '3') active = true;
    if (line === 'pipe-ready') pipe = true;
    if (line === 'show' && active && pipe) console.log('{"Status":"shown"}');
    else if (active && pipe) console.log('{"Status":"listening","Permission":"Allowed","Text":"private-sample"}');
  });
  `);
  return { root, env };
}

test('diagnostics accepts the first Windows UTF-8 preamble and only exact show commands', async () => {
  const { root, env } = trayFixture('commands');
  fs.renameSync(path.join(root, 'sensor.js'), path.join(root, 'actual-sensor.js'));
  const child = spawn(process.execPath, ['test-broker.js'], {
    env, cwd: root, windowsHide: true, timeout: 10000,
  });
  const closed = once(child, 'close');
  const replies = [];
  let sent = false;
  try {
    for await (const line of require('node:readline').createInterface({ input: child.stdout })) {
      if (!sent && line === 'listening') {
        sent = true;
        // A .NET StreamWriter may flush its UTF-8 BOM before the first WriteLine.
        child.stdin.write(Buffer.from([0xef, 0xbb, 0xbf]));
        child.stdin.write('show\r\n');
      } else if (line === 'shown') {
        replies.push(line);
        if (replies.length === 1) child.stdin.write('\uFEFFshow\r\nshow extra\r\nshow\r\n');
        else child.stdin.end();
      }
    }
  } finally {
    if (!child.stdin.writableEnded) child.stdin.end();
  }
  const [code] = await closed;
  assert.deepEqual(replies, ['shown', 'shown']);
  assert.equal(code, 0);
  const log = fs.readFileSync(path.join(root, 'alektor.log'), 'utf8');
  assert.equal(log.match(/sensor diagnostics requested/g)?.length, 2);
  assert.doesNotMatch(log, /show extra|private-sample/);
});

test('PowerShell starts and recovers a real broker, reports missing helper, handles an open mutex and redacts stderr', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, () => {
  const { root, env } = trayFixture('tray');
  const output = execFileSync(process.env.ALEKTOR_TEST_PWSH || 'powershell.exe', ['-NoProfile', '-NonInteractive',
    '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'sensor-tray.ps1'), process.execPath, root],
  { timeout: 35000, encoding: 'utf8', env });
  assert.match(output, /tray supervision passed/);
});

test('helper lifecycle reports permission, subscription, callbacks, diagnostics and exit code without raw payloads', () => {
  const traces = [], replies = [], children = [];
  let time = 0, shown = 0;
  const s = supervise({
    now: () => time, switches: () => 3, observe() {}, reset() {},
    status: (value, reason) => replies.push(reason || value), trace: line => traces.push(line), shown: () => shown++,
    launch() {
      const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
      children.push(c);
      return c;
    },
  });
  s.tick();
  const c = children[0];
  const send = obj => c.stdout.write(JSON.stringify({ ...obj, Text: 'private-conversation' }) + '\n');
  c.emit('spawn');
  s.pipe('pipe-ready');
  assert.equal(c.stdin.read().toString(), '3\npipe-ready\n');
  for (const Status of ['Unspecified', 'listening', 'listening', 'receiving', 'shown', 'Denied']) send({ Status });
  send({ Status: 'error', Permission: 'Allowed', Code: '0x80070005' });
  assert.equal(shown, 1);
  assert.deepEqual(traces, ['helper started', 'helper ready', 'permission Unspecified', 'listener Unspecified',
    'permission Allowed', 'listener listening', 'listener receiving', 'permission Denied', 'listener Denied',
    'permission Allowed', 'listener error 0x80070005']);
  send({ Status: 'error', Permission: 'private-conversation', Code: 'private-conversation' });
  c.emit('close', 7);
  assert.equal(replies.at(-1), 'helper-exit 7');
  assert.equal(traces.at(-1), 'helper exit code=7');
  time += 1100;
  s.tick();
  assert.equal(children[1].stdin.read().toString(), 'pipe-ready\n3\n');
  children[1].stdout.write('{"Status":"input-closed"}\n');
  children[1].emit('close', 0);
  assert.equal(replies.at(-1), 'helper-input');
  assert.doesNotMatch(JSON.stringify({ traces, replies }), /private/);
  s.close();
});

test('synchronous helper launch failures back off and unrecognized error details are never forwarded', () => {
  let time = 0, attempts = 0;
  const messages = [];
  const s = supervise({
    now: () => time, observe() {}, reset() {}, switches: () => 3,
    trace: line => messages.push(line), status: (value, reason) => messages.push(reason),
    launch() {
      attempts++;
      throw Object.assign(new Error('private data'), { code: attempts === 1 ? 'EPERM' : 'private' });
    },
  });
  s.tick(); s.tick();
  assert.equal(attempts, 1);
  time += 1500;
  s.tick();
  assert.deepEqual(messages, ['helper start failed EPERM', 'helper-start EPERM', 'helper start failed unknown', 'helper-start unknown']);
  s.close();
});

test('a failed endpoint write reports an error and never reports ready', async () => {
  const endpoint = path.join(home, 'sensor-pipe');
  fs.mkdirSync(endpoint);
  try {
    const error = await new Promise(resolve => listen(() => true, undefined, resolve));
    assert.ok(error instanceof Error);
  } finally { fs.rmdirSync(endpoint); }
});

test('Claude Desktop settling ends one live reply once, including a long turn and a second reply', async () => {
  const f = fixture();
  await f.at(0, 'unknown');
  await f.at(3500, 'complete'); // Idle history or a restored window.
  for (let time = 4000; time <= 28000; time += 1200) await f.at(time, 'running');
  await f.at(28500, 'settling');
  await f.at(29400, 'settling');
  assert.equal(f.calls.length, 0);
  await f.at(30700, 'complete');
  await f.at(32900, 'complete');
  await f.at(36000, 'running');
  await f.at(38000, 'settling');
  await f.at(40100, 'complete');
  assert.deepEqual(f.events, ['event Claude done uia', 'event Claude done uia']);
  assert.deepEqual(f.calls.map(x => x.event), ['done', 'done']);
});

test('Claude confirmation rejects cancellation, navigation, provider loss, OFF and ambiguous pauses', async () => {
  for (const stop of ['cancelled', 'failed', 'lost', 'approval', 'off', 'navigation']) {
    const f = fixture();
    await f.at(0, 'running');
    await f.at(1200, 'settling');
    if (stop === 'off') { f.set(0); f.set(3); }
    else if (stop !== 'navigation') await f.at(2200, stop);
    const scope = stop === 'navigation' ? 'other' : '1';
    await f.at(3400, 'settling', 42, scope);
    assert.ok(!f.calls.some(c => c.event === 'done'));
    if (stop !== 'approval') {
      await f.at(4200, 'complete', 42, scope);
      await f.at(6500, 'complete', 42, scope);
      assert.equal(f.calls.length, 0);
    }
  }
  const f = fixture();
  await f.at(0, 'running');
  await f.at(500, 'settling');
  await f.at(2300, 'running');
  await f.at(2500, 'settling');
  await f.at(4700, 'settling'); // A settling sample alone cannot complete.
  assert.equal(f.calls.length, 0);
  await f.at(5000, 'complete');
  assert.equal(f.calls.length, 1);
  assert.equal(observation({ ...snap('settling'), Process: 'chrome' }), undefined);
  assert.equal(observation({ ...snap('settling'), App: 'Cowork' }), undefined);
});

test('Claude end confirmation coalesces a concurrent Windows notification', async () => {
  const f = fixture();
  await f.at(0, 'running');
  await f.at(1000, 'settling');
  await f.broker.observe({ App: 'Claude', Source: 'toast', State: 'done', Scope: '20' });
  await f.at(3300, 'complete');
  await f.at(5500, 'complete');
  assert.equal(f.calls.length, 1);
});

test('listener fallback logs only controlled stages and codes, never loses UIA or repeats stable statuses', () => {
  const traces = [], observed = [], replies = [];
  const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  const s = supervise({ launch: () => c, switches: () => 3, reset() {}, trace: line => traces.push(line),
    status: value => replies.push(value), observe: item => observed.push(item.State) });
  s.tick();
  const send = item => c.stdout.write(JSON.stringify(item) + '\n');
  for (const Status of ['fallback', 'fallback', 'polling', 'polled'])
    send({ Status, Operation: 'subscribe', Code: '0x800706BE', Permission: 'Allowed' });
  send({ Status: 'paused', Operation: 'snapshot', Code: '0x803E0105', Permission: 'Allowed' });
  send(snap('running'));
  send(snap('settling'));
  send(snap('complete'));
  assert.deepEqual(traces, ['helper ready', 'permission Allowed', 'listener fallback subscribe 0x800706BE',
    'listener polling', 'listener polled', 'listener paused snapshot 0x803E0105']);
  assert.deepEqual(observed, ['running', 'settling', 'complete']);
  assert.equal(replies.at(-1), 'paused snapshot 0x803E0105');
  send({ Status: 'paused', Operation: 'private text', Code: '0x800706BE', Permission: 'Allowed' });
  assert.doesNotMatch(JSON.stringify({ traces, replies }), /private/);
  s.close();
});
