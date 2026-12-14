'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { workerEnv, drainWorkers, removeHome, closeServer } = require('./workers.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor Ελληνικά '));
const file = name => path.join(root, name);
const read = f => fs.readFileSync(file(f), 'utf8');
const put = (f, value) => {
  fs.mkdirSync(path.dirname(file(f)), { recursive: true });
  fs.writeFileSync(file(f), value);
};
Object.assign(process.env, {
  HOME: root, USERPROFILE: root, LOCALAPPDATA: file('Local'), APPDATA: file('Roaming'),
  XDG_CONFIG_HOME: file('cfg'), COPILOT_HOME: file('custom/copilot'), GEMINI_CLI_HOME: root,
  CODEX_HOME: file('codex'), CLAUDE_CONFIG_DIR: file('claude'), GROK_HOME: file('grok'),
  ProgramFiles: file('empty'), 'ProgramFiles(x86)': file('empty'), VSCODE_PORTABLE: '',
  ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: 'test-only', ALEKTOR_REPEAT: '1', ALEKTOR_URL: '',
  VSCODE_PID: '', TERM_PROGRAM: '', WT_SESSION: '',
});
after(() => removeHome(root));
const { Agents, Browsers, Packages, Hooks } = require('../bin/agent-profiles.json');
const { apps, observation, channelBit } = require('../bin/task-state');
const { createBroker } = require('../bin/event-broker');
const { privateAlert } = require('../bin/alektor');
const { hookStatus } = require('../bin/sensor');
const { classify } = require('../bin/cli-adapters');
const { setup, installSelf, uninstall } = require('../bin/integrations');

function fixture(agent, process) {
  let now, mask = 3;
  const calls = [], events = [];
  const broker = createBroker({
    switches: () => mask, config: () => ({}), deliver: p => calls.push(p),
    diagnostic: line => events.push(line), now: () => now,
  });
  const raw = (State, Window = 31, Scope = 'tab-1') => ({
    App: agent.Id, Process: process, Window, Scope, State, Source: 'uia', Pid: 55,
    Text: 'private', Url: 'https://private.example/abc', Controls: 'private',
  });
  return { calls, events, raw,
    set: bits => broker.reset(mask = bits),
    hook: event => broker.decide({ app: agent.Id, event, source: 'hook', pid: 55 }),
    at: (t, ...args) => { now = t; return broker.observe(raw(...args)); },
  };
}

for (const agent of Agents) test(agent.Id + ' · routing, concurrent windows, cancellation, approval and dedupe', async () => {
  const processes = [...agent.Processes];
  if (agent.Sites.length || agent.Id === 'Other AI') processes.push(...Object.keys(Browsers));
  if (agent.Id === 'Other AI') processes.push('Unknown');
  if (Object.values(Packages).includes(agent.Id)) processes.push('Packaged', 'ApplicationFrameHost');
  assert.ok(processes.length);
  assert.equal(channelBit(agent.Id), agent.Channel === 'chat' ? 1 : 2);
  for (const process of processes) {
    const f = fixture(agent, process);
    const raw = f.raw('running');
    assert.equal(observation(raw)?.channel, agent.Channel, process);
    assert.equal(observation({ ...raw, Process: 'malformed' }), undefined);
    await f.at(0, 'ready');
    await f.at(100, 'running');
    await f.at(200, 'running', 32, 'tab-2');
    await f.at(300, 'settling');
    await f.at(400, 'settling', 32, 'tab-2');
    await f.at(2299, 'complete');
    assert.equal(f.calls.length, 0);
    await f.at(2300, 'complete');
    await f.at(2400, 'complete', 32, 'tab-2');
    await f.at(2500, 'complete');
    assert.deepEqual(f.calls.map(p => p.target.hwnd), [31, 32], process);
    assert.equal(f.calls[0].target.process, process);
    assert.equal(privateAlert({}, f.calls[0]).message, agent.Id);
    assert.doesNotMatch(JSON.stringify([f.calls, f.events]), /private/);
    await f.at(3000, 'running');
    await f.at(3100, 'lost');
    await f.at(3300, 'ready', 31, 'tab-2');
    await f.at(5400, 'complete', 31, 'tab-2');
    await f.at(6000, 'running');
    await f.at(6100, 'cancelled');
    await f.at(6300, 'ready');
    await f.at(8500, 'complete');
    assert.equal(f.calls.length, 2);
    await f.at(10000, 'running');
    await f.at(10500, 'approval');
    await f.at(11000, 'approval');
    assert.equal(f.calls.length, agent.Id === 'Other AI' ? 2 : 3);
    await f.at(12500, 'running');
    await f.at(13000, 'settling');
    const before = f.calls.length;
    assert.equal(f.hook('done'), true);
    await f.at(15000, 'complete');
    assert.equal(f.calls.length, before, 'one hook, no UIA repeat');
    f.set(3 ^ channelBit(agent.Id));
    await f.at(16000, 'running');
    await f.at(16500, 'approval');
    await f.at(16600, 'settling');
    await f.at(19000, 'complete');
    assert.equal(f.calls.length, before);
  }
});

