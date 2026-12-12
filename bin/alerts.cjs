// MIT. Also copied verbatim into .claude/ by project-hooks. Keep this file
// standalone: a remote checkout has Node but no Alektor installation or topic.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const home = path.join(os.homedir(), '.alektor');
const sessions = path.join(home, 'sessions');
const offFile = path.join(home, 'off');

const muted = { chat: path.join(home, 'off-chat'), code: path.join(home, 'off-code') };

function disabled(channel) {
  if (process.env.ALEKTOR_MODE === 'off' || fs.existsSync(offFile)) return true;
  // Manual tests and direct notifications work if either switch is on.
  return channel ? fs.existsSync(muted[channel]) : Object.values(muted).every(file => fs.existsSync(file));
}

function setEnabled(enabled, channel) {
  if (channel !== undefined && !Object.hasOwn(muted, channel)) throw new Error('Choose chat or code');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (!channel) {
    // Preserve the v2 global switch, including the muted state on upgrade.
    if (!enabled) fs.writeFileSync(offFile, '');
    for (const file of Object.values(muted)) fs.rmSync(file, { force: true });
    if (enabled) fs.rmSync(offFile, { force: true });
  } else if (enabled) {
    if (fs.existsSync(offFile)) {
      fs.writeFileSync(muted[channel === 'chat' ? 'code' : 'chat'], '');
      fs.rmSync(offFile, { force: true });
    }
    fs.rmSync(muted[channel], { force: true });
  } else {
    fs.writeFileSync(muted[channel], '');
  }
}

const TEXTS = {
  en: {
    doneTitle: 'Agent finished',
    doneMsg: 'Your AI agent has finished the task.',
    approvalTitle: 'Agent needs you',
    approvalMsg: 'Your AI agent is waiting for your approval.',
    infoTitle: 'Agent message',
    testTitle: 'alektor test',
    testMsg: 'If you hear beeps / feel a vibration, it works!',
    took: 'took',
  },
  el: {
    doneTitle: 'Ο agent τελείωσε',
    doneMsg: 'Ο AI agent ολοκλήρωσε την εργασία.',
    approvalTitle: 'Ο agent σε χρειάζεται',
    approvalMsg: 'Ο AI agent περιμένει την έγκρισή σου.',
    infoTitle: 'Μήνυμα από τον agent',
    testTitle: 'Δοκιμή alektor',
    testMsg: 'Αν άκουσες χτύπους / ένιωσες δόνηση, δουλεύει!',
    took: 'διάρκεια',
  },
};
function t(cfg) {
  return TEXTS[cfg.language] || TEXTS.en;
}
function formatDuration(sec, cfg) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts = [];
  if (h) parts.push(h + 'h');
  if (m) parts.push(m + 'm');
  if (!h && s) parts.push(s + 's');
  return `${t(cfg).took} ${parts.join(' ') || '0s'}`;
}

// Desktop-only links never go to ntfy. Only accept documented read/open
// routes, not arbitrary OS protocols or editor command/install endpoints.
const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const threadId = new RegExp('^' + uuid + '$');
const codexLink = new RegExp('^codex://threads/' + uuid + '$');
function safeLink(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x1f\x7f\\]/.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return;
    if (url.protocol === 'https:' || codexLink.test(value)) return url.href;
    if (/^vscode(-insiders)?:$/.test(url.protocol) && url.host === 'file' && /^\/[^/]/.test(url.pathname)) return url.href;
    if (url.protocol === 'iterm2:' && url.host === 'session') return url.href;
  } catch {}
}

function webLink(value) {
  const url = safeLink(value);
  return url?.startsWith('https:') ? url : undefined;
}
const destinations = {
  chat: ['Claude', 'https://claude.ai/'],
  claude: ['Claude', 'https://claude.ai/code'],
  codex: ['Codex', 'https://chatgpt.com/codex'],
  gemini: ['Terminal', 'https://gemini.google.com/app'],
  cursor: ['Cursor', 'https://cursor.com/agents'],
  windsurf: ['Windsurf', 'https://windsurf.com/'],
  copilot: ['Code', 'https://github.com/copilot'],
  vscode: ['Code', 'https://vscode.dev/'],
  grok: ['Terminal', 'https://grok.com/'],
  qwen: ['Terminal', 'https://chat.qwen.ai/'],
  kiro: ['Kiro', 'https://kiro.dev/'],
  zed: ['Zed', 'https://zed.dev/'],
  antigravity: ['Antigravity', 'https://antigravity.google/'],
  lmstudio: ['LM Studio', 'https://lmstudio.ai/'],
  amazonq: ['Terminal', 'https://aws.amazon.com/q/'],
};

