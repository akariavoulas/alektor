'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { home } = require('./alerts.cjs');
const backups = path.join(home, 'backups');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const record = file => path.join(backups, digest(file) + '.json');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Files that this process wrote. The scheduled check reports what it had to put back.
const changed = [];

function read(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('Not a regular file: ' + file);
    const bytes = fs.readFileSync(file);
    const text = bytes.toString('utf8');
    if (!bytes.equals(Buffer.from(text))) throw new Error('Invalid UTF-8: ' + file);
    return text;
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

// JSONC is opt-in for editors. Mask comments and trailing commas at their
// original offsets. Claude Desktop always requires strict JSON.
function parse(text, file, jsonc = false) {
  let source = text.replace(/^\uFEFF/, ' ');
  if (jsonc) {
    source = source.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      token => token.startsWith('/') ? ' '.repeat(token.length) : token)
      .replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, token => token === ',' ? ' ' : token);
  }
  try {
    const data = JSON.parse(source);
    if (object(data)) return { data, source };
  } catch { /* Don't include settings in errors. */ }
  throw new Error('Invalid JSON, left unchanged: ' + file);
}
function json(file, jsonc) {
  return parse(fs.existsSync(file) ? read(file) : '{}', file, jsonc).data;
}

// Walk only the requested object in an already validated document. Avoid
// serializing unrelated data, even integers outside JS's safe range.
function member(source, start, key) {
  const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g;
  tokens.lastIndex = start + 1;
  let previous = start + 1, match;
  for (;;) {
    const name = tokens.exec(source);
    if (name[0] === '}') return { match, previous };
    tokens.exec(source); // colon
    const value = tokens.exec(source);
    let depth = 0, token = value;
    do {
      if (token[0] === '[' || token[0] === '{') depth++;
      if (token[0] === ']' || token[0] === '}') depth--;
      if (depth) token = tokens.exec(source);
    } while (depth);
    const end = tokens.lastIndex;
    const separator = tokens.exec(source);
    if (JSON.parse(name[0]) === key) {
      if (match) throw new Error('Duplicate setting: ' + key);
      match = { start: name.index, value: value.index, end, previous, last: separator[0] === '}' };
    }
    previous = end;
    if (separator[0] === '}') return { match, previous };
  }
}

function patch(text, file, keys, value, jsonc = false) {
  const { source, data } = parse(text, file, jsonc);
  let start = source.indexOf('{'), parent = data;
  for (const [i, key] of keys.entries()) {
    const { match, previous } = member(source, start, key);
    if (!match) {
      if (value === undefined) return text;
      for (const child of keys.slice(i + 1).reverse()) value = { [child]: value };
      const comma = previous === start + 1 ? '' : ',';
      return text.slice(0, previous) + comma + JSON.stringify(key) + ':' + JSON.stringify(value) + text.slice(previous);
    }
    if (i === keys.length - 1) {
      if (value !== undefined) return text.slice(0, match.value) + JSON.stringify(value) + text.slice(match.end);
      if (match.last) {
        const end = source.indexOf('}', match.end);
        const trailing = text.slice(match.end, end).match(/^\s*,/);
        return text.slice(0, match.previous) + text.slice(match.end + (trailing?.[0].length || 0));
      }
      return text.slice(0, match.start) + text.slice(source.indexOf(',', match.end) + 1);
    }
    if (!object(parent[key])) throw new Error('Invalid ' + key + ' in ' + file);
    parent = parent[key];
    start = match.value;
  }
}

// Node's mode bits don't restrict the ACL on Windows. Set it on the empty
// temporary file, before writing any private settings or replacing the old file.
function ownerOnlyWindows(file) {
  const { execFileSync } = require('node:child_process');
  const system = path.join(process.env.SystemRoot, 'System32');
  const run = (exe, args) => execFileSync(path.join(system, exe), args,
    { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const sid = run('whoami.exe', ['/user', '/fo', 'csv', '/nh']).match(/"(S-1-[\d-]+)"\s*$/i)?.[1];
  if (!sid) throw new Error('Cannot identify the settings owner.');
  run('icacls.exe', [file, '/inheritance:r', '/grant:r', '*' + sid + ':F']);
}

function atomic(file, text, before, ownerOnly = false) {
  const tmp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      if (ownerOnly && process.platform === 'win32') ownerOnlyWindows(tmp);
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (before !== undefined && (fs.existsSync(file) ? read(file) : null) !== before) {
      throw new Error('Settings changed during update: ' + file);
    }
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function snapshot(file, before) {
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  const backup = path.join(backups, digest(file) + '-' + digest(before) + '.json');
  if (!fs.existsSync(backup)) atomic(backup, before);
  if (read(backup) !== before) throw new Error('Backup verification failed: ' + file);
  return backup;
}

// Keep v2's original sidecar backups for older locations. New Claude-Data
// profiles can contain large, private app settings. Keep those only at home.
function save(file, content, before, desktop = false) {
  if (before === undefined) before = fs.existsSync(file) ? read(file) : null;
  if (before === content) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  const state = json(record(file));
  const privateCopy = desktop && before !== null && snapshot(file, before);
  if (!state.installed) {
    state.created = before === null;
    if (!state.created) {
      const sidecar = file + '.alektor-backup';
      if (privateCopy && /[\\/]Claude-Data[\\/]/i.test(file)) state.private = true;
      else if (!fs.existsSync(sidecar)) fs.writeFileSync(sidecar, before, { mode: 0o600, flag: 'wx' });
      state.original = digest(read(state.private ? privateCopy : sidecar));
      if (state.original !== digest(before)) state.edited = true;
    }
  } else if (before === null || digest(before) !== state.installed) state.edited = true;
  atomic(file, content, before);
  atomic(record(file), JSON.stringify({ ...state, installed: digest(content) }));
  changed.push(file);
}

// Serialize the tray worker with interactive changes and uninstall. Hooks
// and MCP calls do not take this lock. Ignore a worker tick during setup.
function lockSettings(background) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = path.join(home, 'updating');
  const end = Date.now() + 15000;
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
      return () => fs.rmSync(lock, { force: true });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(read(lock));
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); } catch (error) {
          if (error.code === 'ESRCH') {
            fs.rmSync(lock, { force: true });
            continue;
          }
        }
      } else if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 30000) {
        fs.rmSync(lock, { force: true });
        continue;
      }
      if (background) return;
      if (Date.now() >= end) throw new Error('Οι ρυθμίσεις ενημερώνονται ήδη.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

module.exports = { lockSettings, read, parse, json, patch, save, digest, record, snapshot, atomic, changed };
