'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { closeServer } = require('./workers.cjs');
const bin = path.resolve(__dirname, '../bin');
const cli = path.join(bin, 'alektor.js');
const guard = path.join(__dirname, 'vigla-guard.cjs');
const probe = path.join(__dirname, 'vigla-probe.cjs');
const read = file => fs.readFileSync(file, 'utf8');
const token = () => randomBytes(32).toString('base64url');
const failed = ['notify', 'test', '--mode', 'push'];

async function until(check) {
  const end = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + check);
    await delay(20);
  }
}

// The detached sender outlives the CLI by up to a second, with the profile as
// its working directory. Windows refuses to delete a folder that a live process
// still uses, and the retries of fs.rmSync don't wait on every Node version.
async function remove(dir) {
  const end = Date.now() + 10000;
  for (;;) {
    try { return fs.rmSync(dir, { recursive: true, force: true }); } catch (error) {
      if (Date.now() > end) throw error;
    }
    await delay(50);
  }
}

// One hook runs every cleanup step of a test, newest first, even after one
// fails. Separate t.after() hooks stop at the first that throws, and a
// collector left listening would keep this file from ever exiting.
const cleanups = new WeakMap();
function defer(t, step) {
  if (!cleanups.has(t)) {
    const steps = [];
    cleanups.set(t, steps);
    t.after(async () => {
      let failure;
      while (steps.length) {
        try { await steps.pop()(); } catch (error) { failure ??= error; }
      }
      if (failure) throw failure;
    });
  }
  cleanups.get(t).push(step);
}

function profile(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'PlantedUser-'));
  defer(t, () => remove(home));
  const root = path.join(home, '.alektor');
  fs.mkdirSync(root);
  const file = path.join(root, 'config.json');
  const log = path.join(home, 'probe');
  const key = token();
  const env = { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
    PROBE_LOG: log, GUARD_LOG: log, ALEKTOR_SERVER: 'invalid' };
  const run = (args, { node = [], extra = {}, script = cli, input = '', cwd = home } = {}) => new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(process.execPath, [...node, script, ...args], { cwd,
      env: { ...env, ...extra }, timeout: 10000, windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => stdout += chunk);
    child.stderr.on('data', chunk => stderr += chunk);
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ ms: performance.now() - start, output: { code, signal, stdout, stderr } }));
    child.stdin.end(input);
  });
  async function ok(args, opts) {
    const { output } = await run(args, opts);
    assert.equal(output.code, 0, output.stderr);
    return output.stdout;
  }
  const enable = endpoint => ok(['vigla', 'on', '--endpoint', endpoint, '--key', key]);
  const settings = () => JSON.parse(read(file));
  const trace = () => fs.existsSync(log) ? read(log) : '';
  return { home, root, file, env, key, run, ok, enable, settings, trace };
}