test('ChatGPT Windows, Codex in Chrome and Gemini in Edge remain independent', async () => {
  assert.deepEqual(new Set(Object.values(Browsers)), new Set(['Chrome', 'Edge', 'Opera', 'Arc', 'Vivaldi', 'Brave', 'Firefox']));
  assert.equal(Packages['OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0'], 'ChatGPT');
  assert.equal(Packages['OpenAI.Codex_2p2nqsd0c76g0'], 'Codex');
  for (const id of ['ChatGPT', 'Codex', 'Claude web', 'Copilot', 'M365 Copilot', 'Grok', 'Gemini', 'AI Studio',
    'Manus', 'DeepSeek', 'Le Chat', 'Meta AI', 'Perplexity', 'GitHub Copilot', 'Jules', 'Lovable', 'Bolt', 'v0',
    'Replit Agent', 'Cursor', 'Windsurf', 'VS Code', 'JetBrains', 'Warp', 'Zed']) assert.ok(apps.has(id), id);
  const c = Agents.find(a => a.Id === 'Codex');
  assert.ok(c.Sites.includes('chatgpt.com/codex') && c.Sites.includes('chatgpt.com/local'));
  const f = fixture(c, 'chrome');
  f.set(2);
  await f.at(0, 'running');
  await f.at(900, 'settling');
  await f.at(3100, 'complete');
  assert.deepEqual(f.events, ['event Codex done uia']);
  assert.equal(f.hook('done'), false);
  assert.equal(f.calls[0].target.app, 'chrome');
  assert.equal(privateAlert({}, f.calls[0]).phoneTarget.homeUrl, 'https://chatgpt.com/codex');
});

test('installer adapters respect user edits, run their public event contracts and uninstall cleanly', async t => {
  const oldPath = process.env.PATH;
  process.env.PATH = root;
  t.after(() => { process.env.PATH = oldPath; });
  const gemini = '.gemini/settings.json', qwen = '.qwen/settings.json';
  const aider = '.aider.conf.yml', copilot = 'custom/copilot/hooks/alektor.json';
  const amp = 'cfg/amp/plugins/alektor.js', oc = 'cfg/opencode/plugins/alektor.js';
  const original = 'model: example';
  put(aider, original);
  put(gemini, '{"theme":"light"}');
  put(qwen, '{"hooks":{"Stop":[{"hooks":[{"command":"existing"}]}]}}');
  for (const name of [amp, oc, copilot]) fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  const installed = installSelf();
  const automatic = () => setup('all', 'win32', { automatic: true, silent: true, host: null });
  const rows = automatic();
  for (const id of ['amp', 'opencode', 'copilot', 'aider', 'qwen', 'gemini']) {
    assert.ok(rows.some(r => r.id === id && r.state === 'ready'), id);
    assert.ok(hookStatus().includes('hook ' + id + ' configured'));
  }
  assert.equal(hookStatus().length, Object.keys(Hooks).length);
  assert.doesNotMatch(hookStatus().join('\n'), /user|private|[/\\]/i);
  const before = [amp, oc, aider, copilot, qwen, gemini].map(read);
  automatic();
  assert.deepEqual([amp, oc, aider, copilot, qwen, gemini].map(read), before);
  assert.equal(read(aider + '.alektor-backup'), original);
  assert.match(read(aider), /notifications: true\nnotifications-command: .*hook aider/);
  const q = JSON.parse(read(qwen)).hooks;
  assert.equal(q.Stop.length, 2);
  assert.deepEqual(q.PermissionRequest[0].hooks[0].args, [installed, 'hook', 'qwen']);
  assert.equal(JSON.parse(read(gemini)).hooks.Notification[0].hooks[0].timeout, 10000);
  const cp = JSON.parse(read(copilot)).hooks;
  assert.match(cp.agentStop[0].powershell, /hook copilot$/);
  assert.equal(cp.notification[0].matcher, 'permission_prompt|elicitation_dialog');
  assert.equal(cp.permissionRequest, undefined);
  const signals = [];
  async function load(f) {
    const source = read(f).replace("import { spawn } from 'node:child_process';",
      'export const calls = []; const spawn = (_, args) => { calls.push(args.slice(-2)); return { on() {}, unref() {} }; };');
    const module = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
    signals.push(module.calls);
    return module;
  }
  const opencode = await (await load(oc)).Alektor();
  for (const type of ['session.idle', 'session.status', 'session.error', 'session.idle', 'session.status',
    'permission.asked', 'question.asked', 'session.idle', 'session.idle'])
    await opencode.event({ event: { type, properties: { sessionID: 'private', status: { type: 'busy' } } } });
  assert.deepEqual(signals[0], [['opencode', 'approval'], ['opencode', 'approval'], ['opencode', 'done']]);
  const handlers = {};
  (await load(amp)).default({ on: (name, action) => { handlers[name] = action; } });
  let unsubscribed = 0;
  const thread = { id: 'private', state: { subscribe(fn) {
    fn('running'); fn('awaiting-approval'); fn('awaiting-approval'); fn('running');
    return { unsubscribe() { unsubscribed++; } };
  } } };
  handlers['agent.start']({ thread }, { thread });
  for (const status of ['done', 'cancelled', 'error']) handlers['agent.end']({ status, thread });
  assert.equal(unsubscribed, 1);
  assert.deepEqual(signals[1], [['amp', 'approval'], ['amp', 'done']]);
  const edited = JSON.parse(read(qwen));
  edited.theme = 'new';
  put(qwen, JSON.stringify(edited));
  uninstall('win32');
  assert.equal(read(aider), original);
  for (const f of [amp, oc, copilot]) assert.equal(fs.existsSync(file(f)), false, f);
  assert.equal(read(gemini), '{"theme":"light"}');
  assert.deepEqual(JSON.parse(read(qwen)).hooks, { Stop: [{ hooks: [{ command: 'existing' }] }] });
  assert.equal(JSON.parse(read(qwen)).theme, 'new');
  put(aider, 'notifications-command: user-tool\n');
  put(amp, 'custom plugin');
  put(copilot, '{"custom":true}');
  assert.equal(automatic().filter(r => ['aider', 'amp', 'copilot'].includes(r.id) && r.state === 'failed').length, 3);
  uninstall('win32');
  assert.equal(read(aider), 'notifications-command: user-tool\n');
  assert.equal(read(amp), 'custom plugin');
  assert.equal(read(copilot), '{"custom":true}');
});

