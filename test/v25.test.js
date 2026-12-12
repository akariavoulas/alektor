'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { workerEnv, drainWorkers, removeHome } = require('./workers.cjs');
const { target, safeLink, webLink, alertBody } = require('../bin/alerts.cjs');
const { desktopRoute } = require('../bin/desktop');
const root = path.join(__dirname, '..');
const id = 'de629486-7ce8-470e-b121-17548d183456';
const chat = 'https://claude.ai/chat/' + id;
const desktopChat = 'claude://claude.ai/chat/' + id;
const code = 'claude://code/session_example';
const mobile = dest => alertBody({}, { event: 'done', target: dest }).click;

test('Claude chat without an ID opens the app, while exact chat links stay platform specific', () => {
  const unknown = target({}, 'claude-chat', {}, true);
  assert.equal(mobile(unknown), 'claude://');
  assert.deepEqual(desktopRoute(unknown), { native: 'claude://claude.ai/recents', browser: 'https://claude.ai/recents' });
  for (const data of [{ url: chat }, { url: desktopChat }, { conversation_id: id }, { chatId: id }, { conversation: { id } }]) {
    const dest = target(data, 'Claude Desktop', {}, true);
    assert.equal(mobile(dest), chat);
    assert.deepEqual(desktopRoute(dest), { native: desktopChat, browser: chat });
  }
  assert.equal(mobile(target({ conversation_id: '../settings' }, 'Cowork', {}, true)), 'claude://');
  assert.equal(mobile(target({ url: 'https://claude.ai/recents' }, 'claude-chat', {})), 'claude://');
});