async function collector(t, mode) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.rawHeaders, trailers: req.rawTrailers, body });
      if (mode === 'slow') {
        const timer = setTimeout(() => res.end('{}'), 30000);
        res.on('close', () => clearTimeout(timer));
      } else if (mode === 'invalid') res.end('not JSON');
      else if (mode === '500' || mode === 'phone') res.writeHead(mode === '500' ? 500 : 403).end();
      else res.end(JSON.stringify({ enabled: true, sample_rate: 1, max_per_minute: 30 }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + server.address().port;
  if (mode === 'down') await closeServer(server);
  else defer(t, () => closeServer(server));
  return { requests, endpoint };
}

test('off never loads the recorder (require or import), resolves DNS, opens sockets or delegates a send', async t => {
  const p = profile(t);
  const opts = { node: ['--require', guard], extra: {
    VIGLA_KEY: p.key, VIGLA_ENDPOINT: 'https://ignored.invalid', ALEKTOR_VIGLA: 'on', ALEKTOR_VIGLA_KEY: p.key,
  } };
  assert.match(await p.ok(['vigla', 'status'], opts), /is off/);
  assert.match(await p.ok(['status'], opts), /is off/);
  assert.equal(fs.existsSync(p.file), false);
  assert.equal((await p.run(failed, opts)).output.code, 1);
  assert.match(await p.ok(['mcp'], { ...opts, input: '{"id":1,"method":"ping"}\n' }), /"result"/);
  for (const vigla of [{ endpoint: 'https://ignored.invalid', key: p.key },
    { enabled: true, endpoint: 'http://ignored.invalid', key: p.key },
    { enabled: false, endpoint: 'https://ignored.invalid', key: p.key }]) {
    fs.writeFileSync(p.file, JSON.stringify({ vigla }));
    assert.match((await p.run(failed, opts)).output.stderr, /Invalid ntfy server/);
  }
  const crash = path.join(p.home, 'crash.cjs');
  fs.writeFileSync(crash, 'if (require("node:worker_threads").isMainThread) setImmediate(() => { throw Error("expected crash") });');
  assert.match((await p.run(['version'], { ...opts, node: [...opts.node, '-r', crash] })).output.stderr, /expected crash/);
  await p.enable('https://unused.invalid');
  await p.ok(['vigla', 'off']);
  assert.match((await p.run(failed, opts)).output.stderr, /Invalid ntfy server/);
  assert.equal(p.trace(), '');

  // Prove the guard catches both module systems and network access even
  // if the program catches every exception.
  fs.writeFileSync(crash, `
    try { require('./vigla-node.mjs'); } catch {}
    import('./vigla-node.mjs').catch(() => {});
    try { require('node:dns').lookup('invalid'); } catch {}
    try { require('node:net').connect(1); } catch {}
  `);
  await p.ok([], { ...opts, script: crash });
  assert.deepEqual(p.trace().trim().split('\n').sort(), ['connect', 'import recorder', 'lookup', 'require recorder']);
});

test('local consent, strict origins, private settings and the per-user copy', async t => {
  const p = profile(t);
  fs.writeFileSync(p.file, JSON.stringify({ topic: token(), mode: 'push' }));
  if (process.platform !== 'win32') fs.chmodSync(p.file, 0o644);
  const before = read(p.file);
  for (const endpoint of ['http://example.org', 'http://127.1', 'http://[::1]', 'http://localhost.example',
    'http://localhost@elsewhere', 'ftp://localhost', 'https://name:password@elsewhere', 'https://collector.invalid/?token=x']) {
    const { output } = await p.run(['vigla', 'on', '--endpoint', endpoint, '--key', p.key]);
    assert.equal(output.code, 1, endpoint);
    assert.ok(!output.stderr.includes(p.key));
  }
  for (const args of [[], ['--key', p.key], ['--endpoint', 'https://collector.invalid', '--key', 'bad']])
    assert.equal((await p.run(['vigla', 'on', ...args])).output.code, 1);
  assert.equal(read(p.file), before);
  await p.ok(['vigla', 'on', '--endpoint', 'http://localhost:1234', '--key', '--' + p.key.slice(2)]);
  assert.match(await p.enable('https://collector.invalid/'), /is on/);
  assert.deepEqual(p.settings().vigla, { enabled: true, endpoint: 'https://collector.invalid', key: p.key });
  assert.equal(p.settings().topic, JSON.parse(before).topic);
  const privateFile = () => {
    if (process.platform !== 'win32') return assert.equal(fs.statSync(p.file).mode & 0o777, 0o600);
    const acl = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$acl = Get-Acl -LiteralPath $env:TEST_FILE; $u = [Security.Principal.WindowsIdentity]::GetCurrent().User;' +
      ' $acl.AreAccessRulesProtected -and $acl.Access.Count -eq 1 -and $acl.Access[0].IdentityReference.Translate([Security.Principal.SecurityIdentifier]) -eq $u'],
    { env: { ...process.env, TEST_FILE: p.file }, encoding: 'utf8' });
    assert.equal(acl.trim(), 'True');
  };
  privateFile();
  for (const args of [['status'], ['vigla', 'status'], ['doctor', '--no-test']]) {
    const result = await p.ok(args);
    assert.match(result, /Vigla crash reporting is on/);
    assert.ok(!result.includes(p.key) && !result.includes('collector.invalid'));
  }
  assert.ok(!(await p.ok(['config', 'beeps', '4'])).includes(p.key));
  await p.ok(['init']);
  privateFile();
  const script = path.join(p.root, 'alektor.js');
  assert.equal(read(path.join(p.root, 'vigla-node.mjs')), read(path.join(bin, 'vigla-node.mjs')));
  assert.match(await p.ok(['vigla', 'status'], { script }), /is on/);
  assert.match(await p.ok(['vigla', 'off'], { script }), /is off/);
  assert.ok(!Object.hasOwn(p.settings(), 'vigla') && !read(p.file).includes(p.key));
  assert.equal(p.settings().beeps, 4);
  assert.match(await p.ok(['status']), /is off/);
});

