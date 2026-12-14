'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { home } = require('./alerts.cjs');
const { Tasks, Correlation, apps, browsers, channelBit, observation } = require('./task-state');

const endpoint = path.join(home, 'sensor-pipe');
const pipe = nonce => '\\\\.\\pipe\\Alektor-' + nonce;
const installed = () => fs.existsSync(path.join(home, 'sensor-installed'));
const activations = new Map();

// The reminder file contains just the app. A short-lived token can recover the
// live PID/HWND from the tray, including after the notification worker exits.
function remember(token, target) {
  const now = Date.now();
  for (const [key, value] of activations) if (now - value.at > 86400000) activations.delete(key);
  if (activations.size >= 256) activations.delete(activations.keys().next().value);
  const { pid, hwnd, process } = target;
  activations.set(token, { at: now, window: { pid, hwnd, process } });
}

function request(data, address) {
  return new Promise(resolve => {
    if (!address) {
      let nonce;
      try { nonce = fs.readFileSync(endpoint, 'utf8'); } catch { return resolve(); }
      if (!/^[\da-f]{32}$/.test(nonce)) return resolve();
      address = pipe(nonce);
    }
    const socket = net.createConnection(address);
    let response = '';
    function finish(value) { clearTimeout(timer); socket.destroy(); resolve(value); }
    const timer = setTimeout(finish, 300);
    socket.on('error', () => finish());
    socket.on('connect', () => socket.write(JSON.stringify(data) + '\n'));
    socket.on('data', chunk => {
      response += chunk;
      if (response.length > 1024) return finish();
      if (response.includes('\n')) {
        try { finish(JSON.parse(response)); } catch { finish(); }
      }
    });
  });
}

// IPC can ask if an event is a duplicate or claim an opaque activation token.
// There is no remote "send alert", file path, URL, command, or focus operation.
function listen(decide, address, report = () => {}) {
  const nonce = randomBytes(16).toString('hex');
  const server = net.createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(1000, () => socket.destroy());
    let data = '';
    socket.on('data', chunk => {
      data += chunk;
      if (data.length > 1024) return socket.destroy();
      if (!data.includes('\n')) return;
      socket.pause();
      try {
        const input = JSON.parse(data);
        if (typeof input.open === 'string' && /^[a-f0-9]{32}$/.test(input.open)) {
          const value = activations.get(input.open);
          activations.delete(input.open);
          const live = value && Date.now() - value.at <= 86400000;
          return socket.end(JSON.stringify(live ? value.window : null) + '\n');
        }
        const { app, event, source, id, pid, subagent } = input;
        if (!apps.has(app) || !['hook', 'mcp'].includes(source) || !['approval', 'done'].includes(event) ||
            (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))) ||
            (pid !== undefined && (!Number.isSafeInteger(pid) || pid <= 0))) return socket.destroy();
        socket.end(JSON.stringify(decide({ app, event, source, id, pid, subagent: subagent === true })) + '\n');
      } catch { socket.destroy(); }
    });
  });
  server.once('error', error => { server.close(); report(error); });
  server.listen(address || pipe(nonce), () => {
    if (!address) {
      try { fs.writeFileSync(endpoint, nonce, { mode: 0o600 }); }
      catch (error) { server.close(); report(error); return; }
    }
    report();
  });
  server.on('close', () => {
    if (!address) {
      try { if (fs.readFileSync(endpoint, 'utf8') === nonce) fs.unlinkSync(endpoint); } catch {}
    }
  });
  return server;
}

function createBroker({ switches, config, deliver, diagnostic, now = Date.now }) {
  const tasks = new Tasks(), correlation = new Correlation();
  const windows = new Map();
  function reset(mask) {
    tasks.reset(mask);
    correlation.reset(mask);
    for (const [key, w] of windows) if (!(channelBit(w.app) & mask)) windows.delete(key);
  }
  function decide(event, count = tasks.count(event.app)) {
    if (!(switches() & channelBit(event.app))) return false;
    if (!correlation.accept(event, now(), count)) return false;
    diagnostic(['event', event.app.replaceAll(' ', '_'), event.event, event.source].join(' '));
    return true;
  }
  async function observe(raw) {
    const o = observation(raw);
    if (!o || !(switches() & channelBit(o.app))) return;
    if (o.surface) {
      if (o.state === 'lost') windows.delete(o.surface);
      else {
        const { pid, hwnd, process } = o.target;
        windows.set(o.surface, { app: o.app, pid, hwnd, process });
      }
    } else {
      // A toast has no originating HWND. Bind it only to an unambiguous desktop window.
      const matches = [...windows.values()].filter(w => w.app === o.app && !browsers.includes(w.process));
      if (matches.length === 1) {
        const { pid, hwnd, process } = matches[0];
        Object.assign(o.target, { pid, hwnd, process });
      }
    }
    const count = tasks.count(o.app);
    const candidate = tasks.update(o, now(), Number(config().minSeconds) || 0);
    if (!candidate) return;
    // Give synchronous lifecycle events first choice of delivery and activation.
    if (o.source === 'toast') await new Promise(resolve => setTimeout(resolve, 300));
    if (decide({ ...candidate, pid: candidate.target.pid }, count)) {
      const { event, channel, target, app, source } = candidate;
      await deliver({ event, channel, target, source, app, sensor: true });
    }
  }
  return { observe, decide, reset };
}

module.exports = { createBroker, installed, remember, request, listen };
