'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');

const { workerEnv } = require('./workers.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor [health] Δ '));
const inRoot = name => path.join(root, name);
// Nothing in this file may look at, or write to, the real profile of the person who runs it.
Object.assign(process.env, { HOME: root, USERPROFILE: root, LOCALAPPDATA: inRoot('Local'), APPDATA: inRoot('Roaming'),
  XDG_CONFIG_HOME: inRoot('cfg'), CODEX_HOME: inRoot('custom/codex'), CLAUDE_CONFIG_DIR: inRoot('custom/claude'),
  COPILOT_HOME: inRoot('custom/copilot'), GEMINI_CLI_HOME: root, GROK_HOME: inRoot('.grok'),
  ProgramFiles: inRoot('programs'), 'ProgramFiles(x86)': inRoot('programs86'), ALEKTOR_MODE: 'both' });
after(() => fs.rmSync(root, { force: true, recursive: true }));
const { home } = require('../bin/alerts.cjs');
const { observation } = require('../bin/task-state');
const { createBroker, listen, request } = require('../bin/event-broker');
const { createHealth, claudeSessions, message } = require('../bin/health');
const labels = require('../bin/labels');
const { supervise, repairer, fingerprint } = require('../bin/sensor');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
fs.mkdirSync(home, { recursive: true });

function fixture(options = {}) {
  let now = 1000000, mask = 3;
  const calls = [], traces = [], raised = [], cleared = [], restarts = [];
  const health = { raise: (kind, app) => raised.push(kind + ' ' + app), clear: (kind, app) => cleared.push(kind + ' ' + app) };
  const broker = createBroker({ switches: () => mask, config: () => options.config || {}, deliver: p => calls.push(p),
    diagnostic() {}, now: () => now, health, trace: line => traces.push(line), restarted: app => restarts.push(app) });
  const see = async (ms, State, App = 'VS Code', Process = 'Code', Pid = 100, Window = 7) => {
    now += ms;
    await broker.observe({ App, State, Process, Window, Scope: '', Pid, Source: 'uia' });
  };
  // One whole turn as the helper reports it: running, then two samples after the stop button left.
  const turn = async (...where) => {
    await see(1000, 'running', ...where);
    await see(5000, 'running', ...where);
    await see(400, 'settling', ...where);
    await see(2100, 'complete', ...where);
    await see(2200, 'complete', ...where);
  };
  return { broker, calls, traces, raised, cleared, restarts, see, turn, tick: ms => { now += ms; }, set: value => broker.reset(mask = value) };
}

test('the Code mode of the Claude app is a code agent that lives in the Claude window', () => {
  const o = observation({ App: 'Claude Code', State: 'running', Source: 'uia', Process: 'claude', Pid: 5, Window: 9, Scope: '' });
  assert.equal(o.channel, 'code');
  assert.equal(o.target.app, 'Claude');
  assert.equal(o.target.homeUrl, 'claude://code');
  assert.equal(o.target.process, 'Claude');
  assert.ok(observation({ App: 'Claude Code', State: 'settling', Source: 'uia', Process: 'Claude', Pid: 5, Window: 9, Scope: '' }));
  for (const Process of ['Code', 'chrome', 'Terminal', 'WindowsTerminal'])
    assert.equal(observation({ App: 'Claude Code', State: 'running', Source: 'uia', Process, Pid: 5, Window: 9, Scope: '' }), undefined);
  assert.equal(observation({ App: 'Claude', State: 'blind', Source: 'uia', Process: 'claude', Pid: 5, Window: 9, Scope: '' }), undefined);
});

