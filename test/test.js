'use strict';
const { workerEnv, removeHome, closeServer } = require('./workers.cjs');
// Self-contained tests: run with a fake HOME so nothing real is touched.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const BIN = path.join(__dirname, '..', 'bin', 'alektor.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alektor-test-'));

let received = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    received.push(JSON.parse(body));
    res.end('{}');
  });
});

function env(extra = {}) {
  return Object.assign({}, process.env, {
    ...workerEnv(home), HOME: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    USERPROFILE: home,
    ALEKTOR_SERVER: `http://127.0.0.1:${server.address().port}`,
    ALEKTOR_MODE: 'push',
    ALEKTOR_TOPIC: '',
    ALEKTOR_MIN_SECONDS: '0',
    ALEKTOR_REPEAT: '1',
  }, extra);
}

// async: the fake ntfy server lives in this process, so we must not block the event loop
async function run(args, input, extra) {
  const count = received.length;
  const result = await runProcess(args, input, extra);
  // Hook invocations return before their worker completes delivery.
  if (args[0] === 'hook' && !input?.includes('UserPromptSubmit') && !extra?.ALEKTOR_MIN_SECONDS) {
    const until = Date.now() + 4000;
    while (received.length === count && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 15));
    assert.ok(received.length > count, 'missing hook delivery: ' + result.stderr);
  }
  return result;
}

function runProcess(args, input, extra) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [BIN, ...args], { env: env(extra), timeout: 20000 });
    p.once('error', reject);
    let stdout = '', stderr = '';
    p.stdout.on('data', (c) => (stdout += c));
    p.stderr.on('data', (c) => (stderr += c));
    p.on('close', (status) => resolve({ status, stdout, stderr }));
    p.stdin.end(input || '');
  });
}

