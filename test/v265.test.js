'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createInterface } = require('node:readline');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor [profile] Δ '));
Object.assign(process.env, { HOME: root, USERPROFILE: root, LOCALAPPDATA: root, ALEKTOR_MODE: 'both' });
after(() => fs.rmSync(root, { force: true, recursive: true }));
const { alertBody, sendPush, home, setEnabled } = require('../bin/alerts.cjs');
const { privateAlert } = require('../bin/alektor');
const { windowsPopup, saveActivation } = require('../bin/desktop');
const { createBroker, listen, request } = require('../bin/event-broker');
const { browserSession } = require('../bin/sensor');
const directory = path.join(root, 'Browser');
require('../installer/browser-build')(directory);
const read = file => fs.readFileSync(path.join(directory, file), 'utf8');
const readLog = () => fs.readFileSync(path.join(home, 'alektor.log'), 'utf8');

function fixture() {
  let now = 0, mask = 3;
  const calls = [];
  const broker = createBroker({ switches: () => mask, config: () => ({}), deliver: p => calls.push(p),
    diagnostic() {}, now: () => now });
  const at = async (ms, State, Scope = '42.1-100', App = 'Codex', Process = 'chrome') => {
    now = ms;
    await broker.observe({ App, State, Process, Window: 51, Scope, Tab: '42.1', Pid: 44, Source: 'uia' });
  };
  return { at, calls, broker, set: value => broker.reset(mask = value) };
}

test('switching tabs or minimizing preserves a live turn without timing out into done', async () => {
  for (const [app, browser] of [['Codex', 'chrome'], ['ChatGPT', 'msedge']]) {
    const { at, calls } = fixture();
    const seen = (t, state) => at(t, state, 'original', app, browser);
    await seen(0, 'running');
    await seen(500, 'background');
    await at(24000, 'ready', 'different', app, browser);
    await at(28000, 'complete', 'different', app, browser);
    await seen(90000, 'unknown');
    await seen(93000, 'settling');
    assert.equal(calls.length, 0);
    await seen(95800, 'complete');
    await seen(98600, 'complete');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target.tab, '42.1');
    assert.equal(calls[0].target.hwnd, 51);
    await seen(101000, 'running');
    await seen(102000, 'background');
    await seen(190000, 'approval');
    await seen(195000, 'approval');
    assert.deepEqual(calls.map(c => c.event), ['done', 'approval']);
    await seen(207000, 'ready');
    await seen(240000, 'settling');
    assert.equal(calls.length, 2);
    await seen(242200, 'complete'); // last sample before the document is released
    assert.deepEqual(calls.map(c => c.event), ['done', 'approval', 'done']);
  }
});

test('hidden browser turns expire or reset on OFF and a late UIA reply cannot duplicate a site toast', async () => {
  const { at, calls, set, broker } = fixture();
  await at(0, 'running'); await at(5, 'background');
  await at(1900000, 'settling'); await at(1903000, 'complete');
  assert.equal(calls.length, 0);
  await at(2000000, 'running'); await at(2000001, 'background');
  await broker.observe({ App: 'Codex', State: 'done', Source: 'toast', Process: 'chrome', Scope: '123' });
  assert.equal(calls[0].target.tab, '42.1');
  await at(2200000, 'settling'); await at(2203000, 'complete');
  await at(2300000, 'running'); await at(2301000, 'background');
  set(1); set(3);
  await at(2305000, 'settling'); await at(2307900, 'complete');
  assert.equal(calls.length, 1);
});

test('sensor uses a direct Windows card, retains only an opaque activation and obeys mute', async () => {
  const { at, calls } = fixture();
  await at(0, 'running'); await at(1000, 'settling'); await at(3500, 'complete');
  let card;
  const data = { ...calls[0], deliveryId: 'sensor', title: 'Codex', message: 'Codex' };
  const noToast = () => assert.fail('Unexpected toast');
  await windowsPopup(data, noToast, env => { card = env; });
  assert.equal(JSON.parse(card.ALEKTOR_TOAST).target.hwnd, 51);
  assert.deepEqual(JSON.parse(fs.readFileSync(card.ALEKTOR_TARGET_FILE)), { app: 'chrome', sensor: true });
  assert.match(readLog(), /\[sensor\] desktop direct card/);
  try {
    setEnabled(false, 'code');
    await windowsPopup(data, noToast, () => assert.fail('muted card'));
  } finally { setEnabled(true, 'code'); }
});