test('a turn that a hook announced is left to the hook, and the screen is the fallback', async () => {
  const f = fixture();
  const id = digest('session-1');
  // No hook spoke: reading the VS Code window is all there is.
  await f.turn();
  assert.deepEqual(f.calls.map(c => c.app + ' ' + c.event + ' ' + c.source), ['VS Code done uia']);

  // The hook announced the turn and ended it. The screen says the same a moment later.
  f.broker.mark({ kind: 'start', app: 'VS Code', id, pid: 100 });
  await f.see(1000, 'running');
  await f.see(5000, 'running');
  assert.equal(f.broker.decide({ app: 'VS Code', event: 'done', source: 'hook', id }), true);
  await f.see(400, 'settling');
  await f.see(2100, 'complete');
  await f.see(2200, 'complete');
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.traces, ['left to hook VS_Code done']);

  // The person pressed Escape: no Stop hook. The screen must not invent a "done".
  f.broker.mark({ kind: 'start', app: 'VS Code', id, pid: 100 });
  await f.turn();
  assert.equal(f.calls.length, 1);
  assert.equal(f.traces.length, 2);

  // The same window twenty seconds later with no word from the hook: fallback again.
  f.tick(20000);
  await f.turn();
  assert.deepEqual(f.calls.map(c => c.event), ['done', 'done']);

  // A question on the screen while the hook owns the turn is the hook's to tell.
  f.broker.mark({ kind: 'start', app: 'VS Code', id, pid: 100 });
  await f.see(1000, 'running');
  await f.see(1000, 'approval');
  assert.equal(f.calls.length, 2);
  assert.equal(f.traces.at(-1), 'left to hook VS_Code approval');
  await f.see(1000, 'running');
  await f.see(400, 'settling');
  await f.see(2100, 'complete');
  await f.see(2200, 'complete');
  assert.equal(f.calls.length, 2);

  // Another VS Code process and another app are not covered by that session.
  f.broker.mark({ kind: 'start', app: 'VS Code', id, pid: 100 });
  await f.turn('VS Code', 'Code', 200, 8);
  await f.turn('Cursor', 'Cursor', 100, 9);
  assert.deepEqual(f.calls.slice(2).map(c => c.app), ['VS Code', 'Cursor']);
});

test('the hidden turn that names a Codex conversation is not a finished task', t => {
  const { codexTitleTurn } = require('../bin/cli-adapters');
  const codex = inRoot('codex-home'), before = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codex;
  t.after(() => { if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before; });
  const now = new Date(2026, 11, 19, 9, 40).getTime(), next = new Date(2026, 11, 20, 0, 5).getTime();
  const day = path.join(codex, 'sessions', '2026', '12', '19');
  const saved = '01a28d41-75b7-7863-89ff-11a367d73792', hidden = '01a28d41-8368-7920-8f0f-21c59ad1e737';
  const title = JSON.stringify({ title: 'Create approval test file', description: 'Create ok.txt' });
  const turn = (id, answer, client = 'Codex Desktop') =>
    ({ type: 'agent-turn-complete', 'thread-id': id, client, 'last-assistant-message': answer });

  // No folder of saved conversations, or an empty one: nothing can be said, so it is a real turn.
  assert.equal(codexTitleTurn(turn(hidden, title), now), false);
  fs.mkdirSync(day, { recursive: true });
  assert.equal(codexTitleTurn(turn(hidden, title), now), false);

  // The conversation is saved, its title turn is not.
  fs.writeFileSync(path.join(day, 'rollout-2026-12-19T09-43-27-' + saved + '.jsonl'), '');
  assert.equal(codexTitleTurn(turn(hidden, title), now), true);
  assert.equal(codexTitleTurn(turn(saved, title), now), false);
  assert.equal(codexTitleTurn(turn(saved, 'All tests pass.'), now), false);

  // Only that app, only that shape of answer.
  assert.equal(codexTitleTurn(turn(hidden, 'All tests pass.'), now), false);
  assert.equal(codexTitleTurn(turn(hidden, title, 'codex-tui'), now), false);
  assert.equal(codexTitleTurn(turn(hidden, title, undefined), now), true);
  assert.equal(codexTitleTurn({ ...turn(hidden, title), client: undefined }, now), false);
  assert.equal(codexTitleTurn(turn(hidden, JSON.stringify({ title: 'x' })), now), false);
  assert.equal(codexTitleTurn(turn(hidden, JSON.stringify({ title: 'x', description: 'y', more: 1 })), now), false);
  assert.equal(codexTitleTurn(turn(hidden, '["title","description"]'), now), false);
  assert.equal(codexTitleTurn(turn(hidden, 'null'), now), false);
  assert.equal(codexTitleTurn(turn('../' + hidden, title), now), false);
  assert.equal(codexTitleTurn(turn(undefined, title), now), false);
  assert.equal(codexTitleTurn({}, now), false);
  assert.equal(codexTitleTurn(null, now), false);

  // A conversation of yesterday evening that goes on after midnight.
  assert.equal(codexTitleTurn(turn(saved, title), next), false);
  assert.equal(codexTitleTurn(turn(hidden, title), next), true);
});

