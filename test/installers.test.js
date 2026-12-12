// Run on the Linux build host after npm run build.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const dist = path.resolve(__dirname, '../dist');
const read = file => fs.readFileSync(file, 'utf8');

test('outputs include an NSIS executable and self-contained Bash installers', () => {
  const exe = fs.readFileSync(path.join(dist, 'Alektor-Setup.exe'));
  assert.equal(exe.subarray(0, 2).toString(), 'MZ');
  assert.ok(exe.includes('NullsoftInst'));
  for (const [file, system] of [['Alektor.command', 'Darwin'], ['alektor-linux.sh', 'Linux']]) {
    const script = read(path.join(dist, file));
    assert.ok(script.includes(system));
    assert.doesNotMatch(script, /@PLATFORM@|@PAYLOAD@/);
    const archive = Buffer.from(script.split('tar xzf -\n')[1].split('\nPAYLOAD')[0], 'base64');
    const files = execFileSync('tar', ['tzf', '-'], { input: archive, encoding: 'utf8' });
    for (const f of [...require('../bin/integrations').assets, 'pair.js', 'qrcode.js']) assert.ok(files.includes(f));
  }
});

test('install on Linux in a temporary home, show local QR + link, deliver test, toggle, uninstall', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alektor install '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = path.join(home, '.local/bin/alektor');
  const claude = path.join(home, '.claude');
  const settings = path.join(claude, 'settings.json');
  fs.mkdirSync(claude);
  fs.writeFileSync(settings, '{ "user": 123 }');
  fs.writeFileSync(path.join(home, 'xdg-open'), '#!/bin/sh\ncp "$1" "$HOME/pair-copy.html"\n', { mode: 0o755 });
  const calls = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => body += chunk);
    request.on('end', () => { calls.push(JSON.parse(body)); response.end('{}'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = {
    HOME: home, USERPROFILE: home, TERM: 'xterm', PATH: home + ':' + process.env.PATH, DISPLAY: 'local',
    ALEKTOR_MODE: 'push', ALEKTOR_SERVER: 'http://127.0.0.1:' + server.address().port,
  };
  const child = spawn('script', ['-qec', 'bash ./alektor-linux.sh', '/dev/null'], { env, cwd: dist, timeout: 30000 });
  let log = '';
  child.stdout.on('data', c => log += c);
  child.stderr.on('data', c => log += c);
  child.stdin.end('\n\n');
  const status = await new Promise(resolve => child.on('close', resolve));
  assert.equal(status, 0, log);
  assert.match(log, /phone: sent/);
  assert.equal(calls.length, 1);
  const html = read(path.join(home, 'pair-copy.html'));
  assert.ok(html.includes('data:image/gif;base64,'));
  assert.ok(html.includes('ntfy://127.0.0.1:'));
  assert.ok(html.includes('href="' + env.ALEKTOR_SERVER + '/' + calls[0].topic + '"'));
  assert.ok(JSON.parse(read(settings)).hooks.Stop.length);
  assert.match(execFileSync(cli, ['off'], { env, encoding: 'utf8' }), /OFF/);
  execFileSync(path.join(home, '.alektor/uninstall.command'), [], { env });
  assert.equal(read(settings), '{ "user": 123 }');
  assert.ok(!fs.existsSync(cli));
  assert.ok(!fs.existsSync(path.join(home, 'Desktop/Alektor OFF.desktop')));
});