function source(agent, mcp) {
  const name = String(agent).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (name.includes('claude') || name.includes('cowork')) {
    return name.includes('claudecode') || (!mcp && name === 'claude') ? 'claude' : 'chat';
  }
  if (/cline|roocode|kilocode|vscodium/.test(name)) return 'vscode';
  return Object.keys(destinations).find(key => key !== 'chat' && name.includes(key));
}

function projectLink(dir, insiders) {
  if (!dir || !/^(?:[A-Za-z]:\/|\/)[^/]/.test(dir) || /[\x00-\x1f]/.test(dir)) return;
  try {
    const encoded = dir.replace(/^\//, '').split('/').map(part => encodeURIComponent(part)).join('/').replace(/^([a-z])%3A/i, '$1:');
    return safeLink((insiders ? 'vscode-insiders' : 'vscode') + '://file/' + encoded + '/');
  } catch { return; }
}

function target(input = {}, agent = '', env = process.env, mcp = false) {
  const host = source(agent, mcp) || source(input.client || input.agent || '', mcp);
  const links = [
    input.session_url, input.sessionUrl, input['session-url'], input.task_url, input.taskUrl, input['task-url'],
    input.thread_url, input.threadUrl, input['thread-url'], input.chat_url, input.chatUrl, input.conversation_url,
    input.session?.url, input.thread?.url, input.task?.url, input.chat?.url, input.conversation?.url,
    input.url, env.ALEKTOR_URL,
  ];
  if ((!agent && !host) || host === 'claude') {
    links.push(env.CLAUDE_CODE_SESSION_URL, env.CLAUDE_SESSION_URL, env.CLAUDE_CODE_REMOTE_SESSION_URL);
    const id = env.CLAUDE_CODE_BRIDGE_SESSION_ID || env.CLAUDE_CODE_REMOTE_SESSION_ID || input.session_id;
    if (/^(session|cse)_[A-Za-z0-9_-]+$/.test(id)) links.push('https://claude.ai/code/' + id.replace(/^cse_/, 'session_'));
  }
  if ((!agent && !host) || host === 'codex') links.push(env.CODEX_TASK_URL, env.CODEX_THREAD_URL, env.CODEX_SESSION_URL);
  const valid = links.map(safeLink).filter(Boolean);
  const url = valid.find(s => s.startsWith('https:'));
  let local = [input.desktop_url, input.vscode_uri, input.vscode_url, input.terminal_uri, input.terminal_url,
    input.terminal_session_url, env.VSCODE_URI, env.VSCODE_URL, env.TERMINAL_SESSION_URL, env.TERMINAL_URI]
    .map(safeLink).find(Boolean) || valid.find(s => !s.startsWith('https:'));
  // Codex PermissionRequest calls this session_id. Legacy notify calls it thread-id.
  const id = input['thread-id'] || input.thread_id || input.threadId || input.thread?.id
    || (agent === 'codex-hook' && input.session_id) || env.CODEX_THREAD_ID;
  if (!local && !url && host === 'codex' && typeof id === 'string' && threadId.test(id)) local = 'codex://threads/' + id;
  const pid = Number(input.window_pid || input.terminal_pid || input.vscode_pid || env.VSCODE_PID || env.ALEKTOR_WINDOW_PID || process.ppid);
  const cwd = input.cwd || input.project_dir || input.workspace_folder || input.workspace?.path || env.CLAUDE_PROJECT_DIR;
  const project = typeof cwd === 'string' ? cwd.replace(/\\/g, '/').replace(/\/+$/, '') : '';
  const title = input.window_title || input.terminal_title || env.ALEKTOR_WINDOW_TITLE || project.split('/').pop();
  const client = String(input.client || agent).toLowerCase();
  const editor = local?.startsWith('vscode') || env.VSCODE_PID || env.TERM_PROGRAM === 'vscode' || /vs[ -]?code/.test(client);
  const [nativeApp, homeUrl] = destinations[host] || ['Terminal'];
  const app = /cursor/.test(client) ? 'Cursor' : /windsurf/.test(client) ? 'Windsurf'
    : editor ? (/insiders/.test(client) || local?.startsWith('vscode-insiders:') ? 'Code - Insiders' : 'Code')
      : env.WT_SESSION ? 'WindowsTerminal' : env.TERM_PROGRAM === 'iTerm.app' ? 'iTerm2'
        : env.TERM_PROGRAM || /copilot[ -]?cli/.test(client) ? 'Terminal' : nativeApp;
  const folder = !local && !url && ['Code', 'Code - Insiders'].includes(app) ? projectLink(project, app !== 'Code') : undefined;
  const result = { url, desktopUrl: local || url || folder, app, pid: Number.isSafeInteger(pid) && pid > 0 ? pid : undefined,
    windowTitle: typeof title === 'string' && title ? title.slice(0, 200) : undefined };
  if (!url) result.homeUrl = homeUrl || webLink(env.ALEKTOR_HOME_URL) || webLink(input.home_url);
  if (folder) result.projectLink = true;
  return result;
}

function alertBody(cfg, p) {
  const tx = t(cfg);
  const event = ['done', 'approval'].includes(p.event) ? p.event : 'info';
  const title = p.title || (event === 'done' ? tx.doneTitle : event === 'approval' ? tx.approvalTitle : tx.infoTitle);
  let message = String(p.message || (event === 'done' ? tx.doneMsg : event === 'approval' ? tx.approvalMsg : tx.infoTitle));
  if (message.length > 300) message = message.slice(0, 297) + '...';
  if (p.seconds > 0) message += ' (' + formatDuration(p.seconds, cfg) + ')';
  const priority = event === 'approval' ? 5 : 4;
  const tags = event === 'approval' ? ['warning', 'raising_hand'] : event === 'done' ? ['white_check_mark'] : ['bell'];
  const body = { topic: cfg.topic, title, message, priority, tags };
  const click = webLink(p.target?.url) || webLink(p.target?.homeUrl);
  if (click) {
    body.click = click;
    body.actions = [{ action: 'view', label: 'Open', url: click }];
  }
  return body;
}

const timeoutMs = 1500;
// Node 18's fetch ignores HTTPS_PROXY. In hosted environments let the system
// curl client use its configured proxy and CA store. Never put the topic in argv.
function proxyPost(server, body) {
  return new Promise((resolve, reject) => {
    const args = ['-q', '-sS', '--max-time', String(timeoutMs / 1000), '--output', os.devNull,
      '--write-out', '%{http_code}', '-H', 'Content-Type: application/json'];
    if (body.click) args.push('-H', 'X-Click: ' + body.click, '-H', 'Click: ' + body.click);
    const child = spawn('curl', [...args, '--data-binary', '@-', '--', server], { timeout: timeoutMs + 250 });
    let status = '', error = '';
    child.stdout.on('data', c => status += c);
    child.stderr.on('data', c => error += c);
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(body));
    child.on('error', reject);
    child.on('close', code => {
      if (/\b403\b/.test(error)) resolve(403);
      else if (code) reject(new Error('proxy connection failed'));
      else resolve(Number(status));
    });
  });
}

