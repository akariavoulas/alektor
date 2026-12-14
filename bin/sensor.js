'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { home, disabled, logStep } = require('./alerts.cjs');
const executable = path.join(process.env.LOCALAPPDATA || home, 'Programs', 'Alektor', 'Alektor.Sensor.exe');
const { Hooks } = require('./agent-profiles.json');
const { observed } = require('./connections');
const { channelBit } = require('./task-state');
const { createBroker, listen } = require('./event-broker');
const statuses = new Set(['identity', 'error', 'Allowed', 'Denied', 'Unspecified', 'listening', 'receiving',
  'idle', 'fallback', 'paused', 'polling', 'polled']);
const listenerSteps = new Set(['current', 'access', 'subscribe', 'read', 'snapshot']);
const errorCodes = new Set(['ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'EINVAL', 'EADDRINUSE', 'ENOSPC', 'EPIPE', 'MODULE_NOT_FOUND']);
const safeCode = e => errorCodes.has(e?.code) ? e.code : 'unknown';
const log = step => logStep('sensor ' + step);
function mask() {
  try {
    if (JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).mode === 'off') return 0;
  } catch { /* use normal switch defaults */ }
  return (disabled('chat') ? 0 : 1) | (disabled('code') ? 0 : 2);
}

// The tray owns stdin. Losing either parent closes the downstream pipe.
// A hung UIA provider cannot block hooks, the tray, or the notifications worker.
function supervise({ launch, status, observe, reset, switches = mask, now = Date.now, trace = () => {}, shown = () => {} }) {
  let worker, last, started, retry = 0, failures = 0, previous = -1, closed = false;
  let pipeState, permission, listener, fault;
  const send = line => { if (worker?.stdin?.writable) worker.stdin.write(line + '\n'); };
  function failed(reason) {
    worker = undefined;
    reset(0);
    if (closed) return;
    status('offline', reason);
    retry = now() + Math.min(30000, 1000 * 2 ** Math.min(failures++, 5));
  }
  function tick() {
    if (closed) return;
    if (!worker && now() >= retry) {
      started = last = now();
      previous = -1;
      permission = listener = fault = undefined;
      try { worker = launch(); } catch (e) {
        trace('helper start failed ' + safeCode(e));
        return failed('helper-start ' + safeCode(e));
      }
      const child = worker;
      const lines = readline.createInterface({ input: child.stdout });
      child.once('spawn', () => trace('helper started'));
      function brokenStream() {
        if (worker !== child || closed) return;
        fault = 'helper-input';
        trace('helper stream closed');
        child.kill();
      }
      child.stdin.on('error', brokenStream);
      lines.on('error', brokenStream);
      child.once('error', e => {
        if (worker !== child) return;
        trace('helper start failed ' + safeCode(e));
        lines.close();
        failed('helper-start ' + safeCode(e));
      });
      child.once('close', code => {
        if (worker !== child) return;
        const exit = Number.isInteger(code) ? code : 'terminated';
        trace('helper exit code=' + exit);
        lines.close();
        failed(fault || 'helper-exit ' + exit);
      });
      lines.on('line', line => {
        if (closed || child !== worker || line.length > 2048) return;
        let item;
        try { item = JSON.parse(line); } catch { return; }
        if (item?.Status === 'shown') return shown();
        if (item?.Status === 'input-closed') {
          fault = 'helper-input';
          trace('helper input closed');
          return;
        }
        if (item?.Status === 'uia-error' && /^0x[A-F0-9]{8}$/.test(item.Code)) {
          fault = 'uia-error ' + item.Code;
          trace(fault);
          return;
        }
        if (statuses.has(item?.Status)) {
          last = now();
          if (last - started > 60000) failures = 0;
          if (permission === undefined) trace('helper ready');
          const state = item.Status;
          const access = ['Allowed', 'Denied', 'Unspecified'].includes(item.Permission) ? item.Permission :
            ['listening', 'receiving', 'polling', 'polled'].includes(state) ? 'Allowed' : state;
          if (access !== permission) trace('permission ' + access);
          permission = access;
          let detail = '';
          if (typeof item.Code === 'string' && /^0x[A-F0-9]{8}$/.test(item.Code)) {
            if (state === 'error') detail = ' ' + item.Code;
            if (['fallback', 'paused'].includes(state) && listenerSteps.has(item.Operation))
              detail = ' ' + item.Operation + ' ' + item.Code;
          }
          if (listener !== state + detail) trace('listener ' + state + detail);
          listener = state + detail;
          status(listener);
        } else if (channelBit(item?.App) & previous) observe(item);
      });
      if (pipeState) send(pipeState);
    }
    if (!worker) return;
    if (now() - last > 35000) {
      if (!fault) trace('helper heartbeat timeout');
      fault = 'helper-timeout';
      worker.kill();
      return;
    }
    const enabled = switches();
    if (previous !== enabled) {
      previous = enabled;
      reset(enabled);
      send(String(enabled));
    }
  }
  return { tick, send, pipe(value) { pipeState = value; send(value); },
    close() {
      closed = true;
      const child = worker;
      if (child) {
        child.stdin.end();
        setTimeout(() => { if (worker === child) child.kill(); }, 1800).unref();
      }
      reset(0);
    } };
}

// Diagnostics receives only identifiers from the built-in catalog and fixed
// state codes. No paths, report messages or user-defined agent names.
function hookStatus() {
  let rows = [];
  try {
    const report = JSON.parse(fs.readFileSync(path.join(home, 'agents.json'), 'utf8'));
    if (Array.isArray(report)) rows = report;
  } catch {}
  return Object.keys(Hooks).map(id => {
    const matches = rows.filter(r => r?.id === id);
    const ready = matches.filter(r => ['ready', 'off'].includes(r.state));
    const state = ready.some(r => observed(id, r.file)) ? 'seen' :
      ready.length ? 'configured' : matches.length ? 'failed' : 'missing';
    return 'hook ' + id + ' ' + state;
  });
}

function launchHelper() {
  return spawn(executable, ['--watch'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
}

// Only a connected native messaging host can receive an opaque tab activation.
// Keep the browser's real tab ID, page URL and window title out of this process.
function browserSession(socket, broker, switches, diagnostic) {
  let mask = -1;
  function refresh() {
    const next = switches();
    if (mask !== next) socket.write(JSON.stringify({ mask: mask = next }) + '\n');
  }
  refresh();
  const timer = setInterval(refresh, 1000);
  socket.once('close', () => clearInterval(timer));
  let buffer = '';
  socket.on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 8192) return socket.destroy();
    while (buffer.includes('\n')) {
      const index = buffer.indexOf('\n');
      let msg;
      try { msg = JSON.parse(buffer.slice(0, index)); } catch { return socket.destroy(); }
      buffer = buffer.slice(index + 1);
      if (!msg || typeof msg.key !== 'string' || !/^[a-f0-9]{32}$/.test(msg.key) ||
          !['chrome', 'msedge'].includes(msg.browser) || !(channelBit(msg.app) & mask)) continue;
      if (msg.event === 'connected') {
        diagnostic('browser ' + msg.browser + ' ' + msg.app.replaceAll(' ', '_'));
        continue;
      }
      const key = msg.key;
      broker.extension(msg, () => {
        if (socket.destroyed || !socket.writable) return false;
        socket.write(JSON.stringify({ open: key }) + '\n');
        return true;
      }).catch(() => log('extension delivery failed'));
    }
  });
}

