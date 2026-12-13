'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { home, disabled } = require('./alerts.cjs');
const executable = path.join(process.env.LOCALAPPDATA || home, 'Programs', 'Alektor', 'Alektor.Sensor.exe');
const applications = new Map([
  ['Claude', 1], ['Cowork', 1], ['ChatGPT', 1], ['Codex', 2], ['Cursor', 2], ['VS Code', 2],
]);
const statuses = new Set(['identity', 'error', 'Allowed', 'Denied', 'Unspecified', 'listening']);
function mask() {
  try {
    if (JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).mode === 'off') return 0;
  } catch { /* use normal switch defaults */ }
  return (disabled('chat') ? 0 : 1) | (disabled('code') ? 0 : 2);
}

// The tray owns stdin. Losing either parent closes the downstream pipe.
// A hung UIA provider cannot block hooks, the tray, or the notifications worker.
function supervise({ launch, status, observe, reset, switches = mask, now = Date.now }) {
  let worker, last, started, retry = 0, failures = 0, previous = -1, closed = false;
  const send = line => { if (worker?.stdin.writable) worker.stdin.write(line + '\n'); };
  function tick() {
    if (closed) return;
    if (!worker && now() >= retry) {
      started = last = now();
      const child = worker = launch();
      previous = -1;
      const lines = readline.createInterface({ input: child.stdout });
      child.stdin.on('error', () => {});
      function failed() {
        if (worker !== child) return;
        worker = undefined;
        lines.close();
        reset(0);
        if (closed) return;
        status('offline');
        retry = now() + Math.min(30000, 1000 * 2 ** Math.min(failures++, 5));
      }
      child.once('error', failed);
      child.once('close', failed);
      lines.on('line', line => {
        if (closed || child !== worker || line.length > 2048) return;
        let item;
        try { item = JSON.parse(line); } catch { return; }
        if (statuses.has(item?.Status)) {
          last = now();
          if (last - started > 60000) failures = 0;
          status(item.Status);
        } else if (applications.get(item?.App) & previous) observe(item, send);
      });
    }
    if (!worker) return;
    if (now() - last > 35000) { worker.kill(); return; }
    const enabled = switches();
    if (previous !== enabled) {
      previous = enabled;
      reset(enabled);
      send(String(enabled));
    }
  }
  return { tick, send, close() { closed = true; worker?.stdin.end(); reset(0); } };
}

function main() {
  const supervisor = supervise({
    launch: () => spawn(executable, ['--watch'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }),
    status: value => process.stdout.write(value + '\n'),
    observe() {}, reset() {},
  });
  const commands = readline.createInterface({ input: process.stdin });
  commands.on('line', line => { if (line === 'show') supervisor.send('show'); });
  const timer = setInterval(supervisor.tick, 500);
  commands.on('close', () => { clearInterval(timer); supervisor.close(); });
  supervisor.tick();
}
if (require.main === module) main();
module.exports = { supervise, mask, applications, executable };