async function post(server, body, cloud) {
  if (cloud && (process.env.HTTPS_PROXY || process.env.https_proxy)) return proxyPost(server, body);
  const headers = { 'Content-Type': 'application/json' };
  if (body.click) headers['X-Click'] = headers.Click = body.click;
  const res = await fetch(server, {
    method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  });
  await res.body?.cancel();
  return res.status;
}

async function sendPush(cfg, body, channel) {
  if (!cfg.topic) return { ok: false, error: 'Set ALEKTOR_TOPIC in the cloud environment or run alektor setup locally' };
  let server;
  try {
    server = new URL(cfg.ntfyServer);
    if (server.username || server.password || !(cfg.cloud ? ['https:'] : ['https:', 'http:']).includes(server.protocol)) throw new Error();
  } catch {
    return { ok: false, error: 'Invalid ntfy server. Use an HTTPS URL without credentials.' };
  }
  let status;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (disabled(channel)) return null;
    try {
      status = await post(server.href.replace(/\/+$/, ''), body, cfg.cloud);
      if (status >= 200 && status < 300) return { ok: true };
      if (status < 500 && status !== 408) break;
    } catch { status = 0; }
  }
  return { ok: false, error: server.host + (status ? ' HTTP ' + status : ' unreachable or timed out') +
    '. Check network blocks, proxy and server permissions. Allow HTTPS to ' + server.hostname +
    ' or set ALEKTOR_SERVER to a reachable ntfy server.' };
}

function repeatCount(cfg, p) {
  return p.event === 'approval' ? Math.min(11, Math.max(1, Math.round(Number(cfg.approvalRepeat) || 1))) : 1;
}

// Timers start together. Sound duration and the first HTTP response cannot
// shift the next scheduled alert.
async function pushSeries(cfg, p, body, start = 0) {
  const gap = Math.max(1, Number(cfg.repeatGapSeconds) || 1) * 1000;
  const count = repeatCount(cfg, p);
  const results = await Promise.all(Array.from({ length: count - start }, async (_, index) => {
    const delay = (index + start) * gap - (Date.now() - (p.sentAt || Date.now()));
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    return sendPush(cfg, body, p.channel);
  }));
  return results.find(r => r && !r.ok) || results[0];
}