test('real hook workers on a temporary profile send only safe events to a local receiver', async t => {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => { bodies.push(JSON.parse(body)); res.end('{}'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => closeServer(server));
  put('.alektor/sensor-installed', '');
  const env = { ...process.env, ...workerEnv(root), ALEKTOR_SERVER: 'http://127.0.0.1:' + server.address().port };
  const cases = [
    ['qwen', { hook_event_name: 'Stop' }, 'done'],
    ['qwen', { hook_event_name: 'PermissionRequest' }, 'approval'],
    ['copilot', { stopReason: 'end_turn' }, 'done'],
    ['copilot', { notification_type: 'elicitation_dialog' }, 'approval'],
    ['gemini', { hook_event_name: 'Notification', notification_type: 'ToolPermission' }, 'approval'],
    ['amp', {}, 'done'], ['opencode', {}, 'approval'], ['aider', {}, 'approval'],
  ];
  for (const [kind, fields, event] of cases) {
    const args = [file('.alektor/alektor.js'), 'hook', kind];
    if (['amp', 'opencode'].includes(kind)) args.push(event);
    const input = JSON.stringify({ ...fields, message: 'private', cwd: 'secret', command: 'never' });
    assert.equal(execFileSync(process.execPath, args, { env, input, encoding: 'utf8' }), '');
    await drainWorkers(root);
    assert.equal(bodies.at(-1)?.message, Hooks[kind]);
    assert.equal(bodies.at(-1)?.priority, event === 'done' ? 4 : 5);
  }
  assert.equal(bodies.length, cases.length);
  assert.doesNotMatch(JSON.stringify(bodies), /private|secret|never/);
  assert.equal(classify('qwen', { hook_event_name: 'StopFailure' }), undefined);
  assert.equal(classify('copilot', { notification_type: 'agent_idle' }), undefined);
  assert.equal(classify('opencode', {}, 'private'), undefined);
  assert.equal(classify('amp', {}, 'error'), undefined);
  put('.alektor/off-code', '');
  execFileSync(process.execPath, [file('.alektor/alektor.js'), 'hook', 'amp', 'done'], { env });
  await drainWorkers(root);
  assert.equal(bodies.length, cases.length);
});
