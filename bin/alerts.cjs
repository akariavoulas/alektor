// MIT. Also copied verbatim into .claude/ by project-hooks. Keep this file
// standalone: a remote checkout has Node but no Alektor installation or topic.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const home = path.join(os.homedir(), '.alektor');
const sessions = path.join(home, 'sessions');
const offFile = path.join(home, 'off');

// Log controlled status codes, never an alert, link, topic or activation token.
function logStep(step, id = '-') {
  if (id === 'sensor') {
    // Sensor events never log a destination, command, path or free-form exception.
    if (!/^(?:event [A-Za-z0-9 ]{1,48} (?:done|approval)|sound (?:start|disabled|played|fallback bell|error [A-Z_]+)|phone (?:disabled|muted|attempt [1-4] Click=[a-z][a-z0-9+.-]{0,20}(?: (?:code-list|code-session|app|conversation))?(?: bark)?|HTTP [0-9]{3}|error (?:no topic|invalid server|[A-Za-z_]+))|desktop (?:disabled|dispatch win32|activation|direct card|card process (?:launched|error [A-Z_]+|exit [0-9]+)|error [A-Za-z_]+))$/.test(step)) return;
  }
  try {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const file = path.join(home, 'alektor.log');
    if (fs.statSync(file, { throwIfNoEntry: false })?.size >= 1024 * 1024) fs.renameSync(file, file + '.1');
    fs.appendFileSync(file, new Date().toISOString() + ' [' + id + '] ' + step + '\n', { mode: 0o600 });
  } catch { /* Logging must never prevent an alert. */ }
}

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
// Match the original string before URL normalization. No commands, query
// parameters, encoded separators, dot segments, credentials or extra paths.
const claudeMobile = /^claude:\/\/(?:code(?:\/[A-Za-z0-9_-]{1,160})?)?$/;
const claudeDesktop = /^claude:\/\/claude\.ai\/(?:recents|chat\/[A-Za-z0-9_-]{1,160})$/;
function safeLink(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x1f\x7f\\]/.test(value)) return;
  if (claudeMobile.test(value) || claudeDesktop.test(value)) return value;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return;
    if (url.protocol === 'https:' && !/(^|\.)ntfy\.sh\.?$/i.test(url.hostname)) return url.href;
    if (codexLink.test(value)) return url.href;
    if (/^vscode(-insiders)?:$/.test(url.protocol) && url.host === 'file' && /^\/[^/]/.test(url.pathname)) return url.href;
    if (url.protocol === 'iterm2:' && url.host === 'session') return url.href;
  } catch {}
}

// Only mobile routes belong in ntfy. A desktop chat URI has an HTTPS
// equivalent, but no documented Claude mobile scheme for a specific chat.
function webLink(value) {
  const url = safeLink(value);
  if (!url) return;
  if (claudeMobile.test(url)) return url;
  if (claudeDesktop.test(url)) return url === 'claude://claude.ai/recents' ? 'claude://' : url.replace('claude:', 'https:');
  if (!url.startsWith('https:')) return;
  const parsed = new URL(url);
  if (parsed.origin === 'https://claude.ai') {
    const code = /^\/code(?:\/([A-Za-z0-9_-]{1,160}))?\/?$/.exec(parsed.pathname);
    if (code) return 'claude://code' + (code[1] ? '/' + code[1] : '');
    if (/^\/(recents\/?)?$/.test(parsed.pathname)) return 'claude://';
  }
  return url;
}

function desktopChat(link) {
  if (!link || link === 'claude://') return 'claude://claude.ai/recents';
  if (!link.startsWith('https:')) return link;
  const parsed = new URL(link);
  if (parsed.origin !== 'https://claude.ai') return link;
  const code = webLink(link);
  if (code?.startsWith('claude://code')) return code;
  const chat = /^\/chat\/([A-Za-z0-9_-]{1,160})\/?$/.exec(parsed.pathname);
  if (chat) return 'claude://claude.ai/chat/' + chat[1];
  return /^\/(recents\/?)?$/.test(parsed.pathname) ? 'claude://claude.ai/recents' : link;
}