async function mcpSession(messages) {
  const input = messages.map(m => JSON.stringify(m) + '\n').join('');
  const { status, stdout, stderr } = await runProcess(['mcp'], input);
  assert.strictEqual(status, 0, stderr);
  const replies = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.strictEqual(replies.length, messages.filter(m => m.id !== undefined).length);
  return replies;
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));

  // 1. WAV builder
  const { buildBeepWav } = require(BIN);
  const wav = buildBeepWav(5, 1400, 0.6);
  assert.strictEqual(wav.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(wav.toString('ascii', 8, 12), 'WAVE');
  console.log('✔ beep WAV is valid');

  // 2. setup writes config + Claude + Codex hooks, keeping existing settings
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'x', hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.mkdirSync(path.join(home, '.gemini'), { recursive: true });
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), 'model = "gpt"\n\n[mcp_servers.x]\ncommand = "y"\n');
  let r = await run(['setup']);
  assert.strictEqual(r.status, 0, r.stderr);
  const s = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
  assert.strictEqual(s.model, 'x');
  assert.strictEqual(s.hooks.Stop.length, 2, 'user hook kept + ours added');
  assert.ok(s.hooks.Notification[0].hooks[0].command.includes('hook claude'));
  // run twice: no duplicates
  await run(['setup']);
  const s2 = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
  assert.strictEqual(s2.hooks.Stop.length, 2, 'no duplicate on re-run');
  const toml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
  assert.ok(/^notify = \[.*"hook", "codex"\] # alektor/m.test(toml));
  assert.ok(toml.indexOf('notify') < toml.indexOf('[mcp_servers.x]'), 'notify is a top-level key');
  assert.strictEqual((toml.match(/^notify/gm) || []).length, 1);
  const ch = JSON.parse(fs.readFileSync(path.join(home, '.codex', 'hooks.json'), 'utf8'));
  assert.strictEqual(ch.hooks.PermissionRequest.length, 1);
  assert.ok(ch.hooks.PermissionRequest[0].hooks[0].command.includes('hook codex-hook'));
  const gs = JSON.parse(fs.readFileSync(path.join(home, '.gemini', 'settings.json'), 'utf8'));
  assert.ok(gs.hooks.Notification[0].hooks[0].command.includes('hook gemini'));
  assert.strictEqual(gs.hooks.Notification[0].hooks[0].name, 'alektor');
  assert.ok(gs.mcpServers.alektor, 'Gemini MCP added');
  const cur = JSON.parse(fs.readFileSync(path.join(home, '.cursor', 'mcp.json'), 'utf8'));
  assert.ok(cur.mcpServers.alektor && cur.mcpServers.other, 'Cursor MCP added, others kept');
  const cfg = JSON.parse(fs.readFileSync(path.join(home, '.alektor', 'config.json'), 'utf8'));
  assert.ok(/^alektor-[0-9a-f]{18}$/.test(cfg.topic));
  console.log('✔ setup: Claude Code, Codex (hooks + notify), Gemini CLI, Cursor MCP (idempotent, keeps user settings)');

  // 3. test command sends a push
  received = [];
  r = await run(['test']);
  assert.ok(r.stdout.includes('phone: sent'), r.stdout + r.stderr);
  assert.strictEqual(received[0].topic, cfg.topic);
  console.log('✔ test → phone push sent');

  // 4. Claude hooks: approval → urgent push
  received = [];
  await run(['hook', 'claude'], JSON.stringify({ hook_event_name: 'Notification', session_id: 's1', message: 'Claude needs your permission to use Bash' }));
  assert.strictEqual(received[0].priority, 5);
  assert.ok(received[0].message.includes('permission'));
  console.log('✔ Claude permission request → urgent alert');

  // 5. Claude Stop: by default EVERY finished task alerts (no time limit), with duration
  received = [];
  await run(['hook', 'claude'], JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1' }));
  await run(['hook', 'claude'], JSON.stringify({ hook_event_name: 'Stop', session_id: 's1' }));
  assert.strictEqual(received.length, 1, 'quick task alerts too');
  const sf = path.join(home, '.alektor', 'sessions', 's1.json');
  // Exercise both translations regardless of the default chosen by setup.
  for (const [language, pattern] of [['en', /took 2m (\d+)s/], ['el', /διάρκεια 2m (\d+)s/]]) {
    const start = Date.now() - 125000;
    fs.writeFileSync(sf, JSON.stringify({ start }));
    await run(['hook', 'claude'], JSON.stringify({ hook_event_name: 'Stop', session_id: 's1' }), { ALEKTOR_LANG: language });
    // The CLI can take over 500 ms to start on a loaded machine.
    const { message } = received.at(-1);
    const elapsed = pattern.exec(message);
    assert.ok(elapsed && Number(elapsed[1]) >= 5 && 120 + Number(elapsed[1]) <= Math.round((Date.now() - start) / 1000), message);
  }
  // optional quiet threshold still works
  await run(['hook', 'claude'], JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's2' }));
  await run(['hook', 'claude'], JSON.stringify({ hook_event_name: 'Stop', session_id: 's2' }), { ALEKTOR_MIN_SECONDS: '60' });
  assert.strictEqual(received.length, 3);
  console.log('✔ Claude task end → alert every time (with duration); optional minSeconds works');

  // 5b. Codex PermissionRequest hook → urgent alert with the command
  received = [];
  const r5 = await run(['hook', 'codex-hook'], JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm publish' } }));
  assert.strictEqual(r5.stdout, '', 'must print nothing so Codex shows its normal prompt');
  assert.strictEqual(received[0].priority, 5);
  assert.strictEqual(received[0].message, 'npm publish');
  console.log('✔ Codex approval request → urgent alert');

  // 5c. Gemini CLI
  received = [];
  await run(['hook', 'gemini'], JSON.stringify({ hook_event_name: 'Notification', notification_type: 'ToolPermission', message: 'Allow shell?' }));
  await run(['hook', 'gemini'], JSON.stringify({ hook_event_name: 'AfterAgent' }));
  assert.strictEqual(received[0].priority, 5);
  assert.strictEqual(received[1].priority, 4);
  console.log('✔ Gemini CLI approval + finish');

  // 6. Codex notify payload
  received = [];
  await run(['hook', 'codex', JSON.stringify({ type: 'agent-turn-complete', 'last-assistant-message': 'All tests pass.' })]);
  assert.strictEqual(received[0].message, 'All tests pass.');
  console.log('✔ Codex turn complete → alert with last message');

  // 6b. The Codex desktop app names a new conversation with a hidden turn. No alert for that one.
  {
    const two = value => String(value).padStart(2, '0'), today = new Date();
    const day = path.join(home, '.codex', 'sessions', String(today.getFullYear()), two(today.getMonth() + 1), two(today.getDate()));
    const saved = '01a28d41-75b7-7863-89ff-11a367d73792', hidden = '01a28d41-8368-7920-8f0f-21c59ad1e737';
    fs.mkdirSync(day, { recursive: true });
    fs.writeFileSync(path.join(day, 'rollout-2026-12-19T09-43-27-' + saved + '.jsonl'), '');
    const turn = (id, answer) => JSON.stringify({ type: 'agent-turn-complete', 'thread-id': id, client: 'Codex Desktop',
      'input-messages': ['x'], 'last-assistant-message': answer });
    received = [];
    await runProcess(['hook', 'codex', turn(hidden, JSON.stringify({ title: 'Fix the tests', description: 'tests' }))]);
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.strictEqual(received.length, 0, 'the title turn must stay silent');
    assert.match(fs.readFileSync(path.join(home, '.alektor', 'alektor.log'), 'utf8'), /\] hook Codex title turn\n/);
    await run(['hook', 'codex', turn(saved, 'The file is there.')]);
    assert.strictEqual(received[0].message, 'The file is there.');
    console.log('✔ Codex desktop title turn → no alert, the real turn → alert');
  }

  // 7. Greek language
  received = [];
  await run(['notify', '--event', 'approval'], '', { ALEKTOR_LANG: 'el' });
  assert.strictEqual(received[0].title, 'Ο agent σε χρειάζεται');
  console.log('✔ Greek texts');

  // 8. MCP server
  received = [];
  const replies = await mcpSession([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'notify_user', arguments: { event: 'done', message: 'Build finished' } } },
  ]);
  assert.strictEqual(replies[0].result.serverInfo.name, 'alektor');
  assert.strictEqual(replies[1].result.tools[0].name, 'notify_user');
  assert.ok(replies[2].result.content[0].text.includes('phone: sent'));
  assert.strictEqual(received[0].message, 'Build finished');
  console.log('✔ MCP server: initialize, tools/list, notify_user');

  // 8b. approvals send 3 phone alerts (repeats in the background)
  received = [];
  const t0 = Date.now();
  await run(['notify', '--event', 'approval', 'Need OK'], '', { ALEKTOR_REPEAT: '3', ALEKTOR_REPEAT_GAP: '1' });
  assert.ok(Date.now() - t0 < 1800, 'agent is not held up by the repeats');
  await new Promise((r) => setTimeout(r, 3500));
  assert.strictEqual(received.length, 3, `got ${received.length}`);
  assert.ok(received.every((m) => m.priority === 5 && m.message === 'Need OK'));
  received = [];
  await run(['notify', '--event', 'done'], '', { ALEKTOR_REPEAT: '3', ALEKTOR_REPEAT_GAP: '1' });
  await new Promise((r) => setTimeout(r, 1500));
  assert.strictEqual(received.length, 1, 'finished tasks: one alert');
  console.log('✔ approval → 3 phone alerts; finished → 1');

  // 9. uninstall removes only our entries
  await run(['uninstall']);
  const s3 = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
  assert.strictEqual(s3.hooks.Stop.length, 1);
  assert.strictEqual(s3.hooks.Stop[0].hooks[0].command, 'echo mine');
  assert.ok(!s3.hooks.Notification);
  const cur2 = JSON.parse(fs.readFileSync(path.join(home, '.cursor', 'mcp.json'), 'utf8'));
  assert.ok(!cur2.mcpServers.alektor && cur2.mcpServers.other);
  assert.ok(!/alektor/.test(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8')));
  console.log('✔ uninstall removes only alektor entries');

})().finally(async () => {
  try { await removeHome(home); }
  finally { await closeServer(server); }
}).then(() => console.log('\nAll tests passed.')).catch(e => {
  console.error('✘', e);
  process.exitCode = 1;
});