function sessionFile(id, suffix = '.json') {
  return path.join(sessions, String(id || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180) + suffix);
}
function markStart(id) {
  fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
  fs.writeFileSync(sessionFile(id), JSON.stringify({ start: Date.now() }));
  try {
    for (const f of fs.readdirSync(sessions)) {
      const file = path.join(sessions, f);
      if (Date.now() - fs.statSync(file).mtimeMs > 3 * 86400000) fs.unlinkSync(file);
    }
  } catch {}
}
function elapsedSeconds(id) {
  try {
    return (Date.now() - JSON.parse(fs.readFileSync(sessionFile(id), 'utf8')).start) / 1000;
  } catch { return null; }
}

const claudeEvents = ['UserPromptSubmit', 'PermissionRequest', 'Notification', 'Stop', 'SubagentStart', 'SubagentStop'];
function claudeEvent(input, cfg) {
  const ev = input.hook_event_name;
  const sub = ev === 'SubagentStart' || ev === 'SubagentStop';
  const id = sub ? input.session_id + '-' + input.agent_id : input.session_id;
  const pending = sessionFile(input.session_id, '.permission');
  if (ev === 'UserPromptSubmit' || ev === 'Stop') fs.rmSync(pending, { force: true });
  if (ev === 'UserPromptSubmit' || ev === 'SubagentStart') return markStart(id);
  if (ev === 'PermissionRequest') {
    // Claude may also emit a delayed permission_prompt for the same request.
    fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
    fs.writeFileSync(pending, '');
    return { event: 'approval' };
  }
  if (ev === 'Notification') {
    const type = input.notification_type;
    if (type === 'permission_prompt' || type === 'agent_needs_input') {
      // Expire the marker if a prompt was already answered (no delayed
      // Notification). Later network prompts may have no PermissionRequest.
      const last = fs.statSync(pending, { throwIfNoEntry: false });
      if (last && Date.now() - last.mtimeMs < 30000) {
        fs.rmSync(pending, { force: true });
        return;
      }
    }
    // agent_completed mirrors Stop in agent view. A delayed idle_prompt is
    // not a new task. Keep legacy notifications that have no type field.
    if (type && !['permission_prompt', 'agent_needs_input', 'elicitation_dialog', 'elicitation_url_dialog'].includes(type)) return;
    return { event: 'approval', message: input.message };
  }
  if (ev === 'Stop' || ev === 'SubagentStop') {
    const seconds = elapsedSeconds(id);
    if (seconds !== null && cfg.minSeconds > 0 && seconds < cfg.minSeconds) return;
    return { event: 'done', seconds, title: sub ? (input.agent_type || 'Subagent') + ' · ' + t(cfg).doneTitle : undefined };
  }
}

function reportFailure(message) {
  console.error('alektor:', message);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(home, 'last-error.txt'), new Date().toISOString() + ' ' + message + '\n', { mode: 0o600 });
}

async function cloudHook(test = false) {
  const env = process.env;
  if (disabled('code')) {
    if (test) console.log('Alektor OFF');
    return;
  }
  if (!test && env.CLAUDE_CODE_REMOTE !== 'true' && env.ALEKTOR_CLOUD !== '1') return;
  const cfg = {
    topic: env.ALEKTOR_TOPIC, ntfyServer: env.ALEKTOR_SERVER || 'https://ntfy.sh', cloud: true,
    language: env.ALEKTOR_LANG, minSeconds: Number(env.ALEKTOR_MIN_SECONDS), approvalRepeat: env.ALEKTOR_REPEAT || 2,
    repeatGapSeconds: env.ALEKTOR_REPEAT_GAP || 1,
  };
  let input = {};
  if (!test) {
    let data = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) data += chunk;
    input = JSON.parse(data || '{}');
  }
  const p = test ? { event: 'info', title: t(cfg).testTitle, message: t(cfg).testMsg } : claudeEvent(input, cfg);
  if (!p) return;
  p.channel = 'code';
  p.target = target(input, 'claude');
  const r = await pushSeries(cfg, p, alertBody(cfg, p));
  if (r && !r.ok) {
    reportFailure(r.error);
    if (test) process.exitCode = 1;
  } else if (test) console.log('phone: sent');
}

if (require.main === module) {
  const test = process.argv[2] === '--test';
  cloudHook(test).catch(e => {
    console.error('alektor: cloud hook failed', e.code || 'invalid hook input');
    if (test) process.exitCode = 1;
  });
}
module.exports = { home, TEXTS, t, disabled, setEnabled, safeLink, target, alertBody, sendPush,
  pushSeries, repeatCount, claudeEvent, claudeEvents, reportFailure, cloudHook };