test('hooks of a session inside the Claude app cover its Code mode, a terminal session does not', async () => {
  const f = fixture();
  const where = ['Claude Code', 'claude', 300, 11];
  f.broker.mark({ kind: 'start', app: 'Claude Code', id: digest('terminal') });
  await f.turn(...where);
  assert.deepEqual(f.calls.map(c => [c.app, c.event, c.channel, c.target.app]), [['Claude Code', 'done', 'code', 'Claude']]);
  f.tick(20000);
  f.broker.mark({ kind: 'start', app: 'Claude Code', id: digest('in-app'), host: 'desktop' });
  await f.turn(...where);
  assert.equal(f.calls.length, 1);
  assert.equal(f.traces.at(-1), 'left to hook Claude_Code done');
  // A chat in the same window is never a hook's business.
  f.broker.mark({ kind: 'start', app: 'Claude Code', id: digest('in-app'), host: 'desktop' });
  await f.turn('Claude', 'claude', 300, 11);
  assert.deepEqual(f.calls.map(c => c.app), ['Claude Code', 'Claude']);
});

test('the pipe takes a mark from a hook and nothing else that looks like one', async t => {
  const address = '\\\\.\\pipe\\Alektor-test-' + crypto.randomBytes(8).toString('hex');
  const marks = [];
  const server = listen(() => true, address, () => {}, undefined, m => marks.push(m));
  await once(server, 'listening');
  t.after(() => server.close());
  const id = digest('s');
  assert.deepEqual(await request({ mark: 'start', app: 'VS Code', id, pid: 4321 }, address), {});
  assert.deepEqual(await request({ mark: 'seen', app: 'Claude Code', id, host: 'desktop' }, address), {});
  assert.deepEqual(marks, [{ kind: 'start', app: 'VS Code', id, pid: 4321, host: undefined },
    { kind: 'seen', app: 'Claude Code', id, pid: undefined, host: 'desktop' }]);
  for (const bad of [{ mark: 'done', app: 'VS Code', id }, { mark: 'start', app: 'Not an app', id }, { mark: 'start', app: 'VS Code', id: 'abc' },
    { mark: 'start', app: 'VS Code', id, pid: -1 }, { mark: 'start', app: 'VS Code', id, host: 'C:\\Users' }, { mark: 'start', app: 'VS Code' }])
    assert.equal(await request(bad, address), undefined);
  assert.equal(marks.length, 2);
  // An ordinary hook event still works on the same pipe.
  assert.equal(await request({ app: 'VS Code', event: 'done', source: 'hook', id }, address), true);
});

