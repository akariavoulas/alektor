'use strict';
// Button names are data. The helper holds a built-in copy, and this module keeps
// a newer one from the project's repository: names only, checked field by field.
// A file that is not valid changes nothing, and the names in use stay.
const fs = require('node:fs');
const path = require('node:path');
const { home } = require('./alerts.cjs');
const { Agents } = require('./agent-profiles.json');

const SOURCE = 'https://raw.githubusercontent.com/akariavoulas/alektor/main/labels/v1.json';
// Revision of the names inside this release: year, month, day, two digits.
const BUILTIN = 2026121901;
const file = path.join(home, 'labels.json');
const stateFile = path.join(home, 'labels-state.json');
const desktopLists = ['Stop', 'Allow', 'Deny', 'Failed', 'Retry', 'Cancelled', 'Waiting', 'Complete', 'Code', 'Cowork'];
const desktopApps = ['Claude', 'Cowork', 'ChatGPT', 'Codex', 'Cursor', 'VS Code'];
const families = ['Stop', 'Send', 'Voice', 'Allow', 'Deny'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function list(value, max = 64, stem = false) {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new Error('list');
  for (const s of value) {
    if (typeof s !== 'string' || !s.trim() || s.length > (stem ? 32 : 96) || /[\u0000-\u001f\u007f-\u009f]/.test(s)) throw new Error('label');
    const word = stem ? s.replace(/\*$/, '') : '';
    if (stem && (s !== s.toLowerCase() || s.split(' ').length > 2 || word.length < 2 || word.includes('*'))) throw new Error('stem');
  }
  return [...value];
}

function pick(source, names, check) {
  if (!object(source)) throw new Error('object');
  const out = {};
  for (const name of names) if (source[name] !== undefined) out[name] = check(source[name]);
  return out;
}

// Returns a copy that holds the known fields only. Throws on anything that is
// not a list of short labels. A field that this release does not know is left
// out, so that a newer file still serves an older release.
function validate(data) {
  if (!object(data) || data.schema !== 1 || !Number.isSafeInteger(data.revision) ||
      data.revision < 2026000000 || data.revision > 2999999999) throw new Error('header');
  const out = { schema: 1, revision: data.revision };
  if (data.desktop !== undefined) {
    out.desktop = pick(data.desktop, desktopLists, v => list(v));
    if (data.desktop.Send !== undefined) out.desktop.Send = pick(data.desktop.Send, desktopApps, v => list(v));
    if (data.desktop.Families !== undefined) out.desktop.Families = pick(data.desktop.Families, families, v => list(v, 48, true));
  }
  if (data.agents !== undefined) {
    out.agents = pick(data.agents, ['Stop', 'Send', 'Approve', 'Generating'], v => list(v, 48));
    if (data.agents.Agents !== undefined) {
      if (!object(data.agents.Agents)) throw new Error('object');
      out.agents.Agents = {};
      for (const { Id } of Agents) {
        const one = data.agents.Agents[Id];
        if (Id !== 'Other AI' && one !== undefined) out.agents.Agents[Id] = pick(one, ['Stop', 'Send', 'Approve'], v => list(v, 48));
      }
    }
  }
  return out;
}

function readJson(name) {
  try {
    if (fs.statSync(name).size > 131072) return;
    return JSON.parse(fs.readFileSync(name, 'utf8'));
  } catch { return; }
}
const readState = () => { const s = readJson(stateFile); return object(s) ? s : {}; };
// Revisions that the helper refused or could not work with.
const refused = (state, revision) => Array.isArray(state.bad) && state.bad.includes(revision);
function writeAtomic(name, data) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(name + '.tmp', JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(name + '.tmp', name);
}
function writeState(state) {
  try { writeAtomic(stateFile, state); } catch { /* checked again next hour */ }
}

// The file that the helper may use: valid, newer than this release, not one that failed.
function current() {
  try {
    const data = validate(readJson(file));
    return data.revision > BUILTIN && !refused(readState(), data.revision) ? file : undefined;
  } catch { return; }
}

async function download(url) {
  // No cookie, no identifier, no parameter: a plain request for a public file.
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'alektor' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('status');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 131072) throw new Error('size');
  return bytes.toString('utf8');
}

// Once a day. Returns 'updated' when the helper should start again with new names.
async function update({ now = Date.now, get = download, log = () => {}, force = false } = {}) {
  const state = readState();
  if (!force && now() - state.checked < 24 * 3600000 && state.checked <= now()) return 'fresh';
  let text;
  try { text = await get(SOURCE); }
  catch {
    // Offline, or the address is closed. Ask again in six hours.
    writeState({ ...state, checked: now() - 18 * 3600000 });
    log('labels check failed');
    return 'offline';
  }
  state.checked = now();
  writeState(state);
  if (text === null) return 'none';
  let data;
  try { data = validate(JSON.parse(text)); }
  catch {
    log('labels download rejected');
    return 'invalid';
  }
  let installed = 0;
  try { installed = validate(readJson(file)).revision; } catch { /* none or broken */ }
  if (data.revision <= Math.max(BUILTIN, installed) || refused(state, data.revision)) return 'same';
  try {
    if (installed) fs.copyFileSync(file, file + '.previous');
    writeAtomic(file, data);
  } catch {
    log('labels write failed');
    return 'failed';
  }
  log('labels updated ' + data.revision);
  return 'updated';
}

// The helper refused the file or stopped working with it. Never use this revision again.
function reject(log = () => {}) {
  let revision;
  try { revision = validate(readJson(file)).revision; } catch { /* unreadable: remove it */ }
  const state = readState();
  const bad = [...(Array.isArray(state.bad) ? state.bad : []), revision].filter(Number.isSafeInteger).slice(-16);
  writeState({ ...state, bad });
  try {
    const previous = validate(readJson(file + '.previous'));
    if (previous.revision > BUILTIN && !bad.includes(previous.revision)) writeAtomic(file, previous);
    else fs.rmSync(file, { force: true });
  } catch { fs.rmSync(file, { force: true }); }
  fs.rmSync(file + '.previous', { force: true });
  log('labels rolled back');
}

module.exports = { validate, update, current, reject, download, file, SOURCE, BUILTIN };