test('Claude Code uses the remote session in the app on both platforms and keeps local IDs private', () => {
  for (const [data, env] of [
    [{ session_id: 'session_example' }, {}], [{ sessionUrl: 'https://claude.ai/code/session_example' }, {}],
    [{ url: code }, {}], [{}, { CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_example' }],
  ]) {
    const dest = target(data, 'claude', env);
    assert.equal(mobile(dest), code);
    assert.deepEqual(desktopRoute(dest), { native: code, browser: 'https://claude.ai/code/session_example' });
  }
  assert.equal(target({ url: 'https://claude.ai/code/session_example' }, 'Claude Desktop', {}, true).desktopUrl, code);
  const local = target({ session_id: id }, 'claude', {});
  assert.equal(mobile(local), 'claude://code');
  assert.equal(local.desktopUrl, 'claude://code');
  assert.equal(mobile(target({ url: 'https://claude.ai.example.org/code/session_abc' }, 'claude', {})),
    'https://claude.ai.example.org/code/session_abc');
});

test('only vetted Claude app routes cross the phone boundary, never editor or local Codex links', () => {
  for (const uri of ['claude://', 'claude://code', code]) {
    assert.equal(safeLink(uri), uri);
    assert.equal(webLink(uri), uri);
    assert.deepEqual(alertBody({}, { target: { url: uri } }).actions, [{ action: 'view', label: 'Open', url: uri }]);
  }
  for (const uri of ['claude:open', 'claude://code/../code', 'claude://code/%2f', 'claude://code/session_a?arg=cmd',
    'claude://claude.ai/chat/x#more', 'claude://claude.ai/other', 'claude://code@evil', 'claude://claude.ai.evil/chat/x',
    'claude://chat/a', 'claude://code/a\r\nX-Header: value', 'javascript:1', 'file:///path', 'data:text/plain,x',
    'ntfy://topic', 'https://ntfy.sh/topic', 'https://m.ntfy.sh/topic', 'chatgpt://unknown', 'codex://threads/new']) {
    assert.equal(safeLink(uri), undefined, uri);
    assert.equal(webLink(uri), undefined, uri);
  }
  for (const uri of ['codex://threads/' + id, 'vscode://file/home/user', 'iterm2://session/local']) {
    assert.equal(safeLink(uri), uri);
    assert.equal(webLink(uri), undefined);
  }
});

test('Codex uses a native thread on desktop and a supplied URL or official web home on mobile', () => {
  const link = 'https://chatgpt.com/codex/tasks/task_test';
  const dest = target({ thread_id: id, task_url: link }, 'codex', {});
  assert.deepEqual(desktopRoute(dest), { native: 'codex://threads/' + id, browser: link });
  assert.equal(mobile(dest), link);
  const project = target({ cwd: '/home/project', url: link }, 'VS Code', {});
  assert.equal(project.desktopUrl, 'vscode://file/home/project/');
  assert.equal(mobile(project), link);
  const gpt = target({}, 'ChatGPT', {}, true);
  assert.equal(gpt.app, 'ChatGPT');
  assert.equal(mobile(gpt), 'https://chatgpt.com/codex');
});

test('editor targets exclude home directories and roots, including supplied and stale VS Code URIs', () => {
  const env = { USERPROFILE: 'C:\\Users\\MaestroDev', HOME: '/home/user', HOMEDRIVE: 'D:', HOMEPATH: '\\Users\\Owner', VSCODE_PID: '44' };
  for (const cwd of ['c:\\USERS\\MaestroDev\\', 'D:/Users/Owner', 'C:/Users/MaestroDev/repo/..', 'C:\\',
    'D:/', '/', '/home/user/', '/home/user/src/..', '\\\\server\\share', 'C:', './', 'C:/../']) {
    const dest = target({ cwd, terminal_pid: 30 }, 'claude', env);
    assert.equal(dest.app, 'Code');
    assert.equal(dest.pid, 44);
    assert.equal(dest.windowTitle, undefined, cwd);
    assert.equal(dest.projectDir, undefined, cwd);
    assert.equal(desktopRoute(dest).native, undefined, cwd);
    assert.doesNotMatch(dest.desktopUrl, /vscode|file:/);
  }
  for (const vscode_uri of ['vscode://file/C:/Users/%4DaestroDev/', 'vscode-insiders://file/D:/',
    'vscode://file/home/user/', 'vscode://file/C:/', 'vscode://file/%ZZ']) {
    const dest = target({ vscode_uri }, 'claude', env);
    assert.doesNotMatch(dest.desktopUrl, /vscode|file:/);
    assert.equal(desktopRoute({ app: 'Code', desktopUrl: vscode_uri }).native, undefined);
  }
});

test('editor and phone targets remain separate during a Remote Control session', () => {
  for (const [client, app] of [['vscode', 'Code'], ['vscode-insiders', 'Code - Insiders'], ['Cursor', 'Cursor'], ['Windsurf', 'Windsurf']]) {
    const dest = target({ client, cwd: 'C:\\Projects\\My work', session_url: 'claude://code' }, 'claude',
      { VSCODE_PID: '42', CLAUDE_CODE_BRIDGE_SESSION_ID: 'session_example' });
    assert.equal(dest.app, app);
    assert.equal(dest.projectDir, 'C:/Projects/My work');
    assert.equal(desktopRoute(dest).native, undefined);
    assert.equal(mobile(dest), code);
    assert.doesNotMatch(JSON.stringify(alertBody({}, { target: dest })), /Projects|My work/);
  }
  for (const session_id of ['session_', 'session_bad/command', 'session_x?arg', ['session_x'], 'session_' + 'a'.repeat(153)]) {
    assert.equal(mobile(target({ session_id }, 'claude', {})), 'claude://code');
  }
  assert.equal(mobile(target({ session_id: 'cse_example' }, 'claude', {})), code);
  assert.equal(mobile(target({ session_id: 'session_example' }, 'Claude Desktop', {}, true)), 'claude://');
  assert.equal(target({ cwd: '/home/project', url: 'vscode://file/home/project' }, 'Cursor', {}, true).projectDir, undefined);
});

test('Windows uses reminder XML and an untimed card unless the actual source is in front', {
  skip: process.platform !== 'win32' && !process.env.ALEKTOR_TEST_PWSH,
}, t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor persistence '));
  t.after(() => removeHome(home));
  const exe = process.env.ALEKTOR_TEST_PWSH || path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const output = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'persistence.ps1'), path.join(root, 'bin')], { timeout: 20000, encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.match(output, /Windows persistence passed/);
  const script = fs.readFileSync(path.join(root, 'bin/toast.ps1'), 'utf8');
  assert.match(script, /\$Shell\.Popup\(\$Data\.message, \$Seconds,/);
  assert.match(script, /Show-AlektorCard \$Data \$Seconds/);
  assert.match(script, /\$Dismiss\.Add_Click\(.*\$Form\.Close\(\)/);
  assert.match(script, /\$Snapshot\.foregroundSeconds/);
});

test('macOS and Linux clicks launch a native route or installed editor before considering a browser', {
  skip: process.platform !== 'linux',
}, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor native '));
  try {
    const log = path.join(home, 'calls');
    for (const cmd of ['open', 'xdg-open', 'gtk-launch', 'xdg-mime']) {
      fs.writeFileSync(path.join(home, cmd), `#!/bin/sh
if [ "$1" = query ]; then [ "$INSTALLED" = yes ] && echo claude.desktop; exit 0; fi
case "$1" in https:*) ;; *) [ "$INSTALLED" = yes ] || exit 1 ;; esac
echo "$*" >> "$LOG"
`, { mode: 0o755 });
    }
    for (const osName of ['darwin', 'linux']) {
      for (const [agent, installed, expected] of [['Claude Desktop', 'yes', desktopChat],
        ['Cursor', 'yes', osName === 'darwin' ? '-a Cursor' : 'cursor'], ['Claude Desktop', 'no', chat]]) {
        const input = target({ url: chat }, agent, {}, true);
        fs.writeFileSync(log, '');
        execFileSync(process.execPath, ['-e',
          "Object.defineProperty(process,'platform',{value:process.env.OS_NAME});require('./bin/desktop').focus(JSON.parse(process.env.DEST))"],
        { cwd: root, timeout: 8000, env: { ...process.env, HOME: home, USERPROFILE: home, PATH: home, LOG: log, XDG_DATA_HOME: home, XDG_DATA_DIRS: home,
          INSTALLED: installed, OS_NAME: osName, DEST: JSON.stringify(input) } });
        assert.equal(fs.readFileSync(log, 'utf8').trim(), expected);
      }
    }
  } finally { await removeHome(home); }
});

test('a closed editor receives only an existing project, never a link or an alias of home', {
  skip: process.platform !== 'linux',
}, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor project '));
  t.after(() => removeHome(home));
  const project = path.join(home, 'Test project');
  const alias = path.join(home, 'home-alias');
  const log = path.join(home, 'calls');
  fs.mkdirSync(project);
  fs.symlinkSync(home, alias);
  for (const cmd of ['open', 'gtk-launch', 'xdg-open']) {
    fs.writeFileSync(path.join(home, cmd), '#!/bin/sh\nprintf "%s\\n" "$@" >> "$LOG"\n', { mode: 0o755 });
  }
  for (const platform of ['darwin', 'linux']) {
    for (const cwd of [project, home, alias, path.join(home, 'missing'), log]) {
      fs.writeFileSync(log, '');
      const dest = target({ cwd, client: 'vscode' }, 'claude', { HOME: home });
      execFileSync(process.execPath, ['-e',
        "Object.defineProperty(process,'platform',{value:process.env.OS_NAME});require('./bin/desktop').focus(JSON.parse(process.env.DEST))"],
      { cwd: root, timeout: 8000, env: { ...process.env, HOME: home, USERPROFILE: home, PATH: home, LOG: log,
        OS_NAME: platform, DEST: JSON.stringify(dest) } });
      const args = platform === 'darwin' ? ['-a', 'Visual Studio Code'] : ['code'];
      if (cwd === project) args.push(project);
      assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), args);
    }
  }
});