test('a Claude Code hook with nothing to announce still reports to the broker, without any text', {
  skip: process.platform !== 'win32',
}, async t => {
  const marks = [];
  const server = listen(() => true, undefined, () => {}, undefined, m => marks.push(m));
  await once(server, 'listening');
  t.after(() => server.close());
  fs.writeFileSync(path.join(home, 'sensor-installed'), '');
  t.after(() => fs.rmSync(path.join(home, 'sensor-installed'), { force: true }));
  const run = async (input, env) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'alektor.js'), 'hook', 'claude'],
      { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, ...env } });
    child.stdin.end(JSON.stringify(input));
    await once(child, 'close');
    const before = marks.length, deadline = Date.now() + 10000;
    while (marks.length === before && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  };
  const clean = { VSCODE_PID: '', TERM_PROGRAM: '', WT_SESSION: '', CLAUDE_CODE_ENTRYPOINT: '' };
  await run({ hook_event_name: 'UserPromptSubmit', session_id: 'private-session', prompt: 'my secret prompt', cwd: 'C:\\Secret\\Project' },
    { ...clean, VSCODE_PID: '4321', CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' });
  await run({ hook_event_name: 'SubagentStart', session_id: 'private-session', agent_id: 'a1', agent_type: 'Explore' },
    { ...clean, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' });
  assert.deepEqual(marks, [
    { kind: 'start', app: 'VS Code', id: digest('private-session'), pid: 4321, host: undefined },
    { kind: 'seen', app: 'Claude Code', id: digest('private-session'), pid: undefined, host: 'desktop' },
  ]);
  assert.doesNotMatch(JSON.stringify(marks), /secret|Secret|private-session|Explore/);
});

test('an app that the helper cannot read is reported, and one recognised screen clears it', async () => {
  const f = fixture();
  await f.broker.observe({ App: 'Claude', State: 'blind', Source: 'uia', Process: 'claude', Pid: 5, Window: 9 });
  await f.broker.observe({ App: 'Codex', State: 'blind', Source: 'uia', Process: 'Codex', Pid: 6, Window: 10 });
  await f.broker.observe({ App: 'No such app', State: 'blind', Source: 'uia', Process: 'x', Pid: 6, Window: 10 });
  assert.deepEqual(f.raised, ['blind Claude', 'blind Codex']);
  assert.equal(f.calls.length, 0);
  await f.see(1000, 'unknown', 'Claude', 'claude', 5, 9);
  assert.deepEqual(f.cleared, []);
  await f.see(1000, 'ready', 'Claude Code', 'claude', 5, 9);
  await f.see(1000, 'running', 'Codex', 'Codex', 6, 10);
  assert.deepEqual(f.cleared, ['blind Claude', 'blind Codex']);
  f.set(1);
  await f.broker.observe({ App: 'Codex', State: 'blind', Source: 'uia', Process: 'Codex', Pid: 6, Window: 10 });
  assert.equal(f.raised.length, 2);
  // The same app under a new process id was restarted. That is a reason to check its settings.
  assert.deepEqual(f.restarts, []);
  await f.see(1000, 'ready', 'Claude', 'claude', 77, 12);
  assert.deepEqual(f.restarts, ['Claude']);
});

test('each problem is told once a day, listed for the tray and never holds free text', async () => {
  const file = path.join(root, 'health-test.json');
  let now = 1e12;
  const alerts = [], log = [];
  const make = () => createHealth({ now: () => now, alert: (kind, app) => alerts.push(kind + ' ' + app), log: line => log.push(line), file });
  let health = make();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).problems, []);
  assert.equal(health.raise('hooks', 'Claude Code'), true);
  assert.equal(health.raise('hooks', 'Claude Code'), false);
  assert.equal(health.raise('blind', 'Claude'), true);
  for (const [kind, app] of [['other', 'Claude'], ['blind', 'C:\\Users\\me'], ['blind', ''], ['blind', 'x'.repeat(41)], ['blind', null], ['blind', 'a\nb']])
    assert.equal(health.raise(kind, app), false);
  assert.deepEqual(alerts, ['hooks Claude Code', 'blind Claude']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).problems.map(p => [p.kind, p.app]), [['hooks', 'Claude Code'], ['blind', 'Claude']]);
  assert.equal(health.clear('hooks', 'Claude Code'), true);
  assert.equal(health.clear('hooks', 'Claude Code'), false);
  // It comes back an hour later, and again after a restart of the broker: no second alert that day.
  now += 3600000;
  health.raise('hooks', 'Claude Code');
  health = make();
  assert.deepEqual(health.list(), []);
  now += 3600000;
  health.raise('hooks', 'Claude Code');
  assert.equal(alerts.length, 2);
  health.clear('hooks', 'Claude Code');
  now += 20 * 3600000;
  health.raise('hooks', 'Claude Code');
  assert.deepEqual(alerts, ['hooks Claude Code', 'blind Claude', 'hooks Claude Code']);
  assert.deepEqual(log.filter(l => l.includes('hooks')).slice(0, 2), ['health problem hooks Claude_Code', 'health ok hooks Claude_Code']);
  for (const language of ['el', 'en', 'xx'])
    for (const kind of ['hooks', 'blind', 'helper']) {
      const text = message({ language }, kind, 'Claude Code');
      assert.ok(text.title.length > 10 && text.message.length > 20);
      assert.equal(text.title.includes('Claude Code'), kind !== 'helper');
    }
  assert.equal(message({ language: 'el' }, 'blind', 'Codex').title, 'Το Alektor δεν βλέπει το Codex');
});

