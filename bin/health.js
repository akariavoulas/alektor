'use strict';
// What Alektor should be seeing and is not. Each problem is told once a day
// and listed in health.json, which the tray icon reads. Names are catalogued
// app names and fixed words: never a path, a title or a message.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { home } = require('./alerts.cjs');

const kinds = ['hooks', 'blind', 'helper'];
const TEXTS = {
  en: {
    title: app => 'Alektor cannot see ' + app,
    sensor: 'Alektor cannot watch your apps',
    hooks: 'A task ran and no signal arrived. Alektor repaired its connection. If this repeats, close the app and open it again.',
    blind: 'The app is open, but the sensor does not recognise its screen. Alerts from it may be missing.',
    helper: 'The sensor does not start. Alerts that come from reading the screen are off.',
  },
  el: {
    title: app => 'Το Alektor δεν βλέπει το ' + app,
    sensor: 'Το Alektor δεν βλέπει τις εφαρμογές',
    hooks: 'Έτρεξε εργασία και δεν έφτασε σήμα. Το Alektor ξαναέφτιαξε τη σύνδεσή του. Αν ξανασυμβεί, κλείσε την εφαρμογή και άνοιξέ την πάλι.',
    blind: 'Η εφαρμογή είναι ανοιχτή, αλλά ο αισθητήρας δεν αναγνωρίζει την οθόνη της. Μπορεί να λείπουν ειδοποιήσεις από αυτήν.',
    helper: 'Ο αισθητήρας δεν ξεκινά. Οι ειδοποιήσεις που βγαίνουν από την ανάγνωση της οθόνης δεν δουλεύουν.',
  },
};

function message(cfg, kind, app) {
  const tx = TEXTS[cfg?.language] || TEXTS.en;
  return { title: kind === 'helper' ? tx.sensor : tx.title(app), message: tx[kind] };
}

function createHealth({ now = Date.now, alert = () => {}, log = () => {}, file = path.join(home, 'health.json') } = {}) {
  const problems = new Map(), told = {};
  try {
    // Only the times of the alerts survive a restart, so that a broker that
    // restarts ten times does not say the same thing ten times.
    for (const [id, at] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')).told || {}))
      if (typeof at === 'number' && at <= now() && now() - at < 7 * 86400000) told[id] = at;
  } catch { /* no file yet */ }
  function persist() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file + '.tmp', JSON.stringify({ updated: now(), problems: [...problems.values()], told }), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    } catch { /* The tray then shows no warning. Alerts are not affected. */ }
  }
  function raise(kind, app) {
    if (!kinds.includes(kind) || typeof app !== 'string' || !/^[A-Za-z0-9 ]{1,40}$/.test(app)) return false;
    const id = kind + ':' + app;
    if (problems.has(id)) return false;
    problems.set(id, { kind, app, since: now() });
    log('health problem ' + kind + ' ' + app.replaceAll(' ', '_'));
    if (!(now() - told[id] < 20 * 3600000)) {
      told[id] = now();
      try { Promise.resolve(alert(kind, app)).catch(() => log('health alert failed')); } catch { log('health alert failed'); }
    }
    persist();
    return true;
  }
  function clear(kind, app) {
    if (!problems.delete(kind + ':' + app)) return false;
    log('health ok ' + kind + ' ' + String(app).replaceAll(' ', '_'));
    persist();
    return true;
  }
  persist();
  return { raise, clear, list: () => [...problems.values()] };
}

// Claude Code keeps one small file for each running session and writes "busy"
// or "idle" in it. A whole turn without one word from Alektor's hooks means that
// the hooks are gone or do not run. Only the state, its time and the session
// id are read: never the folder, the name or anything else in the file.
function claudeSessions({ contact, now = Date.now, since = now(),
  dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'sessions') }) {
  const seen = new Map(), pending = [];
  function tick() {
    const results = [], live = new Set(), versions = new Set();
    let names = [];
    try { names = fs.readdirSync(dir).filter(f => /^\d{1,10}\.json$/.test(f)).slice(0, 64); } catch { /* no Claude Code here */ }
    for (const name of names) {
      let s;
      try { s = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { continue; }
      if (s?.kind !== 'interactive' || typeof s.sessionId !== 'string' || s.sessionId.length > 200 ||
          !['busy', 'idle'].includes(s.status) || !Number.isSafeInteger(s.statusUpdatedAt)) continue;
      live.add(name);
      if (typeof s.version === 'string' && /^[\w.+-]{1,40}$/.test(s.version)) versions.add(s.version);
      const before = seen.get(name);
      seen.set(name, { status: s.status, at: s.statusUpdatedAt, id: s.sessionId });
      // Judge only a turn that began while this broker was already listening.
      if (before?.status === 'busy' && before.id === s.sessionId && s.status === 'idle' && before.at >= since + 5000)
        pending.push({ id: s.sessionId, from: before.at, to: s.statusUpdatedAt, due: now() + 6000,
          editor: s.entrypoint === 'claude-vscode' });
    }
    for (const name of [...seen.keys()]) if (!live.has(name)) seen.delete(name);
    // The Stop hook needs a moment to reach the broker after the turn ended.
    while (pending.length && pending[0].due <= now()) {
      const turn = pending.shift();
      if (turn.to - turn.from < 3000) continue;
      const last = contact(createHash('sha256').update(turn.id).digest('hex'));
      results.push({ silent: !(last >= turn.from - 5000), seconds: (turn.to - turn.from) / 1000, editor: turn.editor });
    }
    tick.versions = [...versions].sort().join(' ');
    return results;
  }
  tick.versions = '';
  return tick;
}

module.exports = { createHealth, claudeSessions, message, kinds };