test('fixture cleanup waits for a delayed detached log writer and leaves no worker marker', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor workers '));
  const child = "setTimeout(() => require('./bin/alerts.cjs').logStep('last delivery step'), 100)";
  const parent = "require('node:child_process').spawn(process.execPath, ['-e', process.env.CHILD], " +
    "{ stdio: 'ignore', windowsHide: true, detached: true }).unref()";
  try {
    execFileSync(process.execPath, ['-e', parent], {
      env: { ...process.env, ...workerEnv(home), HOME: home, USERPROFILE: home, CHILD: child }, cwd: root, timeout: 5000,
    });
    await drainWorkers(home);
    assert.match(fs.readFileSync(path.join(home, '.alektor/alektor.log'), 'utf8'), /last delivery step/);
    assert.deepEqual(fs.readdirSync(home), ['.alektor']);
  } finally { await removeHome(home); }
  assert.ok(!fs.existsSync(home));
});

test('a missing notification helper does not leave a 20-second spawn timeout alive', {
  skip: process.platform !== 'linux',
}, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Alektor missing binary '));
  try {
    execFileSync(process.execPath, ['-e',
      "require('./bin/desktop').showPopup({title:'Example',message:'test',target:{}})"],
    { cwd: root, timeout: 5000, stdio: 'pipe', env: { ...process.env, HOME: home, USERPROFILE: home,
      PATH: home, ALEKTOR_MODE: 'both' } });
    assert.match(fs.readFileSync(path.join(home, '.alektor/last-error.txt'), 'utf8'), /notification service unavailable/);
  } finally { await removeHome(home); }
});