test('a whole Claude Code turn without a word from the hooks is noticed, anything less is not', () => {
  const dir = path.join(root, 'claude-sessions');
  fs.mkdirSync(dir);
  let now = 5000000;
  const contacts = new Map();
  const write = (pid, sessionId, status, statusUpdatedAt, extra = {}) => fs.writeFileSync(path.join(dir, pid + '.json'), JSON.stringify({
    pid, sessionId, cwd: 'C:\\Secret', name: 'private name', kind: 'interactive', entrypoint: 'claude-vscode', version: '2.1.352', status, statusUpdatedAt, ...extra }));
  const tick = claudeSessions({ dir, now: () => now, since: now, contact: id => contacts.get(id) });
  const pass = ms => { now += ms; return tick(); };

  // Busy before the broker listened: never judged.
  write(1, 'old', 'busy', now - 60000);
  assert.deepEqual(pass(0), []);
  write(1, 'old', 'idle', now + 1000);
  assert.deepEqual(pass(10000), []);
  assert.deepEqual(pass(10000), []);

  // A turn with the start hook.
  write(2, 'good', 'busy', now);
  contacts.set(digest('good'), now + 300);
  pass(5000);
  write(2, 'good', 'idle', now + 20000);
  assert.deepEqual(pass(21000), []);
  assert.deepEqual(pass(7000), [{ silent: false, seconds: 25, editor: true }]);

  // A turn that only its Stop hook reported (a scheduled wake-up has no prompt).
  write(2, 'good', 'busy', now);
  pass(1000);
  write(2, 'good', 'idle', now + 30000);
  pass(30000);
  contacts.set(digest('good'), now);
  assert.deepEqual(pass(7000).map(r => r.silent), [false]);

  // No hook at all, in a terminal.
  write(3, 'mute', 'busy', now, { entrypoint: 'cli' });
  pass(1000);
  write(3, 'mute', 'idle', now + 45000, { entrypoint: 'cli' });
  pass(45000);
  assert.deepEqual(pass(7000), [{ silent: true, seconds: 46, editor: false }]);
  assert.deepEqual(pass(7000), []);

  // Too short to mean anything, a headless run, a broken file, another kind of file.
  write(3, 'mute', 'busy', now, { entrypoint: 'cli' });
  pass(500);
  write(3, 'mute', 'idle', now + 1500, { entrypoint: 'cli' });
  pass(2000);
  write(4, 'sdk', 'busy', now, { kind: 'sdk' });
  fs.writeFileSync(path.join(dir, '5.json'), '{broken');
  fs.writeFileSync(path.join(dir, '6.abc.key'), 'x');
  pass(1000);
  write(4, 'sdk', 'idle', now + 9000, { kind: 'sdk' });
  assert.deepEqual(pass(20000), []);
  assert.equal(tick.versions, '2.1.352');
  write(2, 'good', 'idle', now, { version: '2.1.360' });
  pass(1000);
  assert.equal(tick.versions, '2.1.352 2.1.360');
  // A folder that is not there is not an error.
  assert.deepEqual(claudeSessions({ dir: path.join(root, 'none'), contact: () => 0 })(), []);
});

test('the fallback tells the end of a turn once and respects the Code switch', async () => {
  const f = fixture();
  await f.broker.fallback('Claude Code');
  assert.deepEqual(f.calls.map(c => [c.app, c.event, c.channel, c.source, c.sensor]), [['Claude Code', 'done', 'code', 'registry', true]]);
  await f.broker.fallback('Not an app');
  f.set(1);
  await f.broker.fallback('Claude Code');
  assert.equal(f.calls.length, 1);
  assert.equal(f.broker.watching(['VS Code']), false);
  f.set(3);
  await f.see(0, 'ready');
  assert.equal(f.broker.watching(['VS Code', 'Cursor']), true);
  assert.equal(f.broker.idle(), true);
  await f.see(1000, 'running');
  assert.equal(f.broker.idle(), false);
});

test('the button names in the repository are the names of this release, and pass their own check', () => {
  const published = fs.readFileSync(path.join(__dirname, '..', 'labels', 'v1.json'), 'utf8');
  assert.equal(published.replace(/\r\n/g, '\n'), require('../installer/labels-build').build(), 'run "npm run labels"');
  const data = JSON.parse(published);
  assert.equal(data.revision, labels.BUILTIN);
  assert.deepEqual(labels.validate(data), data);
  assert.ok(data.desktop.Families.Stop.includes('stop') && data.agents.Agents['VS Code'].Stop.length > 3);
  assert.equal(data.agents.Agents['Other AI'], undefined);
  assert.match(labels.SOURCE, /^https:\/\/raw\.githubusercontent\.com\/akariavoulas\/alektor\/main\/labels\/v1\.json$/);
});

