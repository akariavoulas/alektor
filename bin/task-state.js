'use strict';
const { createHash } = require('node:crypto');

const { Agents, Browsers, Packages, Hooks } = require('./agent-profiles.json');
const profiles = new Map(Agents.map(a => [a.Id, a]));
const browsers = Object.keys(Browsers);
const apps = new Map([
  ['Claude', ['chat', 'Claude', 'claude://']],
  ['Cowork', ['chat', 'Claude', 'claude://']],
  ...Agents.map(a => [a.Id, [a.Channel, a.Processes[0] || a.Id, a.Home]]),
  ...Object.values(Hooks).map(name => [name, ['code', 'Terminal']]),
]);
const channelBit = app => ({ chat: 1, code: 2 })[apps.get(app)?.[0]] || 0;
const digest = value => typeof value === 'string' && value.length > 0 && value.length <= 2048
  ? createHash('sha256').update(value).digest('hex') : undefined;

// A UI profile cannot invent an arbitrary web destination.
function conversation(app, url) {
  if (typeof url !== 'string') return;
  if (['Claude', 'Cowork'].includes(app) &&
    /^(?:https:\/\/claude\.ai\/(?:chat|code)\/|claude:\/\/code\/)[\w-]{1,160}$/.test(url)) return url;
  if (['ChatGPT', 'Codex'].includes(app) &&
    /^https:\/\/chatgpt\.com\/(?:c|codex\/tasks)\/[\w-]{1,160}$/.test(url)) return url;
}

function identity(input, target) {
  const link = target.url || target.desktopUrl;
  const id = input.conversation_id || input.conversationId || input.chat_id || input['thread-id'] ||
    input.thread_id || input.threadId || input.session_id || link?.match(/\/(?:chat|c|threads|code|tasks)\/([\w-]+)$/)?.[1];
  return digest(typeof id === 'string' && input.agent_id ? id + ':' + input.agent_id : id);
}

function observation(raw) {
  if (!apps.has(raw?.App) || typeof raw.Scope !== 'string' || !/^[\w.-]{0,512}$/.test(raw.Scope)) return;
  const app = raw.App, [channel, process, homeUrl] = apps.get(app);
  const target = { app: process, homeUrl, sensor: true };
  const state = raw.State;
  if (raw.Source === 'toast') {
    if (!['done', 'approval'].includes(state) || !/^\d+$/.test(raw.Scope)) return;
    if (raw.Process && browsers.includes(raw.Process)) target.process = target.app = raw.Process;
    return { app, channel, target, source: 'toast', state, token: raw.Scope };
  }
  if (!['uia', 'uia5'].includes(raw.Source) ||
      !['running', 'ready', 'complete', 'settling', 'approval', 'cancelled', 'failed', 'lost', 'unknown', 'background'].includes(state) ||
      !Number.isSafeInteger(raw.Pid) || raw.Pid <= 0 || !Number.isSafeInteger(raw.Window) || !raw.Window) return;
  const profile = profiles.get(app);
  // The Code mode of the Claude desktop app. The hooks of a local session carry
  // the same name, so the two sources meet in one correlation.
  const desktopCode = app === 'Claude Code';
  if (!profile && !['Claude', 'Cowork', 'Claude Code'].includes(app)) return;
  const allowed = profile ? [...profile.Processes] : [desktopCode ? 'Claude' : process];
  if (Object.values(Packages).includes(app)) allowed.push('ApplicationFrameHost', 'Packaged');
  if (profile?.Sites.length || app === 'Other AI') allowed.push(...browsers);
  if (app === 'Other AI' || app === 'ChatGPT') allowed.push('Unknown');
  if (typeof raw.Process !== 'string') return;
  const name = allowed.find(x => x.toLowerCase() === raw.Process.toLowerCase());
  if (!name || (!profile && state === 'settling' && !['Claude', 'Claude Code'].includes(app))) return;
  if (desktopCode) Object.assign(target, { app: 'Claude', homeUrl: 'claude://code' });
  if (app === 'Other AI' && state === 'approval') return;
  if (browsers.includes(name)) {
    target.app = name;
    if (typeof raw.Tab === 'string' && /^-?\d+(?:\.-?\d+){1,30}$/.test(raw.Tab)) target.tab = raw.Tab;
  }
  if (state === 'background' && (!profile || app === 'Other AI')) return;
  const url = conversation(app, raw.Url);
  const surface = [raw.Pid, raw.Window, raw.Scope].join(':');
  Object.assign(target, { pid: raw.Pid, hwnd: raw.Window, process: name, url });
  return { app, channel, target, state, source: raw.Source, surface, id: identity({}, target) };
}

