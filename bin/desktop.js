'use strict';

const reporting = require('./reporting');
if (require.main === module) reporting.watch();
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { home, safeLink, editors, projectFolder, disabled, logStep, reportFailure } = require('./alerts.cjs');
const script = path.join(home, 'alektor.js');

/** Build a small WAV file with N short "tik" beeps. */
function buildBeepWav(beeps, freq, volume) {
  const rate = 22050;
  const tone = 0.09; // seconds per tik
  const gap = 0.16; // silence between tiks
  const n = Math.max(1, Math.min(20, Math.round(beeps)));
  const total = Math.round(rate * (n * (tone + gap)));
  const data = Buffer.alloc(total * 2);
  const vol = Math.max(0.05, Math.min(1, volume)) * 32767;
  const toneLen = Math.round(rate * tone);
  const step = Math.round(rate * (tone + gap));
  for (let b = 0; b < n; b++) {
    const start = b * step;
    for (let i = 0; i < toneLen; i++) {
      const env = Math.min(1, i / 60, (toneLen - i) / 200); // soft attack/decay, no clicks
      const s = Math.sin((2 * Math.PI * freq * i) / rate) * vol * env;
      data.writeInt16LE(Math.round(s), (start + i) * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function run(command, args, opts = {}) {
  const { trace, timeout = 20000, ...options } = opts;
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, ...options });
    // Node 18's spawn timeout survives ENOENT because no exit event fires.
    // Own the timer and release it on spawn errors as well as normal close.
    const timer = timeout > 0 ? setTimeout(() => child.kill(), timeout).unref() : null;
    let output = '';
    child.stdout.on('data', chunk => output += chunk);
    child.once('error', e => {
      clearTimeout(timer);
      trace?.('spawn error ' + e.code);
      resolve(null);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code !== 0) trace?.('worker failed ' + (signal || code));
      resolve(code === 0 ? output.trim() : null);
    });
  });
}

