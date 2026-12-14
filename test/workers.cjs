'use strict';
// Test-only preload. Keep production hooks detached and measure their real
// return time. Register each worker *before* spawn, including nested desktop
// helpers, so removing a temporary HOME cannot race the last log write.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

// Inside quotes NODE_OPTIONS treats backslashes as escape characters.
// JSON quoting preserves Windows separators, spaces and Unicode in one argument.
function preload(file) {
  return '--require=' + JSON.stringify(file);
}

function workerEnv(home) {
  return {
    ALEKTOR_FIXTURE: home,
    NODE_OPTIONS: preload(__filename),
  };
}

const fixture = process.env.ALEKTOR_FIXTURE;
if (fixture && process.env.HOME === fixture && process.env.USERPROFILE === fixture) {
  const marker = process.env.ALEKTOR_TEST_WORKER;
  delete process.env.ALEKTOR_TEST_WORKER;
  if (marker && /^\.worker-\d+-\d+$/.test(marker)) {
    process.on('exit', () => fs.rmSync(path.join(fixture, marker), { force: true }));
  }
  // An installed copy of Claude must never trigger a modal dialog or
  // a restart while tests operate on a fake Windows profile.
  if (process.platform === 'win32') {
    const dir = process.argv[1]?.endsWith('alektor.js') ? path.dirname(process.argv[1]) : path.resolve(__dirname, '../bin');
    const controller = path.join(dir, 'claude.js');
    if (fs.existsSync(controller)) require(controller).controller = null;
  }
  const spawn = cp.spawn;
  let sequence = 0;
  cp.spawn = (cmd, args, opts) => {
    if (cmd !== process.execPath || !opts?.detached) return spawn(cmd, args, opts);
    const name = '.worker-' + process.pid + '-' + ++sequence;
    const file = path.join(fixture, name);
    fs.writeFileSync(file, args[1] || path.basename(args[0]));
    try {
      const child = spawn(cmd, args, { ...opts,
        env: { ...(opts.env || process.env), ALEKTOR_TEST_WORKER: name } });
      child.once('error', () => fs.rmSync(file, { force: true }));
      return child;
    } catch (error) {
      fs.rmSync(file, { force: true });
      throw error;
    }
  };
}

async function drainWorkers(home) {
  const deadline = Date.now() + 12000;
  for (;;) {
    const running = fs.readdirSync(home).filter(name => name.startsWith('.worker-'));
    if (!running.length) return;
    if (Date.now() >= deadline) throw new Error('Unfinished Alektor workers: ' + running.join(', '));
    await delay(20);
  }
}

async function removeHome(home) {
  await drainWorkers(home);
  await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
}

function closeServer(server) {
  return new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

module.exports = { preload, workerEnv, drainWorkers, removeHome, closeServer };