test('only fixed error categories and Vigla metadata leave the device, including on fatal exits', async t => {
  const p = profile(t);
  const c = await collector(t);
  const phone = await collector(t, 'phone');
  const topic = token(), barkKey = token(), chat = token(), title = token(), agent = 'PrivateAgent', secret = token();
  const planted = [topic, barkKey, path.basename(p.home), chat, title, agent, secret];
  fs.writeFileSync(p.file, JSON.stringify({ mode: 'push', topic, barkKey, phonePlatform: 'both',
    ntfyServer: phone.endpoint, barkServer: phone.endpoint }));
  await p.ok(['init'], { extra: { ALEKTOR_SERVER: '' } });
  await p.enable(c.endpoint);
  const script = path.join(p.root, 'alektor.js');
  const sent = await p.run(['notify', chat, '--title', title, '--agent', agent, '--url', 'https://example.invalid/' + secret],
    { script, extra: { ALEKTOR_SERVER: '' } });
  assert.equal(sent.output.code, 1);
  assert.match(sent.output.stderr, /HTTP 403/);
  assert.equal(phone.requests.length, 2);
  for (const word of [topic, barkKey]) assert.ok(JSON.stringify(phone.requests).includes(word));
  await until(() => c.requests.length >= 1);

  const injected = path.join(p.home, 'inject.cjs');
  fs.writeFileSync(injected, `
    const err = Object.assign(new Error(process.env.PRIVATE), { name: 'PrivateAgent', code: 'SECRET' });
    setImmediate(() => {
      if (process.env.THROW) throw err;
      if (process.env.LISTEN) process.once('unhandledRejection', () => console.log('handled'));
      Promise.reject(err);
    });
  `);
  const extra = { PRIVATE: planted.join(' ') };
  for (const flags of [{ THROW: '1' }, {}, { LISTEN: '1' }]) {
    const n = c.requests.length;
    const { output } = await p.run(['version'], { script, node: ['-r', injected], extra: { ...extra, ...flags } });
    assert.equal(output.code, flags.LISTEN ? 0 : 1);
    if (flags.LISTEN) assert.match(output.stdout, /handled/);
    else assert.ok(output.stderr.includes(secret), 'host still prints the real error');
    await until(() => c.requests.length > n);
  }

  // The actual Node supervisor, with both a thrown launch error and a
  // missing executable emitting an asynchronous spawn error. No native sensor.
  const sensor = path.join(p.home, 'sensor-test.cjs');
  fs.writeFileSync(sensor, `
    const { supervise } = require('./.alektor/sensor');
    const launch = () => {
      if (process.env.THROW) throw new Error(process.env.PRIVATE);
      return require('node:child_process').spawn(require('node:path').join(__dirname, 'missing-helper'));
    };
    supervise({ launch, reset() {}, switches: () => 0, status: console.log }).tick();
  `);
  for (const THROW of ['1', '']) {
    assert.match(await p.ok([], { script: sensor, extra: { ...extra, THROW } }), /offline helper-start/);
  }
  await until(() => c.requests.length >= 6);
  const wire = JSON.stringify(c.requests);
  for (const word of planted) assert.ok(!wire.includes(word), 'private data in collector traffic');
  const names = c.requests.map(request => {
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/api/v1/ingest');
    const data = JSON.parse(request.body);
    assert.equal(data.key, p.key);
    assert.equal(data.events.length, 1);
    const [event] = data.events;
    assert.equal(event.type, 'error');
    assert.equal(event.release, require('../package.json').version);
    assert.equal(event.env, 'production');
    assert.equal(event.platform, 'node');
    assert.equal(event.sdk.name, 'node');
    assert.deepEqual(event.error, { name: event.error.name, message: '', frames: [] });
    assert.deepEqual(event.breadcrumbs, []);
    assert.equal(event.context.path, '');
    return event.error.name;
  });
  assert.deepEqual(names, ['AlertDeliveryError', 'UncaughtException', 'UnhandledRejection',
    'UnhandledRejection', 'SensorStartError', 'SensorStartError']);
});

