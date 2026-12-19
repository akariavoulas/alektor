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
  const { pid, hwnd, process, tab, openTab } = target;
  activations.set(token, { at: now, window: { pid, hwnd, process, tab }, openTab });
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

// The local pipe handles correlation and one-shot activation tokens. The
// optional extension session accepts only catalogued app events, never URLs.
function listen(decide, address, report = () => {}, bridge, mark) {
  const nonce = randomBytes(16).toString('hex');
  const server = net.createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(1000, () => socket.destroy());
    let data = '';
    socket.on('data', read);
    function read(chunk) {
      data += chunk;
      if (data.length > 1024) return socket.destroy();
      if (!data.includes('\n')) return;
      socket.pause();
      try {
        const input = JSON.parse(data);
        if (bridge && input.extension === 1) {
          socket.off('data', read);
          socket.setTimeout(0);
          bridge(socket);
          socket.resume();
          return;
        }
        if (typeof input.open === 'string' && /^[a-f0-9]{32}$/.test(input.open)) {
          const value = activations.get(input.open);
          activations.delete(input.open);
          const live = value && Date.now() - value.at <= 86400000;
          if (live && value.openTab?.()) return socket.end('{"opened":true}\n');
          return socket.end(JSON.stringify(live ? value.window : null) + '\n');
        }
        if (mark && input.mark !== undefined) {
          // A hook that has nothing to announce still says that it ran: no text,
          // only the catalogued app, a hashed session and where it runs.
          const { app, id, pid, host } = input;
          if (!['start', 'seen'].includes(input.mark) || !apps.has(app) ||
              typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) ||
              (pid !== undefined && (!Number.isSafeInteger(pid) || pid <= 0)) ||
              (host !== undefined && host !== 'desktop')) return socket.destroy();
          mark({ kind: input.mark, app, id, pid, host });
          return socket.end('{}\n');
        }
        const { app, event, source, id, pid, subagent } = input;
        if (!apps.has(app) || !['hook', 'mcp'].includes(source) || !['approval', 'done'].includes(event) ||
            (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))) ||
            (pid !== undefined && (!Number.isSafeInteger(pid) || pid <= 0))) return socket.destroy();
        socket.end(JSON.stringify(decide({ app, event, source, id, pid, subagent: subagent === true })) + '\n');
      } catch { socket.destroy(); }
    }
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

// Apps whose window can hold a Claude Code session with hooks of its own.
const hosted = new Set(['VS Code', 'Cursor', 'Windsurf', 'Zed', 'Claude Code']);
const place = (app, pid, host) => app + ':' + (app === 'Claude Code' ? host || '' : pid || '');