async function playSound(cfg, trace) {
  const file = path.join(os.tmpdir(), 'alektor-' + crypto.randomUUID() + '.wav');
  const wav = buildBeepWav(cfg.beeps, cfg.beepFrequency, cfg.beepVolume);
  await fs.promises.writeFile(file, wav, { mode: 0o600, flag: 'wx' });
  try {
    const players = process.platform === 'win32'
      ? [['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        "(New-Object System.Media.SoundPlayer '" + file.replace(/'/g, "''") + "').PlaySync()"]]
      : process.platform === 'darwin' ? [['afplay', file]]
        : [['paplay', file], ['pw-play', file], ['aplay', '-q', file], ['ffplay', '-nodisp', '-autoexit', '-loglevel', 'quiet', file]];
    for (const [command, ...args] of players) if (await run(command, args, { trace }) !== null) return true;
    try {
      // Detached hooks have no stderr. Use the controlling terminal if available.
      // The bare name CONOUT$ would create a file with that name in the current folder.
      const fd = process.stderr.isTTY ? process.stderr.fd : fs.openSync(process.platform === 'win32' ? '\\\\.\\CONOUT$' : '/dev/tty', 'w');
      fs.writeSync(fd, '\x07'.repeat(Math.max(1, cfg.beeps)));
      if (fd !== process.stderr.fd) fs.closeSync(fd);
    } catch {}
    return false;
  } finally { await fs.promises.unlink(file).catch(() => {}); }
}

const powershell = (name, ...args) => ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', path.join(__dirname, name + '.ps1'), ...args];
const pending = path.join(home, 'open');

function desktopPopup(title, message, target, channel, deliveryId) {
  const clean = text => String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ');
  const label = target?.app && !String(title).includes(target.app) ? target.app + ' · ' : '';
  const data = { title: clean(label + title).slice(0, 180), message: clean(message), target, channel, deliveryId };
  logStep('desktop dispatch ' + process.platform, deliveryId);
  if (process.platform === 'win32') {
    // Don't depend on a second detached Node process, or its stdin pipe,
    // surviving inside the MCP host. The request never waits for the UI.
    showPopup(data).catch(e => {
      reporting.report('AlertDeliveryError');
      logStep('desktop error ' + (e.code || e.name), deliveryId);
    });
    return;
  }
  const child = spawn(process.execPath, [path.join(__dirname, 'desktop.js')], {
    stdio: ['pipe', 'ignore', 'ignore'], detached: true, windowsHide: true,
  });
  child.on('error', e => {
    reporting.report('AlertDeliveryError');
    logStep('desktop worker error ' + e.code, deliveryId);
  });
  child.stdin.on('error', e => logStep('desktop pipe error ' + e.code, deliveryId));
  child.stdin.end(JSON.stringify(data));
  child.unref();
}

function saveActivation(target) {
  fs.mkdirSync(pending, { recursive: true, mode: 0o700 });
  // Keep Windows reminders actionable throughout the shell's retention
  // period. Open cards also hold a read handle until dismissal.
  const retention = process.platform === 'win32' ? 7 : 1;
  for (const f of fs.readdirSync(pending)) {
    if (!/^[a-f0-9]{32}$/.test(f)) continue;
    const file = path.join(pending, f);
    try { if (Date.now() - fs.statSync(file).mtimeMs > retention * 86400000) fs.unlinkSync(file); } catch {}
  }
  const id = crypto.randomBytes(16).toString('hex');
  if (target.sensor) {
    require('./event-broker').remember(id, target);
    target = { app: target.app, sensor: true };
  }
  fs.writeFileSync(path.join(pending, id), JSON.stringify(target), { mode: 0o600 });
  return 'alektor-open:' + id;
}

async function activate(uri) {
  // A protocol handler accepts only an opaque one-time id. Never use a URL
  // or command line supplied by the invoking browser as the destination.
  if (!/^alektor-open:[a-f0-9]{32}$/.test(uri)) return;
  const file = path.join(pending, uri.split(':')[1]);
  if (!fs.existsSync(file)) return;
  let target;
  try {
    target = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.unlinkSync(file);
  } catch (e) { logStep('activation error ' + (e.code || e.name)); return; }
  if (target.sensor) {
    target.deliveryId = 'sensor';
    const live = await require('./event-broker').request({ open: uri.split(':')[1] });
    if (live?.opened === true) return;
    if (Number.isSafeInteger(live?.hwnd) && Number.isSafeInteger(live?.pid)) {
      target.hwnd = live.hwnd;
      target.pid = live.pid;
      target.process = live.process;
      target.tab = live.tab;
    }
  }
  logStep('desktop activation', target.deliveryId);
  await focus(target);
}

function macApp(app) {
  return ({ Code: 'Visual Studio Code', 'Code - Insiders': 'Visual Studio Code - Insiders',
    iTerm2: 'iTerm', WindowsTerminal: 'Terminal' })[app] || app;
}

// A web fallback is never an instruction to open a second window after
// successfully focusing the agent. Only pass known local routes to the OS.
function desktopRoute(target) {
  const link = safeLink(target.desktopUrl);
  // Never send an editor file URI to a protocol handler, even for an old
  // notification. VS Code treats those as external file-open requests.
  const native = link && !/^(?:https|vscode(?:-insiders)?):/.test(link) && !editors.has(target.app) ? link : undefined;
  let browser = [target.url, link, target.homeUrl].map(safeLink).find(url => url?.startsWith('https:'));
  if (!browser && native?.startsWith('claude://')) {
    if (native.startsWith('claude://code')) browser = native.replace('claude://', 'https://claude.ai/');
    else browser = native === 'claude://' ? 'https://claude.ai/recents' : native.replace('claude:', 'https:');
  }
  return { native, browser };
}

function localProject(target) {
  if (!editors.has(target.app) || !projectFolder(target.projectDir) || !path.isAbsolute(target.projectDir)) return;
  try {
    const dir = fs.realpathSync.native(target.projectDir);
    if (projectFolder(dir) && fs.statSync(dir).isDirectory()) return dir;
  } catch { /* Missing or inaccessible. Launch the editor without arguments. */ }
}

const linuxApps = new Map([
  ['Claude', ['claude', 'claude-desktop']], ['Codex', ['codex', 'com.openai.Codex']],
  ['Code', ['code', 'com.visualstudio.code']], ['Code - Insiders', ['code-insiders']],
  ['Cursor', ['cursor']], ['Windsurf', ['windsurf']], ['Zed', ['dev.zed.Zed', 'zed']],
  ['Antigravity', ['antigravity']], ['Kiro', ['kiro']], ['LM Studio', ['lm-studio']],
]);

async function focus(target) {
  const { native, browser } = desktopRoute(target);
  const { pid, windowTitle, app } = target;
  const editor = editors.has(app);
  if (process.platform === 'win32') {
    await run(windowsShell(), powershell('toast', 'Focus'), {
      trace: step => logStep('activation ' + step, target.deliveryId),
      env: { ...process.env, ALEKTOR_DELIVERY_ID: target.deliveryId || '-', ALEKTOR_ACTIVATE: JSON.stringify({
        ...target, desktopUrl: native, browserUrl: browser, projectDir: localProject(target),
      }) },
    });
  } else if (process.platform === 'darwin') {
    // All dynamic strings are argv, never AppleScript source.
    const source = `on run argv
      tell application "System Events"
        set candidates to application processes whose unix id is (item 1 of argv as integer) and background only is false
        if (count candidates) > 0 then
          set agentProcess to item 1 of candidates
        else
          set agentProcess to first application process whose name is (item 2 of argv)
        end if
        set wantedTitle to item 3 of argv
        if frontmost of agentProcess then
          if wantedTitle is "" then return "active"
          if name of front window of agentProcess contains wantedTitle then return "active"
        end if
        set frontmost of agentProcess to true
        if wantedTitle is not "" then
          try
            tell agentProcess to perform action "AXRaise" of first window whose name contains wantedTitle
            return "project"
          end try
        end if
        return "raised"
      end tell
    end run`;
    const focused = await run('osascript', ['-e', source, '--', String(pid || 0), macApp(app), windowTitle || '']);
    if (focused === 'active' || (editor && focused)) return;
    if (native && await run('open', [native]) !== null) return;
    if (focused === 'raised' || focused === 'project') return;
    const dir = localProject(target);
    if (app && await run('open', ['-a', macApp(app), ...(dir ? [dir] : [])]) !== null) return;
    if (browser) await run('open', [browser]);
  } else {
    const list = await run('wmctrl', ['-lpx']);
    const rows = list?.split('\n').map(line => line.trim().split(/\s+/)) || [];
    const includes = (value, part) => !!part && value.toLowerCase().includes(part.toLowerCase());
    const matchesTitle = row => includes(row.slice(5).join(' '), windowTitle);
    const matchesApp = row => includes(row[3] || '', app);
    const row = rows.find(r => Number(r[2]) === pid && matchesTitle(r))
      || rows.find(r => Number(r[2]) === pid)
      || rows.find(r => matchesApp(r) && matchesTitle(r)) || (!editor && rows.find(matchesTitle)) || rows.find(matchesApp);
    let raised = false;
    if (row && /^0x[0-9a-f]+$/i.test(row[0])) {
      const active = await run('xprop', ['-root', '_NET_ACTIVE_WINDOW']);
      if (Number(active?.match(/0x[0-9a-f]+/i)?.[0]) === Number(row[0])) return;
      raised = await run('wmctrl', ['-ia', row[0]]) !== null;
      if (editor) return;
    }
    if (native) {
      const scheme = native.split(':')[0];
      const handler = await run('xdg-mime', ['query', 'default', 'x-scheme-handler/' + scheme]);
      if (handler && await run('xdg-open', [native]) !== null) return;
    }
    if (raised) return;
    const dir = localProject(target);
    const args = dir ? [dir] : [];
    const folders = [process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'),
      ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')];
    for (const id of linuxApps.get(app) || []) {
      if (await run('gtk-launch', [id, ...args]) !== null) return;
      const file = folders.map(dir => path.join(dir, 'applications', id + '.desktop')).find(fs.existsSync);
      if (file) {
        await run('gio', ['launch', file, ...args]);
        return;
      }
    }
    if (browser) await run('xdg-open', [browser]);
  }
}

function windowsShell() {
  return process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
    : 'powershell.exe';
}

// Windows PowerShell exits at once, without running its script, when it is
// created detached (no console). A direct child belongs to Node's
// kill-on-close job and dies with a short-lived hook. cmd.exe owns the hidden
// console and "start /b" creates the worker outside that job. Both paths
// travel in the environment, so cmd never parses a profile directory.
function cardCommand(env) {
  const system = process.env.SystemRoot || process.env.windir;
  return {
    file: system ? path.join(system, 'System32', 'cmd.exe') : 'cmd.exe',
    args: ['/d', '/v:off', '/s', '/c', '"start "" /b "%ALEKTOR_SHELL%" ' + powershell('toast', 'Card')
      .map(arg => arg.endsWith('.ps1') ? '"%ALEKTOR_WORKER%"' : arg).join(' ') + '"'],
    options: {
      env: { ...env, ALEKTOR_SHELL: windowsShell(), ALEKTOR_WORKER: path.join(__dirname, 'toast.ps1') },
      stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    },
  };
}

// cmd.exe is a direct child and ends with this process. A hook, the MCP
// worker or the Test command has nothing left to do after the launch, so the
// child stays referenced for the few milliseconds cmd needs to create the
// worker. Unreferenced, Node ended first and no card ever appeared.
function launchCard(env, trace, build = cardCommand) {
  const { file, args, options } = build(env);
  return new Promise(resolve => {
    const child = spawn(file, args, options);
    const timer = setTimeout(() => {
      trace('card process slow');
      child.unref();
      resolve(false);
    }, 5000);
    child.once('spawn', () => trace('card process launched'));
    child.once('error', e => {
      clearTimeout(timer);
      trace('card process error ' + e.code);
      resolve(false);
    });
    child.once('exit', code => {
      clearTimeout(timer);
      if (code) trace('card process exit ' + code);
      resolve(code === 0);
    });
  });
}

async function windowsPopup({ title, message, target, channel, deliveryId }, invoke = run, fallback = launchCard) {
  const trace = step => logStep('desktop ' + step, deliveryId);
  if (disabled(channel)) return;
  const uri = saveActivation({ ...target, deliveryId });
  const env = { ...process.env, ALEKTOR_TOAST: JSON.stringify({ title, message, uri, target: { ...target, deliveryId } }),
    ALEKTOR_TARGET_FILE: path.join(pending, uri.split(':')[1]), ALEKTOR_DELIVERY_ID: deliveryId || '-',
    ALEKTOR_NODE: process.execPath, ALEKTOR_CLI: path.join(__dirname, 'alektor.js') };
  // A native banner has no persistent-card guarantee, even when UIA sees it.
  if (target.sensor) {
    trace('direct card');
    return fallback(env, trace);
  }
  trace('toast request');
  // A separate watchdog covers WinRT exceptions, silent suppression, a
  // hung UI Automation provider, or a worker dying before returning status.
  let status;
  try {
    status = await invoke(windowsShell(), powershell('toast', 'Show'), { env, timeout: 4500, trace });
  } catch (e) { trace('toast error ' + (e.code || e.name)); }
  if (status === 'banner-visible') return trace('banner confirmed');
  if (!fs.existsSync(env.ALEKTOR_TARGET_FILE)) return trace('already activated');
  if (disabled(channel)) return trace('muted before card');
  trace('banner unconfirmed, starting independent card');
  return fallback(env, trace);
}

async function showPopup({ title, message, target, channel, deliveryId }) {
  if (disabled(channel)) return;
  if (process.platform === 'win32') {
    return windowsPopup({ title, message, target, channel, deliveryId });
  } else if (process.platform === 'darwin') {
    const args = ['-title', title, '-message', message, '-group', crypto.randomUUID()];
    // Route clicks through the same foreground check as the native fallback.
    // The command contains only local executable paths and a random token.
    const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
    args.push('-execute', [process.execPath, path.join(__dirname, 'alektor.js'), '_open', saveActivation(target)].map(quote).join(' '));
    if (await run('terminal-notifier', args) !== null) return;
    const clicked = await run('osascript', ['-l', 'JavaScript', path.join(__dirname, 'notification.jxa'), title, message], { timeout: 65000 });
    if (clicked === 'open') await focus(target);
    if (clicked === null) await run('osascript', ['-e', 'on run a\ndisplay notification (item 2 of a) with title (item 1 of a)\nend run', '--', title, message]);
  } else {
    const args = ['--app-name=Alektor', '--', title, message];
    const action = await run('notify-send', ['--wait', '--action=default=Open', '--action=open=Open', ...args], { timeout: 0 });
    if (action === null && await run('notify-send', args) === null) {
      reporting.report('AlertDeliveryError');
      reportFailure('Linux notification service unavailable.');
    }
    if (action === 'open' || action === 'default') await focus(target);
  }
}

function shortcut(command, mac) {
  if (mac) {
    const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
    return '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(script) + ' ' + command + '\n';
  }
  const quote = value => '"' + value.replace(/(["`$\\])/g, '\\\\$1').replace(/%/g, '%%') + '"';
  return '[Desktop Entry]\nType=Application\nName=Alektor ' + shortcutName(command) +
    '\nIcon=preferences-desktop-notification\nTerminal=false\nExec=' + quote(process.execPath) + ' ' + quote(script) + ' ' + command + '\n';
}
function shortcutName(command) {
  const [action, channel] = command.split(' ');
  return (channel ? channel[0].toUpperCase() + channel.slice(1) + ' ' : '') + action.toUpperCase();
}
function desktopInstall(install) {
  const marker = path.join(home, 'desktop-installed');
  if (!install && !fs.existsSync(marker)) return;
  if (install) fs.writeFileSync(marker, '');
  if (process.platform === 'win32') {
    const r = spawnSync('powershell.exe', powershell('windows', install ? 'Install' : 'Remove', process.execPath),
      { stdio: 'inherit', windowsHide: true });
    if (r.status !== 0) throw new Error('Windows integration failed');
  } else {
    const mac = process.platform === 'darwin';
    const dir = path.join(os.homedir(), 'Desktop');
    if (install) fs.mkdirSync(dir, { recursive: true });
    for (const cmd of ['on', 'off', 'test', 'on chat', 'off chat', 'on code', 'off code']) {
      const file = path.join(dir, 'Alektor ' + shortcutName(cmd) + (mac ? '.command' : '.desktop'));
      if (install) fs.writeFileSync(file, shortcut(cmd, mac), { mode: 0o755 });
      else if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(script)) fs.unlinkSync(file);
    }
  }
  if (!install) fs.unlinkSync(marker);
}

if (require.main === module) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => data += chunk);
  process.stdin.on('end', () => showPopup(JSON.parse(data)).catch(() => {
    reporting.report('AlertDeliveryError');
    reportFailure('Desktop notification failed.');
  }));
}

module.exports = { desktopRoute, windowsPopup, cardCommand, launchCard, playSound, buildBeepWav, desktopPopup, desktopInstall, activate, focus, saveActivation, showPopup, shortcut };