const defaultHome = 'https://github.com/akariavoulas/alektor';
const destinations = {
  chat: ['Claude', 'https://claude.ai/recents'],
  claude: ['Claude', 'https://claude.ai/code'],
  codex: ['Codex', 'https://chatgpt.com/codex'],
  gemini: ['Terminal', 'https://gemini.google.com/app'],
  cursor: ['Cursor', 'https://cursor.com/'],
  windsurf: ['Windsurf', 'https://windsurf.com/'],
  copilot: ['Code', 'https://github.com/copilot'],
  vscode: ['Code', 'https://code.visualstudio.com/'],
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
  if (name.includes('chatgpt')) return 'codex';
  if (/cline|roocode|kilocode|vscodium|vscode|visualstudiocode/.test(name)) return 'vscode';
  return Object.keys(destinations).find(key => key !== 'chat' && name.includes(key));
}

const editors = new Set(['Code', 'Code - Insiders', 'Cursor', 'Windsurf']);
function projectFolder(value, env = process.env) {
  if (typeof value !== 'string' || /[\x00-\x1f"]/.test(value)) return;
  const normalize = s => path.posix.normalize(s.replace(/\\/g, '/')).replace(/\/+$/, '');
  const dir = value.replace(/\\/g, '/');
  const windows = /^[a-z]:\//i.test(dir);
  if (windows ? /[:*?<>|]|[. ](?:\/|$)/.test(dir.slice(2)) : !/^\/[^/]/.test(dir)) return;
  const project = normalize(dir);
  if (!project || /^[a-z]:$/i.test(project)) return;
  const homes = [env.USERPROFILE, env.HOME, os.homedir(), env.HOMEDRIVE && env.HOMEPATH && env.HOMEDRIVE + env.HOMEPATH];
  if (homes.some(h => h && normalize(h).toLowerCase() === project.toLowerCase())) return;
  return project;
}

function editorPath(link, env) {
  try {
    const url = new URL(link);
    if (url.search || url.hash) return;
    const dir = decodeURIComponent(url.pathname).replace(/^\/([a-z]:)/i, '$1');
    return projectFolder(dir, env);
  } catch { return; }
}

function projectLink(dir, insiders) {
  if (!dir) return;
  try {
    const encoded = dir.replace(/^\//, '').split('/').map(part => encodeURIComponent(part)).join('/').replace(/^([a-z])%3A/i, '$1:');
    return safeLink((insiders ? 'vscode-insiders' : 'vscode') + '://file/' + encoded + '/');
  } catch { return; }
}

// A local hook's session_id is usually a private UUID. Only Remote Control
// and cloud IDs identify sessions that the mobile Code tab can actually open.
function claudeCodeSession(input, env) {
  for (const candidate of [env.CLAUDE_CODE_BRIDGE_SESSION_ID, env.CLAUDE_CODE_REMOTE_SESSION_ID, input.session_id]) {
    if (typeof candidate !== 'string') continue;
    const id = candidate.trim().replace(/^cse_/, 'session_');
    if (id.length <= 160 && /^session_[A-Za-z0-9_-]+$/.test(id)) return 'https://claude.ai/code/' + id;
  }
}

function target(input = {}, agent = '', env = process.env, mcp = false) {
  const host = source(agent, mcp) || source(input.client || input.agent || '', mcp);
  const links = [
    input.session_url, input.sessionUrl, input['session-url'], input.task_url, input.taskUrl, input['task-url'],
    input.thread_url, input.threadUrl, input['thread-url'], input.chat_url, input.chatUrl, input.conversation_url, input.conversationUrl,
    input.session?.url, input.thread?.url, input.task?.url, input.chat?.url, input.conversation?.url,
    input.url,
  ];
  if (host === 'chat') {
    const conversation = input.conversation_id || input.conversationId || input.chat_id || input.chatId || input.conversation?.id || input.chat?.id;
    if (typeof conversation === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(conversation)) {
      links.push('https://claude.ai/chat/' + conversation);
    }
  }
  const claudeCode = (!agent && !host) || host === 'claude';
  if (claudeCode) links.push(claudeCodeSession(input, env));
  links.push(env.ALEKTOR_URL);
  if (claudeCode) {
    links.push(env.CLAUDE_CODE_SESSION_URL, env.CLAUDE_SESSION_URL, env.CLAUDE_CODE_REMOTE_SESSION_URL);
  }
  if ((!agent && !host) || host === 'codex') links.push(env.CODEX_TASK_URL, env.CODEX_THREAD_URL, env.CODEX_SESSION_URL);
  const valid = links.map(safeLink).filter(Boolean);
  // A generic Code tab or an agent home must not mask an exact session.
  const session = claudeCode && valid.find(link => /^claude:\/\/code\/(?:session|cse)_/.test(webLink(link)));
  const url = session || valid.find(webLink);
  // Desktop Chat may inherit environment variables from the terminal that
  // launched it. An unrelated editor must not override its conversation.
  const inherited = host === 'chat' ? [] : [env.VSCODE_URI, env.VSCODE_URL, env.TERMINAL_SESSION_URL, env.TERMINAL_URI];
  let local = [input.desktop_url, input.vscode_uri, input.vscode_url, input.terminal_uri, input.terminal_url,
    input.terminal_session_url, ...inherited]
    .map(safeLink).find(Boolean) || valid.find(s => !webLink(s));
  // Codex PermissionRequest calls this session_id. Legacy notify calls it thread-id.
  const id = input['thread-id'] || input.thread_id || input.threadId || input.thread?.id
    || (agent === 'codex-hook' && input.session_id) || env.CODEX_THREAD_ID;
  if (!local && host === 'codex' && typeof id === 'string' && threadId.test(id)) local = 'codex://threads/' + id;
  const pid = Number(input.window_pid || input.vscode_pid || (host !== 'chat' && env.VSCODE_PID) || input.terminal_pid || env.ALEKTOR_WINDOW_PID || process.ppid);
  const cwd = input.cwd || input.project_dir || input.workspace_folder || input.workspace?.path || env.CLAUDE_PROJECT_DIR;
  const project = projectFolder(cwd, env);
  const title = input.window_title || input.terminal_title || env.ALEKTOR_WINDOW_TITLE || project?.split('/').pop();
  const client = String(input.client || agent).toLowerCase();
  const editor = local?.startsWith('vscode') || input.vscode_pid || env.VSCODE_PID || env.TERM_PROGRAM === 'vscode' || /vs[ -]?code/.test(client);
  const [nativeApp, homeUrl] = destinations[host] || ['Terminal'];
  const app = host === 'chat' ? 'Claude' : /chatgpt/.test(client) ? 'ChatGPT'
    : /cursor/.test(client) || env.TERM_PROGRAM === 'cursor' ? 'Cursor'
    : /windsurf/.test(client) || env.TERM_PROGRAM === 'windsurf' ? 'Windsurf'
    : editor ? (/insiders/.test(client) || local?.startsWith('vscode-insiders:') ? 'Code - Insiders' : 'Code')
      : env.WT_SESSION ? 'WindowsTerminal' : env.TERM_PROGRAM === 'iTerm.app' ? 'iTerm2'
        : env.TERM_PROGRAM || /copilot[ -]?cli/.test(client) ? 'Terminal' : nativeApp;
  const codeEditor = app === 'Code' || app === 'Code - Insiders';
  if (local?.startsWith('vscode') && (!codeEditor || !editorPath(local, env))) local = undefined;
  const folder = !local && codeEditor ? projectLink(project, app !== 'Code') : undefined;
  const result = { url, desktopUrl: local || folder || url, app, pid: Number.isSafeInteger(pid) && pid > 0 ? pid : undefined,
    windowTitle: typeof title === 'string' && title ? title.slice(0, 200) : undefined };
  if (!url) {
    result.homeUrl = homeUrl || webLink(env.ALEKTOR_HOME_URL) || webLink(input.home_url) || defaultHome;
    // Keep local thread, editor and terminal links on the computer only.
    result.desktopUrl ||= result.homeUrl;
  }
  if (!local && host === 'chat') result.desktopUrl = desktopChat(url);
  if (!local && !folder && host === 'claude') {
    const code = webLink(url || homeUrl);
    if (code?.startsWith('claude://code')) result.desktopUrl = code;
  }
  // Only a hook's local working directory may become a folder argument.
  // Supplied links, including MCP arguments, never authorize opening a path.
  if (!mcp && project && editors.has(app)) result.projectDir = project;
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
  const destination = p.phoneTarget || p.target;
  const route = webLink(destination?.url) || destination?.homeUrl;
  const agent = p.phoneTarget?.agent;
  if (cfg.phonePlatform !== 'android' && Object.hasOwn(mobileApps, agent)) {
    // An opted-in conversation or task link is itself a universal link. The
    // same tap opens that conversation in the app, or the browser without it.
    const exact = webLink(p.phoneTarget.url);
    if (exact?.startsWith('https:') && universal.test(exact)) return withClick(body, exact);
    return mobileBody(body, mobileApps[agent], route);
  }
  return withClick(body, route);
}

// Only fixed mobile app roots. These are never desktop protocol handlers.
// ntfy cannot ask whether a custom scheme is installed or auto-retry in Safari.
// ChatGPT declares /#native, /c/* and /codex/tasks/* as iOS universal links
// (chatgpt.com/.well-known/apple-app-site-association). Unlike a custom
// scheme, iOS opens them in Safari when the app is missing. /codex is not one.
const mobileApps = {
  ChatGPT: 'https://chatgpt.com/#native', Codex: 'https://chatgpt.com/#native',
  Gemini: 'gemini-app://', Perplexity: 'perplexity-app://', Grok: 'grok://',
  'GitHub Copilot': 'github://',
};
const universal = /^https:\/\/chatgpt\.com\/(?:c|codex\/tasks)\/[\w-]{1,160}$/;
function mobileBody(body, click, route) {
  const actions = [{ action: 'view', label: 'Open', url: click }];
  const web = webLink(route);
  if (web?.startsWith('https:')) actions.push({ action: 'view', label: 'Web', url: web });
  return { ...body, click, actions };
}

function withClick(body, destination) {
  const click = webLink(destination) || defaultHome;
  return { ...body, click, actions: [{ action: 'view', label: 'Open', url: click }] };
}

// ntfy.sh reaches iPhones through one shared Firebase project, which refuses
// most alerts at set minutes of every hour (ntfy issue 2249). The free Bark app
// gets them from Apple directly. A tap opens "url": a universal link in its
// app, any other scheme through iOS.
const barkHome = 'https://api.day.app';
const barkKey = /^[A-Za-z0-9_-]{8,128}$/;
const bark = cfg => cfg.phonePlatform !== 'android' && typeof cfg.barkKey === 'string' && barkKey.test(cfg.barkKey);
// A request repeated with the same "id" replaces the alert on the iPhone and
// does not add a second one. Bark reads the id only as text.
function barkBody(cfg, body) {
  const mark = body.tags?.includes('warning') ? '⚠️ ' : body.tags?.includes('white_check_mark') ? '✅ ' : '';
  return { device_key: cfg.barkKey, title: mark + body.title, body: body.message, url: body.click, group: 'Alektor',
    level: body.priority >= 5 ? 'timeSensitive' : 'active', id: crypto.randomUUID() };
}
// The Bark app shows its key inside an example address, and its Copy button
// puts a whole curl command around that address. Take any of the three.
// Until the app has registered, that address holds the words YOUR_KEY.
function barkPairing(value) {
  const own = key => barkKey.test(key) && !/^your[_-]?key$/i.test(key);
  if (value === '' || own(value)) return { key: value };
  try {
    const url = new URL(/https:\/\/[^\s'"]+/.exec(value)?.[0] ?? value);
    const key = url.pathname.split('/')[1];
    if (url.protocol === 'https:' && !url.username && !url.password && own(key)) return { key, server: url.origin };
  } catch {}
}

// "both": an iPhone through Bark and an Android through ntfy, each with its own
// links. Without a Bark key there is one ntfy alert, with the Android links.
function phones(cfg) {
  if (cfg.phonePlatform !== 'both') return [cfg];
  const iphone = { ...cfg, phonePlatform: 'ios' }, android = { ...cfg, phonePlatform: 'android' };
  return bark(iphone) ? [iphone, android] : [android];
}
// One result for all the phones: the first failure, otherwise the first answer.
async function pushPhones(cfg, p, send) {
  const results = await Promise.all(phones(cfg).map(phone => send(phone, alertBody(phone, p))));
  return results.find(r => r && !r.ok) || results[0];
}

const timeoutMs = 1500;
// Bark's public server answers after about 1.3 seconds from Europe. Asked again
// at 1.5 seconds it handed both requests to Apple and the iPhone showed two alerts.
const barkMs = 5000;
// A background worker has nobody waiting for it. One lost packet costs a
// second, so both quick attempts can time out together. Pause, then allow longer.
const patience = [[1000, 5000], [3000, 10000]];
// Node 18's fetch ignores HTTPS_PROXY. In hosted environments let the system
// curl client use its configured proxy and CA store. Never put the topic in argv.
function proxyPost(server, body, budget) {
  return new Promise((resolve, reject) => {
    const args = ['-q', '-sS', '--max-time', String(budget / 1000), '--output', os.devNull,
      '--write-out', '%{http_code}', '-H', 'Content-Type: application/json'];
    if (body.click) args.push('-H', 'X-Click: ' + body.click, '-H', 'Click: ' + body.click);
    const child = spawn('curl', [...args, '--data-binary', '@-', '--', server], { timeout: budget + 250 });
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

async function post(server, body, cloud, budget = timeoutMs) {
  if (cloud && (process.env.HTTPS_PROXY || process.env.https_proxy)) return proxyPost(server, body, budget);
  const headers = { 'Content-Type': 'application/json' };
  if (body.click) headers['X-Click'] = headers.Click = body.click;
  const controller = new AbortController();
  const request = fetch(server, {
    method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: controller.signal,
  });
  // Node loads its HTTP client synchronously on first use. Start the
  // network budget after dispatch so startup can't cause a duplicate POST.
  const timer = setTimeout(() => controller.abort(), budget);
  try {
    const res = await request;
    await res.body?.cancel();
    return res.status;
  } finally { clearTimeout(timer); }
}

async function sendPush(cfg, body, channel, id, patient = false) {
  const trace = step => { if (!cfg.cloud) logStep('phone ' + step, id); };
  // Enforce the invariant at the network boundary, including retries, tests
  // and older callers passing a raw body without a target.
  body = Object.values(mobileApps).includes(body.click)
    ? mobileBody(body, body.click, body.actions?.[1]?.url) : withClick(body, body.click);
  const apple = bark(cfg);
  if (!apple && !cfg.topic) {
    trace('error no topic');
    return { ok: false, error: 'Set ALEKTOR_TOPIC in the cloud environment or run alektor setup locally' };
  }
  let server;
  try {
    server = new URL(apple ? cfg.barkServer || barkHome : cfg.ntfyServer);
    if (server.username || server.password || !(cfg.cloud ? ['https:'] : ['https:', 'http:']).includes(server.protocol)) throw new Error();
  } catch {
    trace('error invalid server');
    return { ok: false, error: 'Invalid ' + (apple ? 'Bark' : 'ntfy') + ' server. Use an HTTPS URL without credentials.' };
  }
  const address = server.href.replace(/\/+$/, '') + (apple ? '/push' : '');
  const payload = apple ? barkBody(cfg, body) : body;
  let status;
  for (let attempt = 0; attempt < 2 + (patient ? patience.length : 0); attempt++) {
    const [pause, budget] = attempt < 2 ? [0, apple ? barkMs : timeoutMs] : patience[attempt - 2];
    if (pause) await new Promise(resolve => setTimeout(resolve, pause));
    if (disabled(channel)) { trace('muted'); return null; }
    // Only the kind of destination. Never the link, host or conversation.
    const route = body.click === 'claude://code' ? ' code-list' : body.click.startsWith('claude://code/') ? ' code-session'
      : Object.values(mobileApps).includes(body.click) ? ' app' : universal.test(body.click) ? ' conversation' : '';
    trace('attempt ' + (attempt + 1) + ' Click=' + (body.click === defaultHome ? 'default' : new URL(body.click).protocol.slice(0, -1)) + route +
      (apple ? ' bark' : ''));
    try {
      status = await post(address, payload, cfg.cloud, budget);
      trace('HTTP ' + status);
      if (status >= 200 && status < 300) return { ok: true };
      if (status < 500 && status !== 408) break;
    } catch (e) { trace('error ' + (e.cause?.code || e.name)); status = 0; }
  }
  if (apple) return { ok: false, error: server.host + (status ? ' HTTP ' + status : ' unreachable or timed out') +
    '. Check the Bark key (alektor config barkKey) and allow HTTPS to ' + server.hostname + '.' };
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
  // A cloud hook is waited for and has to end quickly.
  const send = () => sendPush(cfg, body, p.channel, p.deliveryId, !cfg.cloud);
  const pending = start ? [] : [send()];
  const sentAt = p.sentAt || Date.now();
  for (let i = Math.max(start, 1); i < count; i++) {
    const delay = Math.max(0, sentAt + i * gap - Date.now());
    pending.push(new Promise(resolve => setTimeout(resolve, delay)).then(send));
  }
  const results = await Promise.all(pending);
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
    // Claude Code runs internal agents too (prompt suggestions, side questions).
    // One ends seconds after Stop and was never announced by SubagentStart.
    if (sub && seconds === null) return;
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
    barkKey: env.ALEKTOR_BARK_KEY, barkServer: env.ALEKTOR_BARK_SERVER, phonePlatform: env.ALEKTOR_PHONE,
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
  const r = await pushPhones(cfg, p, (phone, body) => pushSeries(phone, p, body));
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
module.exports = { home, logStep, TEXTS, t, disabled, setEnabled, safeLink, webLink, editors, projectFolder, target, alertBody, sendPush,
  pushSeries, pushPhones, repeatCount, claudeEvent, claudeEvents, reportFailure, cloudHook, bark, barkPairing };