test('ntfy Click, X-Click and Open use fixed app roots and a separate safe Web action', async t => {
  const received = [];
  const server = http.createServer(async (req, res) => {
    let payload = '';
    for await (const data of req) payload += data;
    received.push([req.headers, JSON.parse(payload)]);
    res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const cfg = { ntfyServer: 'http://127.0.0.1:' + server.address().port, topic: 'private-topic' };
  for (const [app, url] of [['ChatGPT', 'https://chatgpt.com/#native'], ['Codex', 'https://chatgpt.com/#native'],
    ['Gemini', 'gemini-app://'], ['Perplexity', 'perplexity-app://'], ['Grok', 'grok://'],
    ['GitHub Copilot', 'github://'], ['Claude web', 'claude://'], ['Copilot', 'https://copilot.microsoft.com/']]) {
    const p = privateAlert(cfg, { app, target: { app: 'chrome', url: 'https://chatgpt.com/c/private-chat' }, event: 'done' });
    const body = alertBody(cfg, p);
    await sendPush(cfg, body, p.channel, 'sensor');
    const [headers, wire] = received.at(-1);
    for (const v of [headers.click, headers['x-click'], wire.click, wire.actions[0].url]) assert.equal(v, url);
    assert.doesNotMatch(JSON.stringify(wire), /private-chat/);
    if (wire.actions.length === 2) {
      assert.equal(wire.actions[1].label, 'Web');
      assert.match(wire.actions[1].url, /^https:/);
      assert.equal(alertBody({ phonePlatform: 'android' }, p).click, wire.actions[1].url);
    }
  }
  assert.match(readLog(), /\[sensor\] phone HTTP 200/);
  assert.match(readLog(), /\[sensor\] phone attempt 1 Click=https app/);
  assert.match(readLog(), /\[sensor\] phone attempt 1 Click=gemini-app app/);
  assert.doesNotMatch(readLog(), /private|chatgpt.com|com.openai.chat|alektor-open|native/);
});

test('generated MV3 extension and the installed host allow exactly the same ID', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const id = crypto.createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex')
    .slice(0, 32).replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
  for (const file of ['installer/windows.ps1', 'native/windows/Alektor.Sensor/BrowserBridge.cs'])
    assert.ok(fs.readFileSync(path.join(__dirname, '..', file), 'utf8').includes('chrome-extension://' + id + '/'));
  assert.deepEqual(manifest.permissions, ['nativeMessaging']);
  assert.ok(manifest.content_scripts[0].matches.includes('https://chatgpt.com/*'));
  assert.ok(manifest.content_scripts[0].matches.every(v => /^https:\/\/[\w.-]+\//.test(v)));
});

function browser(hostname, pathname) {
  let tick = 100, pending, message, change, click, controls = [];
  const events = [];
  const port = { onMessage: { addListener(fn) { message = fn; } }, onDisconnect: { addListener() {} },
    postMessage(data) { events.push(data); } };
  const document = { hidden: false, addEventListener(type, fn) { if (type === 'click') click = fn; },
    removeEventListener() {}, querySelectorAll: () => controls };
  const location = { hostname, pathname };
  const context = vm.createContext({ location, document, chrome: { runtime: { connect: () => port } },
    MutationObserver: class { constructor(f) { change = f; } observe() {} disconnect() {} },
    setTimeout(fn) { pending = fn; return 1; }, clearTimeout() { pending = null; }, Date: { now: () => tick } });
  vm.runInContext(read('rules.js'), context);
  vm.runInContext(read('watch.js'), context);
  function step(label, ms = 300) {
    tick += ms;
    controls = label ? [{ matches: () => true, closest: () => null, getClientRects: () => [1],
      getAttribute: name => name === 'aria-label' ? label : null, dataset: {} }] : [];
    change();
    const fn = pending;
    pending = null;
    fn?.();
  }
  message({ mask: 3 });
  return { events, document, step, location, cancel: () => click({ isTrusted: true, target: { closest: () => controls[0] } }),
    set: mask => message({ mask }), delivered: () => events.filter(e => e.event !== 'connected').map(e => e.event) };
}

test('hidden-tab observer requires a real turn, handles Greek approval, cancel and repeat, and never forwards text', () => {
  for (const [host, path, app] of [['chatgpt.com', '/codex/tasks/private', 'Codex'],
    ['chatgpt.com', '/local/private', 'Codex'], ['chatgpt.com', '/c/private', 'ChatGPT'],
    ['gemini.google.com', '/app/private', 'Gemini'], ['claude.ai', '/chat/private', 'Claude web']]) {
    const b = browser(host, path);
    assert.equal(b.events[0].app, app);
    b.step('Stop generating');
    b.document.hidden = true;
    b.step('Αποστολή'); b.step('Stop generating', 400); b.step('Έγκριση'); b.step('Έγκριση');
    b.step('Stop generating'); b.step('Αποστολή'); b.step('Αποστολή', 2100); b.step('Αποστολή', 9000);
    b.step('Stop generating'); b.cancel(); b.step('Send'); b.step('Send', 2500);
    b.step('Stop generating'); b.set(0); b.step('Send'); b.step('Send', 2900);
    assert.deepEqual(b.delivered(), ['approval', 'done']);
    assert.doesNotMatch(JSON.stringify(b.events), /private|Έγκριση|generating/);
  }
  const b = browser('chatgpt.com', '/codex/tasks/private');
  b.step('Διακοπή'); b.document.hidden = true; b.step('Αποστολή'); b.step('Αποστολή', 2300);
  assert.deepEqual(b.delivered(), ['done']);
  assert.equal(browser('chatgpt.com.example.org', '/').events.length, 0);
});

test('native bridge uses the switch mask and opens the exact live tab only on an activation', { timeout: 8000 }, async t => {
  const socket = process.platform === 'win32' ? '\\\\.\\pipe\\AlektorBridge-' + process.pid :
    path.join(os.tmpdir(), 'ab-' + process.pid + '.sock');
  const f = fixture();
  await f.at(0, 'running'); await f.at(100, 'background');
  let client, connected, mask = 3;
  const server = listen(f.broker.decide, socket, () => {}, s => {
    connected = s;
    browserSession(s, f.broker, () => mask, () => {});
  });
  t.after(() => { client?.destroy(); connected?.destroy(); server.close(); });
  await once(server, 'listening');
  client = net.createConnection(socket);
  const lines = createInterface({ input: client })[Symbol.asyncIterator]();
  client.write('{"extension":1}\n');
  assert.deepEqual(JSON.parse((await lines.next()).value), { mask: 3 });
  const key = 'b'.repeat(32);
  const msg = { key, browser: 'chrome', app: 'Codex', event: 'done', duration: 123000 };
  client.write(JSON.stringify(msg) + '\n');
  for (let n = 0; n < 100 && !f.calls.length; n++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(f.calls.length, 1);
  const open = saveActivation(f.calls[0].target).split(':')[1];
  assert.deepEqual(await request({ open }, socket), { opened: true });
  assert.deepEqual(JSON.parse((await lines.next()).value), { open: key });
  assert.equal(await request({ open }, socket), null);
  await f.at(90000, 'settling'); await f.at(92100, 'complete');
  mask = 0;
  assert.deepEqual(JSON.parse((await lines.next()).value), { mask: 0 });
  client.write(JSON.stringify(msg) + '\n');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(f.calls.length, 1);
  assert.doesNotMatch(readLog(), new RegExp(key + '|' + open));
});

test('extension worker addresses only the live document in the correct browser window', async () => {
  let onConnect, onReply;
  const native = [], activated = [], focused = [];
  const host = { onMessage: { addListener(fn) { onReply = fn; } }, onDisconnect: { addListener() {} },
    postMessage(data) { native.push(data); }, disconnect() {} };
  const chrome = { runtime: { id: 'test', onConnect: { addListener(fn) { onConnect = fn; } },
    connectNative(name) { assert.equal(name, 'org.alektor.background'); return host; } },
    tabs: { async update(tab, options) { assert.ok(options.active); activated.push(tab); return { windowId: 31 }; } },
    windows: { async update(window, options) { assert.ok(options.focused); focused.push(window); } } };
  vm.runInNewContext(read('worker.js'), { chrome, crypto, navigator: { userAgent: 'Edg/120' } });
  function document(tab) {
    let report, close;
    onConnect({ sender: { id: 'test', frameId: 0, tab: { id: tab } }, postMessage() {},
      onDisconnect: { addListener(fn) { close = fn; } }, onMessage: { addListener(fn) { report = fn; } } });
    return { send: event => report({ app: 'ChatGPT', event, duration: 23000, url: 'private' }), close };
  }
  const one = document(10), two = document(20);
  onReply({ mask: 3 });
  two.send('connected'); two.send('done');
  one.send('connected');
  assert.equal(native[1].browser, 'msedge');
  assert.doesNotMatch(JSON.stringify(native), /private/);
  onReply({ open: native[1].key });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(activated, [20]);
  assert.deepEqual(focused, [31]);
  two.send('connected');
  onReply({ open: native[1].key });
  two.close(); one.close();
  assert.deepEqual(activated, [20]);
});