test('a names file can only rename buttons: everything else in it is dropped or refused', () => {
  const base = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'labels', 'v1.json'), 'utf8'));
  const extra = base();
  Object.assign(extra, { script: 'calc.exe', Processes: ['evil'] });
  Object.assign(extra.desktop, { Apps: [{ Id: 'Evil', Processes: ['evil'] }], Toasts: ['x'] });
  Object.assign(extra.agents, { Browsers: { evil: 'Evil' }, Packages: { x: 'y' }, Hooks: { a: 'b' } });
  extra.agents.Agents['Brand new agent'] = { Stop: ['Stop'], Sites: ['evil.example'], Processes: ['evil'] };
  extra.agents.Agents['VS Code'].Processes = ['evil'];
  extra.agents.Agents['Other AI'] = { Stop: ['Stop'] };
  extra.desktop.Send.Evil = ['Send'];
  const cleaned = labels.validate(extra);
  assert.deepEqual(cleaned, base());
  assert.doesNotMatch(JSON.stringify(cleaned), /evil|calc|Brand new/i);
  const broken = [
    d => { d.schema = 2; }, d => { delete d.revision; }, d => { d.revision = '2026121902'; }, d => { d.revision = 5; },
    d => { d.desktop.Stop = 'Stop'; }, d => { d.desktop.Stop = []; }, d => { d.desktop.Stop = [7]; }, d => { d.desktop.Stop = ['a\u0000b']; },
    d => { d.desktop.Stop = ['x'.repeat(97)]; }, d => { d.desktop.Stop = Array(65).fill('Stop'); }, d => { d.desktop.Stop = ['   ']; },
    d => { d.desktop.Send = ['Send']; }, d => { d.desktop.Send.Claude = {}; }, d => { d.desktop = []; }, d => { d.agents = 'x'; },
    d => { d.desktop.Families.Stop = ['STOP']; }, d => { d.desktop.Families.Allow = ['a b c']; }, d => { d.desktop.Families.Deny = ['*']; },
    d => { d.desktop.Families = ['stop']; }, d => { d.agents.Stop = Array(49).fill('Stop'); }, d => { d.agents.Agents = []; },
    d => { d.agents.Agents.Codex = ['Stop']; }, d => { d.agents.Agents.Codex.Send = [{}]; },
  ];
  for (const change of broken) {
    const data = base();
    change(data);
    assert.throws(() => labels.validate(data), change.toString());
  }
  for (const bad of [null, [], 'text', 7]) assert.throws(() => labels.validate(bad));
});

test('names are fetched once a day, kept only when newer and valid, and rolled back when the helper refuses them', async () => {
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'labels', 'v1.json'), 'utf8'));
  let now = 2e12, served, requests = 0;
  const log = [];
  const run = force => labels.update({ now: () => now, log: line => log.push(line), force,
    get: async url => { requests++; assert.equal(url, labels.SOURCE); if (served instanceof Error) throw served; return served; } });
  assert.equal(labels.current(), undefined);
  served = null; // nothing published yet
  assert.equal(await run(), 'none');
  assert.equal(await run(), 'fresh');
  assert.equal(requests, 1);
  now += 25 * 3600000;
  served = JSON.stringify(base); // the names of this very release
  assert.equal(await run(), 'same');
  assert.equal(labels.current(), undefined);
  now += 25 * 3600000;
  served = '{"schema":1,"revision":' + (labels.BUILTIN + 1) + ',"desktop":{"Stop":"oops"}}';
  assert.equal(await run(), 'invalid');
  assert.equal(labels.current(), undefined);
  now += 25 * 3600000;
  served = new Error('offline');
  assert.equal(await run(), 'offline');
  now += 5 * 3600000;
  assert.equal(await run(), 'fresh');
  now += 2 * 3600000; // six hours after a failure
  const next = { ...base, revision: labels.BUILTIN + 1, extra: 'dropped', desktop: { ...base.desktop, Stop: ['Stop', 'Halt reply'] } };
  served = JSON.stringify(next);
  assert.equal(await run(), 'updated');
  assert.equal(labels.current(), labels.file);
  const stored = JSON.parse(fs.readFileSync(labels.file, 'utf8'));
  assert.deepEqual(stored.desktop.Stop, ['Stop', 'Halt reply']);
  assert.equal(stored.extra, undefined);
  assert.equal(await run(true), 'same');
  // A second, newer file, which the helper then refuses: back to the one before it.
  served = JSON.stringify({ ...next, revision: labels.BUILTIN + 2 });
  assert.equal(await run(true), 'updated');
  labels.reject(line => log.push(line));
  assert.equal(JSON.parse(fs.readFileSync(labels.file, 'utf8')).revision, labels.BUILTIN + 1);
  assert.equal(labels.current(), labels.file);
  assert.equal(await run(true), 'same'); // never the refused revision again
  labels.reject();
  assert.equal(labels.current(), undefined);
  assert.equal(fs.existsSync(labels.file), false);
  assert.equal(await run(true), 'same');
  // A file that somebody edited by hand into nonsense is not handed to the helper.
  fs.writeFileSync(labels.file, '{"schema":1,"revision":2999999999,"desktop":{"Stop":[]}}');
  assert.equal(labels.current(), undefined);
  fs.rmSync(labels.file);
  assert.deepEqual(log.filter(l => !l.startsWith('labels updated')), ['labels download rejected', 'labels check failed', 'labels rolled back']);
});