function createBroker({ switches, config, deliver, diagnostic, now = Date.now, health, trace = () => {}, restarted = () => {} }) {
  const tasks = new Tasks(), correlation = new Correlation();
  const windows = new Map(), turns = new Map(), contacts = new Map(), processes = new Map();
  function reset(mask) {
    tasks.reset(mask);
    correlation.reset(mask);
    for (const [key, w] of windows) if (!(channelBit(w.app) & mask)) windows.delete(key);
  }
  function touch(id) {
    if (!id) return;
    contacts.delete(id);
    contacts.set(id, now());
    if (contacts.size > 256) contacts.delete(contacts.keys().next().value);
  }
  // A turn that a hook announced belongs to the hook. Reading the screen of the
  // same window is the fallback for a turn that no hook announced.
  function mark({ kind, app, id, pid, host }) {
    touch(id);
    if (kind !== 'start' || !hosted.has(app)) return;
    turns.delete(id);
    turns.set(id, { place: place(app, pid, host), at: now(), done: 0 });
    if (turns.size > 64) turns.delete(turns.keys().next().value);
  }
  function hookOwns(candidate) {
    if (!hosted.has(candidate.app)) return false;
    const where = place(candidate.app, candidate.target.pid, 'desktop');
    for (const turn of turns.values()) {
      if (turn.place !== where || now() - turn.at > 12 * 3600000) continue;
      // The hook closed this turn a while ago. What ends now is something else.
      if (turn.done && now() - turn.done > 15000) continue;
      // An interrupted turn has no Stop hook. The screen closes it, silently.
      if (candidate.event === 'done') turn.done ||= now();
      return true;
    }
    return false;
  }
  function decide(event, count = tasks.count(event.app)) {
    if (event.source === 'hook') {
      touch(event.id);
      const turn = event.event === 'done' && !event.subagent && turns.get(event.id);
      if (turn) turn.done = now();
    }
    if (!(switches() & channelBit(event.app))) return false;
    if (!correlation.accept(event, now(), count)) return false;
    diagnostic(['event', event.app.replaceAll(' ', '_'), event.event, event.source].join(' '));
    return true;
  }
  async function observe(raw) {
    if (raw?.State === 'blind') {
      if (apps.has(raw.App) && switches() & channelBit(raw.App)) health?.raise('blind', raw.App);
      return;
    }
    const o = observation(raw);
    if (!o || !(switches() & channelBit(o.app))) return;
    if (o.surface && !browsers.includes(o.target.process)) {
      const seen = o.target.app === 'Claude' ? 'Claude' : o.app;
      if (['running', 'ready', 'complete', 'settling', 'approval'].includes(o.state)) health?.clear('blind', seen);
      // A new process is a restarted app, perhaps a new version with new settings.
      if (processes.has(seen) && processes.get(seen) !== o.target.pid) restarted(seen);
      processes.set(seen, o.target.pid);
    }
    for (const [surface, w] of windows) {
      if (w.background && now() - w.seen > 30 * 60000) {
        windows.delete(surface);
        tasks.active.delete(w.app + ':' + surface);
      }
    }
    if (o.surface) {
      if (o.state === 'lost') windows.delete(o.surface);
      else {
        const { pid, hwnd, process, tab } = o.target;
        const old = windows.get(o.surface);
        const background = o.state === 'background' || (!!old?.background &&
          !['running', 'cancelled', 'failed'].includes(o.state));
        // The extension has reported the end of this turn from a covered window.
        // "Running" is the old picture there until the helper sees the page change.
        const stale = !!old?.stale && ['running', 'unknown'].includes(o.state);
        o.background = background;
        windows.set(o.surface, { app: o.app, pid, hwnd, process, tab, background, stale, seen: now() });
        if (stale && o.state === 'running') return;
      }
    } else {
      const matches = [...windows.entries()].filter(([, w]) => w.app === o.app &&
        (o.target.process ? w.process === o.target.process : !browsers.includes(w.process)));
      const active = matches.filter(([surface]) => tasks.active.has(o.app + ':' + surface));
      const match = matches.length === 1 ? matches[0] : o.target.process && active.length === 1 ? active[0] : null;
      if (match) {
        const [surface, { pid, hwnd, process, tab, background }] = match;
        Object.assign(o.target, { pid, hwnd, process, tab, background });
        o.matched = surface;
      }
    }
    const count = tasks.count(o.app);
    const candidate = tasks.update(o, now(), Number(config().minSeconds) || 0);
    if (!candidate) return;
    if (['uia', 'uia5'].includes(candidate.source) && hookOwns(candidate)) {
      trace('left to hook ' + candidate.app.replaceAll(' ', '_') + ' ' + candidate.event);
      return;
    }
    // Give synchronous lifecycle events first choice of delivery and activation.
    if (o.source === 'toast') await new Promise(resolve => setTimeout(resolve, 300));
    if (decide({ ...candidate, pid: candidate.target.pid }, count)) {
      const { event, channel, target, app, source } = candidate;
      if (o.matched && o.target.process && browsers.includes(o.target.process)) finishBackground(app, o.matched, event);
      await deliver({ event, channel, target, source, app, sensor: true });
    }
  }
  function finishBackground(app, surface, event) {
    const key = app + ':' + surface;
    const t = tasks.active.get(key);
    if (!t) return;
    if (event === 'done') tasks.active.delete(key);
    else { t.waiting = true; delete t.ready; }
  }

  // The opt-in extension reports confirmed hidden-tab outcomes, never URLs.
  async function extension({ app, event, browser, duration }, openTab) {
    const profile = require('./agent-profiles.json').Agents.find(a => a.Id === app && a.Sites.length);
    if (!(switches() & channelBit(app)) || !profile || !['chrome', 'msedge'].includes(browser) || !['done', 'approval'].includes(event) ||
        !Number.isSafeInteger(duration) || duration < 0 ||
        (event === 'done' && duration < (Number(config().minSeconds) || 0) * 1000)) return;
    const live = [...windows.entries()].filter(([surface, w]) => w.app === app &&
      w.process === browser && tasks.active.has(app + ':' + surface));
    // Chrome and Edge stop updating a window that another window covers, so the
    // helper keeps reading "running" there. The turn that began when this page's
    // turn began is the one that ended. An approval restarts the page's clock.
    const timed = live.filter(([surface]) => {
      const t = tasks.active.get(app + ':' + surface);
      return t.waiting || Math.abs(now() - t.start - duration) <= 10000;
    });
    const parked = live.filter(([, w]) => w.background);
    const match = timed.length === 1 ? timed[0] : parked.length === 1 ? parked[0] : null;
    const target = { app: browser, sensor: true, background: true, openTab };
    if (match) {
      const [surface, w] = match;
      const { pid, hwnd, process, tab } = w;
      Object.assign(target, { pid, hwnd, process, tab });
      finishBackground(app, surface, event);
      w.stale = !w.background;
    }
    if (decide({ app, event, source: 'extension', pid: target.pid, token: 'extension' })) {
      await deliver({ app, channel: profile.Channel, event, source: 'extension', target, sensor: true });
    }
  }
  // Claude Code's own session list says that a turn ended and no hook spoke.
  async function fallback(app) {
    if (!apps.has(app) || !(switches() & channelBit(app))) return;
    const [channel, process, homeUrl] = apps.get(app);
    if (decide({ app, event: 'done', source: 'registry' }))
      await deliver({ event: 'done', channel, target: { app: process, homeUrl, sensor: true }, source: 'registry', app, sensor: true });
  }
  const watching = names => [...windows.values()].some(w => names.includes(w.app) && now() - w.seen < 15000);
  return { observe, decide, extension, reset, mark, fallback, watching,
    contact: id => contacts.get(id), idle: () => tasks.active.size === 0 };
}

module.exports = { createBroker, installed, remember, request, listen };