// Never infer completion from a missing window, a timeout or a lone Stop disappearance.
// A settling sample starts the clock but only a later ready/complete can finish the turn.
class Tasks {
  constructor() {
    this.active = new Map();
    this.serial = 0;
  }
  reset(mask) {
    for (const [key, t] of this.active) if (!(mask & channelBit(t.app))) this.active.delete(key);
  }
  count(app) {
    return [...this.active.values()].filter(t => t.app === app).length;
  }
  update(o, now, minSeconds = 0) {
    if (!o) return;
    const { state, app, surface } = o;
    if (o.source === 'toast') return { ...o, event: state };
    const key = app + ':' + surface;
    let t = this.active.get(key);
    if (state === 'background') {
      if (t) { t.parked = now; delete t.ready; }
      return;
    }
    if (t?.parked != null) {
      // Only a new positive sample from this very same surface can resume it.
      if (now - t.parked > 30 * 60000) { this.active.delete(key); t = undefined; }
      else if (state !== 'unknown') {
        t.seen = now;
        delete t.parked;
      }
    }
    if (['lost', 'cancelled', 'failed'].includes(state)) {
      this.active.delete(key);
      return;
    }
    if (state === 'unknown') {
      if (t) delete t.ready;
      return;
    }
    if (state === 'running') {
      if (!t || t.waiting || now - t.seen > 12000) {
        this.active.set(key, { app, cycle: ++this.serial, start: now, seen: now });
      } else {
        t.seen = now;
        delete t.ready;
      }
      return;
    }
    if (state === 'approval') {
      if (t?.waiting) return;
      const cycle = t?.cycle ?? ++this.serial;
      this.active.set(key, { app, cycle, waiting: true, start: t?.start ?? now });
      return { ...o, cycle, event: 'approval' };
    }
    if (!t) return;
    if (t.waiting) {
      // A prompt vanishing is not evidence that the underlying work resumed.
      // The helper releases parked documents after one final complete. Count
      // its preceding settling sample, but still require explicit completion.
      if (o.background && state === 'settling') { t.ready ??= now; return; }
      if (state !== 'complete') return;
      t.seen = now;
      t.waiting = false;
    }
    if (now - t.seen > 12000) { this.active.delete(key); return; }
    t.ready ??= now;
    if (state === 'settling' || now - t.ready < 2000) return;
    this.active.delete(key);
    if (t.ready - t.start < minSeconds * 1000) return;
    return { ...o, cycle: t.cycle, event: 'done', start: t.start };
  }
}

// A notification ID identifies a toast, not an agent session. Match independent sources
// only against one compatible task. Never collapse two sessions, two UI cycles or
// two unidentified events from the same source just because they arrived together.
class Correlation {
  recent = [];
  reset(mask) {
    this.recent = this.recent.filter(e => mask & channelBit(e.app));
  }
  accept(item, now, activeCount = 0) {
    const { app, event, id, surface, cycle, token, pid } = item;
    const source = item.source === 'uia5' ? 'uia' : item.source;
    this.recent = this.recent.filter(x => now - x.at < 6500).slice(-255);
    const candidates = this.recent.filter(x => {
      if (app !== x.app || event !== x.event) return false;
      if (surface && x.surface && (surface !== x.surface || cycle !== x.cycle)) return false;
      if (id && x.id && id !== x.id) return false;
      if (pid && x.pid && pid !== x.pid) return false;
      if (x.sources.has(source)) return source === 'toast' && token === x.token;
      if (id && x.id) return true;
      if (item.subagent || x.subagent || activeCount > 1) return false;
      // Weak evidence needs an observable surface, a matching process, or one
      // explicit toast. Hooks from unrelated terminal jobs have no shared window.
      return !!(surface || x.surface || (pid && pid === x.pid) || token || x.token);
    });
    if (candidates.length === 1) {
      const match = candidates[0];
      match.sources.add(source);
      match.id ??= id;
      match.surface ??= surface;
      match.pid ??= pid;
      match.token ??= token;
      match.cycle ??= cycle;
      return false;
    }
    this.recent.push({ app, event, id, surface, cycle, token, pid, subagent: item.subagent,
      sources: new Set([source]), at: now });
    return true;
  }
}

module.exports = { apps, browsers, channelBit, conversation, identity, observation, Tasks, Correlation };