function child() {
  const c = new EventEmitter();
  c.stdout = new PassThrough();
  c.stdin = new PassThrough();
  c.kill = () => { c.killed = true; setImmediate(() => c.emit('close', null)); };
  return c;
}

test('the supervisor reports which names the helper uses and can start it again', async () => {
  const traces = [], sources = [], states = [];
  let time = 0, launches = 0, current;
  const s = supervise({ launch: () => { launches++; return current = child(); }, switches: () => 3, reset() {}, observe() {},
    now: () => time, trace: line => traces.push(line), status: (value, reason) => states.push(reason || value), labels: source => sources.push(source) });
  s.tick();
  current.stdout.write('{"Status":"labels","Code":"file"}\n{"Status":"labels","Code":"C:\\\\Users"}\n{"Status":"identity","Permission":"identity"}\n');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(sources, ['file']);
  assert.ok(traces.includes('labels file') && !traces.join().includes('Users'));
  s.restart();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(states.at(-1), 'helper-exit terminated');
  time += 2000;
  s.tick();
  assert.equal(launches, 2);
  current.stdout.write('{"Status":"labels","Code":"rejected"}\n');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(sources, ['file', 'rejected']);
  s.close();
});

test('the immediate self-repair starts one check, not a storm, and only on an installed desktop', () => {
  let now = 0, launches = 0, last;
  const traces = [];
  const repair = repairer(line => traces.push(line), () => { launches++; return last = new EventEmitter(); }, () => now);
  const marker = path.join(home, 'desktop-installed');
  fs.rmSync(marker, { force: true });
  assert.equal(repair('silent-turn'), false);
  fs.writeFileSync(marker, '');
  assert.equal(repair('silent-turn'), true);
  assert.equal(repair('settings-changed'), false); // still running
  last.emit('close');
  assert.equal(repair('settings-changed'), false); // too soon
  now += 31000;
  assert.equal(repair('settings-changed'), true);
  last.emit('error', new Error('x'));
  now += 31000;
  assert.equal(repair('app-restarted'), true);
  assert.equal(launches, 3);
  assert.deepEqual(traces, ['self-repair check silent-turn', 'self-repair check settings-changed', 'self-repair check app-restarted']);
  fs.rmSync(marker);
});

test('a settings file that changes or disappears changes the fingerprint', () => {
  const a = path.join(root, 'settings-a.json'), b = path.join(root, 'settings-b.json');
  fs.writeFileSync(a, '{}');
  fs.writeFileSync(b, '{"hooks":{}}');
  fs.writeFileSync(path.join(home, 'agents.json'), JSON.stringify([{ name: 'A', file: a }, { name: 'B', file: b }, { name: 'C' }]));
  const first = fingerprint();
  assert.equal(fingerprint(), first);
  fs.writeFileSync(b, '{"hooks":{"Stop":[]}}');
  const second = fingerprint();
  assert.notEqual(second, first);
  fs.rmSync(a);
  assert.notEqual(fingerprint(), second);
  fs.writeFileSync(path.join(home, 'agents.json'), 'not json');
  assert.equal(fingerprint(), '');
  fs.rmSync(path.join(home, 'agents.json'));
});

test('the scheduled check writes down which connection it had to put back', { skip: process.platform !== 'win32' }, async () => {
  const { setup } = require('../bin/integrations');
  const settings = require('../bin/settings');
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"model":"x"}');
  fs.writeFileSync(path.join(home, 'desktop-installed'), '');
  const cli = path.join(__dirname, '..', 'bin', 'alektor.js');
  // The preload keeps an installed Claude app out of it: no dialog, no restart.
  const env = { ...process.env, ...workerEnv(root), PATH: root };
  const recheck = async () => {
    const c = spawn(process.execPath, [cli, '_recheck'], { stdio: 'ignore', env });
    await once(c, 'close');
  };
  const log = () => fs.existsSync(path.join(home, 'alektor.log')) ? fs.readFileSync(path.join(home, 'alektor.log'), 'utf8') : '';
  await recheck();
  const hooks = JSON.parse(fs.readFileSync(file, 'utf8')).hooks;
  assert.ok(hooks?.Stop && hooks.UserPromptSubmit, 'hooks installed');
  assert.match(log(), /self-repair restored .*Claude_Code/);
  const lines = log().split('\n').filter(l => l.includes('self-repair restored')).length;
  await recheck(); // nothing to do: no new line
  assert.equal(log().split('\n').filter(l => l.includes('self-repair restored')).length, lines);
  // Another program rewrites the settings file and the hooks are gone.
  fs.writeFileSync(file, '{"model":"y"}');
  await recheck();
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).hooks?.Stop, 'hooks put back');
  assert.equal(log().split('\n').filter(l => l.includes('self-repair restored')).length, lines + 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).model, 'y');
  assert.deepEqual(settings.changed, []); // this process wrote nothing itself
  assert.equal(typeof setup, 'function');
  fs.rmSync(path.join(home, 'desktop-installed'));
});