test('a running MCP server respects revocation without a restart', async t => {
  const p = profile(t);
  const c = await collector(t);
  await p.enable(c.endpoint);
  const child = spawn(process.execPath, ['-r', probe, cli, 'mcp'], {
    env: { ...p.env, ALEKTOR_MODE: 'push', ALEKTOR_TOPIC: token() }, timeout: 15000,
  });
  defer(t, () => child.kill());
  let replies = '';
  child.stdout.on('data', data => replies += data);
  const closed = new Promise(resolve => child.once('close', resolve));
  const notify = id => child.stdin.write(JSON.stringify({
    id, method: 'tools/call', params: { name: 'notify_user', arguments: { event: 'done' } },
  }) + '\n');
  notify(1);
  await until(() => p.trace().includes('exit 0'));
  assert.equal(c.requests.length, 1);
  await p.ok(['vigla', 'off']);
  notify(2);
  child.stdin.end();
  assert.equal(await closed, 0);
  assert.equal(replies.match(/Invalid ntfy server/g)?.length, 2);
  assert.equal(p.trace().match(/spawn/g)?.length, 1);
});

for (const mode of ['down', 'slow', '500', 'invalid', 'dns']) {
  test('collector ' + mode + ' preserves CLI output and exit with under 200 ms added', async t => {
    const p = profile(t);
    const c = await collector(t, mode);
    const opts = { node: ['--unhandled-rejections=strict', '--require', probe] };
    const baseline = await p.run(failed, opts);
    assert.equal(baseline.output.code, 1);
    assert.match(baseline.output.stderr, /Invalid ntfy server/);
    assert.equal(p.trace(), '');
    await p.enable(mode === 'dns' ? 'https://no-such-collector.invalid' : c.endpoint);
    const measured = await p.run(failed, opts);
    assert.deepEqual(measured.output, baseline.output);
    const delta = measured.ms - baseline.ms;
    t.diagnostic('off ' + Math.round(baseline.ms) + ' ms, on ' + Math.round(measured.ms) + ' ms');
    assert.ok(delta < 200, 'added ' + delta + ' ms');
    await until(() => p.trace().includes('exit '));
    assert.match(p.trace(), /^spawn AlertDeliveryError\n/);
    assert.doesNotMatch(p.trace(), /unexpected/);
    assert.match(p.trace(), /exit 0/);
    if (mode === 'dns') {
      assert.match(p.trace(), /lookup no-such-collector\.invalid\nENOTFOUND/);
    } else if (mode === 'down') {
      assert.match(p.trace(), /ECONNREFUSED/);
    } else {
      assert.equal(c.requests.length, 1);
      if (mode !== 'slow') assert.match(p.trace(), mode === '500' ? /response 500/ : /response 200/);
    }
  });
}

test('failed reporter launch and broken recorder import stay silent', async t => {
  const p = profile(t);
  const c = await collector(t);
  await p.ok(['init']);
  const script = path.join(p.root, 'alektor.js');
  const opts = { node: ['-r', probe], script };
  const expected = (await p.run(failed, opts)).output;
  await p.enable(c.endpoint);
  assert.deepEqual((await p.run(failed, { ...opts, extra: { BLOCK_SPAWN: '1' } })).output, expected);
  fs.writeFileSync(path.join(p.root, 'vigla-node.mjs'), 'throw Error("broken recorder");');
  assert.deepEqual((await p.run(failed, opts)).output, expected);
  await until(() => p.trace().includes('exit '));
  assert.equal(p.trace(), 'spawn AlertDeliveryError\nspawn AlertDeliveryError\nexit 0\n');
  assert.deepEqual(c.requests, []);
});

test('the detached sender starts in the user\'s folder, never in the caller\'s', async t => {
  const p = profile(t);
  const { endpoint } = await collector(t);
  await p.enable(endpoint);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'CallerFolder-'));
  defer(t, () => remove(work));
  const seen = path.join(p.home, 'sender-cwd');
  const { output } = await p.run(failed, { node: ['--require', probe], cwd: work, extra: { PROBE_CWD: seen } });
  assert.equal(output.code, 1);
  await until(() => p.trace().includes('exit '));
  // Compare resolved paths: the temporary folder can have a short Windows name.
  const real = fs.realpathSync.native;
  assert.equal(real(read(seen)), real(p.home));
});