function start(launch = launchHelper) {
  log('broker started');
  const { loadConfig, notify } = require('./alektor');
  const broker = createBroker({
    switches: mask, config: loadConfig, deliver: payload => notify(payload, true),
    diagnostic: line => {
      // Only normalized app, event and source from the validated broker interface.
      log(line);
      supervisor.send(line);
    },
  });
  const sessions = new Set();
  let server, reconnect, pipeError, closing = false, current = 'helper-starting';
  const write = line => { if (!closing) process.stdout.write(line + '\n'); };
  const publish = () => write(current.startsWith('helper-') || current.startsWith('uia-error') ?
    current : pipeError || current);
  const supervisor = supervise({
    launch,
    status(value, reason) { current = reason || value; publish(); },
    shown: () => { write('shown'); log('diagnostics shown'); refreshHooks(); },
    observe: item => broker.observe(item).catch(() => log('event handling failed')),
    reset: broker.reset, trace: log,
  });
  function refreshHooks() {
    if (mask() & 2) for (const line of hookStatus()) supervisor.send(line);
  }
  const hookTimer = setInterval(refreshHooks, 5000);
  function connect() {
    function report(error) {
      if (closing) return;
      pipeError = error ? 'pipe-error ' + safeCode(error) : undefined;
      log(pipeError || 'pipe ready');
      if (!error) write('pipe-ready');
      supervisor.pipe(pipeError || 'pipe-ready');
      publish();
      if (error) reconnect = setTimeout(connect, 15000);
    }
    try {
      server = listen(broker.decide, undefined, report, socket => {
        sessions.add(socket);
        socket.once('close', () => sessions.delete(socket));
        browserSession(socket, broker, mask, line => supervisor.send(line));
      });
    }
    catch (error) { report(error); }
  }
  const commands = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let firstLine = true;
  commands.on('line', line => {
    // Windows PowerShell 5.1's redirected StreamWriter can emit a UTF-8 BOM.
    // Only the start of the stream may have a preamble.
    if (firstLine && line.startsWith('\uFEFF')) line = line.slice(1);
    firstLine = false;
    if (line !== 'show') return;
    log('diagnostics requested');
    supervisor.send('show');
  });
  const timer = setInterval(supervisor.tick, 500);
  // A separate heartbeat covers a stalled broker, including helper restart backoff.
  const heartbeat = setInterval(publish, 5000);
  function close() {
    if (closing) return;
    closing = true;
    log('tray pipe closed');
    clearInterval(timer);
    clearInterval(heartbeat);
    clearInterval(hookTimer);
    clearTimeout(reconnect);
    for (const socket of sessions) socket.destroy();
    server?.close();
    supervisor.close();
  }
  commands.on('close', close);
  commands.on('error', close);
  process.stdout.on('error', close);
  connect();
  supervisor.tick();
}
if (require.main === module) {
  process.on('exit', code => log('broker exit code=' + code));
  process.on('uncaughtExceptionMonitor', e => log('broker failure ' + safeCode(e)));
  start();
}
module.exports = { browserSession, hookStatus, start, supervise, mask, executable };