test('a notify that the Codex app passes on to Alektor is a working connection, any other one stays foreign', () => {
  const { codexNotify, setup } = require('../bin/integrations');
  const { summarize } = require('../bin/connections');
  const fwd = file => file.replace(/\\/g, '/');
  const script = path.join(home, 'alektor.js');
  const command = (node = process.execPath, file = script, ...more) => JSON.stringify([fwd(node), fwd(file), 'hook', 'codex', ...more]);
  const wrapper = inRoot('codex-computer-use.exe');
  fs.writeFileSync(wrapper, '');
  // A table further down may hold a key of the same name. Only the top of the file counts.
  const config = (...list) => 'notify = ' + JSON.stringify(list) + '\nmodel = "x"\n\n[tui]\nnotify = ["inside a table"]\n';

  assert.equal(codexNotify(config(wrapper, 'turn-ended', '--previous-notify', command())), 'passed');
  assert.equal(codexNotify(config(wrapper, '--some-new-name', command())), 'passed'); // the name of the switch may change
  assert.equal(codexNotify(config(wrapper, 'turn-ended')), 'foreign'); // nothing is passed on
  assert.equal(codexNotify(config(inRoot('removed.exe'), 'turn-ended', '--previous-notify', command())), 'foreign'); // the program is gone
  assert.equal(codexNotify(config(wrapper, '--previous-notify', command(inRoot('no-node.exe')))), 'foreign'); // our Node is gone
  assert.equal(codexNotify(config(wrapper, '--previous-notify', command(process.execPath, inRoot('other/alektor.js')))), 'foreign');
  assert.equal(codexNotify(config(wrapper, '--previous-notify', command(process.execPath, script, 'more'))), 'foreign');
  assert.equal(codexNotify(config(wrapper, '--previous-notify', '["custom"]')), 'foreign');
  assert.equal(codexNotify(config('custom')), 'foreign');
  assert.equal(codexNotify("notify = ['" + fwd(wrapper) + "', '--previous-notify']\n"), 'foreign'); // not read with certainty
  assert.equal(codexNotify('notify = [\n  "custom",\n]\n'), 'foreign');
  assert.equal(codexNotify('notify = ["anything"] # alektor\n'), 'own');
  assert.equal(codexNotify('model = "x"\n\n[tui]\nnotify = ["inside a table"]\n'), 'none');
  assert.equal(codexNotify(''), 'none');

  // The whole way: setup keeps the file as it is and reports the connection as ready, under its own id.
  const toml = path.join(process.env.CODEX_HOME, 'config.toml');
  fs.mkdirSync(path.dirname(toml), { recursive: true });
  const check = () => {
    const rows = setup('codex', process.platform, { silent: true });
    return { rows, row: rows.find(r => r.file === toml) };
  };
  const passed = config(wrapper, 'turn-ended', '--previous-notify', command());
  fs.writeFileSync(toml, passed);
  let result = check();
  assert.equal(fs.readFileSync(toml, 'utf8'), passed);
  assert.deepEqual([result.row.id, result.row.state], ['codex', 'ready']);
  assert.doesNotMatch(summarize(result.rows), /Δεν ολοκληρώθηκε/);
  // The program that passed it on is removed: the line is foreign again, untouched, and reported as not working.
  fs.rmSync(wrapper);
  result = check();
  assert.equal(fs.readFileSync(toml, 'utf8'), passed);
  assert.deepEqual([result.row.id, result.row.state], [undefined, 'failed']);
  assert.match(summarize(result.rows), /Δεν ολοκληρώθηκε η ρύθμιση · OpenAI Codex/);
  assert.equal(process.exitCode ?? 0, 0);
});
