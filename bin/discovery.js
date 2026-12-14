'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { json, record } = require('./settings');
const { claudeEvents } = require('./alerts.cjs');
const user = os.homedir();
const env = process.env;
const local = env.LOCALAPPDATA || path.join(user, 'AppData', 'Local');
const filename = 'claude_desktop_config.json';
const desktop = 'Claude Desktop';
const vscode = 'VS Code / Copilot';
const gemini = 'Gemini CLI';
const codex = 'OpenAI Codex';
const join = path.join;
function configBase(platform) {
  return platform === 'win32' ? env.APPDATA || join(user, 'AppData', 'Roaming')
    : platform === 'darwin' ? join(user, 'Library', 'Application Support')
      : env.XDG_CONFIG_HOME || join(user, '.config');
}

function dirs(root, pattern = /./) {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && pattern.test(e.name)).map(e => join(root, e.name)).sort();
  } catch (e) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(e.code)) return [];
    throw e;
  }
}

function claudeProfiles(platform, base = configBase(platform)) {
  const standard = join(base, 'Claude', filename);
  if (platform !== 'win32') return { targets: [standard], all: [standard] };
  const current = dirs(join(local, 'Claude-Data')).map(dir => join(dir, filename));
  const packages = dirs(join(local, 'Packages'), /^Claude_[\w.-]+$/i);
  const old = packages.map(dir => join(dir, 'LocalCache/Roaming/Claude', filename));
  const primary = current.filter(fs.existsSync);
  // A reset may delete the whole file. Only recreate a previously managed
  // profile if its directory still exists and no new live profile supersedes it.
  if (!primary.length) primary.push(...current.filter(f => fs.existsSync(record(f))));
  const fallback = [...old, standard].filter(fs.existsSync);
  const targets = primary.length ? primary : fallback.length ? fallback : [old[0] || standard];
  return { targets, all: [...current, ...old, standard] };
}

const binaries = {
  Aider: 'aider', OpenCode: 'opencode', Amp: 'amp',
  'Claude Code': 'claude', [codex]: 'codex', [gemini]: 'gemini', Cursor: 'cursor', Windsurf: 'windsurf',
  'Grok Build': 'grok', 'Copilot CLI': 'copilot', [vscode]: 'code', 'VS Code Insiders': 'code-insiders',
  VSCodium: 'codium', 'Qwen Code': 'qwen', Antigravity: 'antigravity', Kiro: 'kiro', Zed: 'zed',
};
function onPath(name, platform) {
  if (!binaries[name]) return false;
  const extensions = platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  return (env.PATH || '').split(path.delimiter).some(dir => dir && extensions.some(ext => {
    try {
      const file = join(dir, binaries[name] + ext);
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch { return false; }
  }));
}

// Only inspect per-user client and profile roots. Never descend into
// workspaces, source trees, vendor caches or arbitrary JSON settings.
function discover(platform = process.platform) {
  const base = configBase(platform);
  const windows = platform === 'win32';
  const packages = windows ? dirs(join(local, 'Packages'), /^(Claude_|OpenAI\.Codex_|Microsoft\.VisualStudioCode)/i) : [];
  const roots = [base, ...(windows ? [local] : []), ...packages.map(dir => join(dir, 'LocalCache/Roaming'))];
  if (platform === 'linux') {
    for (const dir of dirs(join(user, '.var/app'), /codium|visualstudio.code|cursor|windsurf/i)) roots.push(join(dir, 'config'));
    for (const dir of dirs(join(user, 'snap'), /^(code|codium|code-insiders)$/)) roots.push(join(dir, 'current/.config'));
  }
  function app(name, folder) {
    return onPath(name, platform) || !!folder && (fs.existsSync(join(base, folder))
      || windows && [join(local, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']].some(root => root && fs.existsSync(join(root, folder)))
      || platform === 'darwin' && ['/Applications', join(user, 'Applications')].some(root => fs.existsSync(join(root, folder + '.app'))));
  }
  const profiles = claudeProfiles(platform, base);
  const hasDesktop = profiles.all.some(f => fs.existsSync(path.dirname(f))) || app(desktop, 'Claude')
    || windows && (packages.some(dir => /^Claude_/i.test(path.basename(dir))) || fs.existsSync(join(local, 'Claude')));
  const hooks = [], clients = [];
  const seen = new Set();
  function client(name, file, key = 'mcpServers', extra, jsonc = false) {
    const id = windows ? file.toLowerCase() : file;
    if (seen.has(id)) return;
    seen.add(id);
    clients.push({ name, file, key, extra, jsonc });
  }
  function hook(name, dir, kind, events, installed) {
    const found = fs.existsSync(dir) || app(name) || !!installed;
    hooks.push({ name, file: join(dir, name === codex ? 'hooks.json' : 'settings.json'), kind, events, found });
  }
  hook('Claude Code', env.CLAUDE_CONFIG_DIR || join(user, '.claude'), 'claude', claudeEvents);
  hook(codex, env.CODEX_HOME || join(user, '.codex'), 'codex-hook', ['PermissionRequest'],
    app(codex, 'Codex') || packages.some(dir => /^OpenAI\.Codex_/i.test(path.basename(dir))));
  // Some packaged clients redirect the home profile into a private
  // LocalState or LocalCache. Use only actual, named agent directories.
  for (const dir of packages) {
    if (!/^OpenAI\.Codex_/i.test(path.basename(dir))) continue;
    for (const part of ['LocalState', 'LocalCache/Local', 'LocalCache/Roaming']) {
      const profile = join(dir, part, '.codex');
      if (fs.existsSync(profile) && !hooks.some(h => path.dirname(h.file) === profile)) {
        hook(codex, profile, 'codex-hook', ['PermissionRequest']);
      }
    }
  }
  const geminiRoot = join(env.GEMINI_CLI_HOME || user, '.gemini');
  hook(gemini, geminiRoot, 'gemini', ['Notification', 'AfterAgent']);
  if (hooks.at(-1).found) client(gemini, join(geminiRoot, 'settings.json'));

  hook('Qwen Code', join(user, '.qwen'), 'qwen', ['Stop', 'PermissionRequest']);
  const config = env.XDG_CONFIG_HOME || join(user, '.config');
  const copilot = env.COPILOT_HOME || join(user, '.copilot');
  const aider = join(user, '.aider.conf.yml');
  const adapters = [];
  function adapter(name, kind, file, marker) {
    adapters.push({ name, kind, file, found: fs.existsSync(marker) || app(name) });
  }
  adapter('Copilot CLI', 'copilot', join(copilot, 'hooks/alektor.json'), copilot);
  adapter('Aider', 'aider', aider, fs.existsSync(aider) ? aider : join(user, '.aider'));
  for (const [name, kind] of [['OpenCode', 'opencode'], ['Amp', 'amp']]) {
    const dir = join(config, kind);
    adapter(name, kind, join(dir, 'plugins/alektor.js'), dir);
  }

  function known(name, folder, dir, file, key, extra) {
    if (fs.existsSync(dir) || app(name, folder)) client(name, join(dir, file), key, extra);
  }
  known('Cursor', 'Cursor', join(user, '.cursor'), 'mcp.json');
  known('Windsurf', 'Windsurf', join(user, '.codeium/windsurf'), 'mcp_config.json');
  known('Grok Build', 'Grok', env.GROK_HOME || join(user, '.grok'), 'config.toml', 'toml');
  known('Copilot CLI', null, env.COPILOT_HOME || join(user, '.copilot'), 'mcp-config.json', 'mcpServers', { type: 'local', tools: ['*'] });
  known('Antigravity', 'Antigravity', join(user, '.gemini/antigravity'), 'mcp_config.json');
  known('Qwen Code', null, join(user, '.qwen'), 'settings.json');
  known('Kiro', 'Kiro', join(user, '.kiro/settings'), 'mcp.json');
  known('LM Studio', 'LM Studio', join(user, '.lmstudio'), 'mcp.json');
  known('Amazon Q', null, join(user, '.aws/amazonq'), 'mcp.json');

  const zed = windows ? join(base, 'Zed') : join(env.XDG_CONFIG_HOME || join(user, '.config'), 'zed');
  if (fs.existsSync(zed) || app('Zed', 'Zed')) client('Zed', join(zed, 'settings.json'), 'context_servers', undefined, true);

  for (const [folder, name, product] of [['Code', vscode, 'Visual Studio Code'], ['Code - Insiders', 'VS Code Insiders', 'Visual Studio Code - Insiders'], ['VSCodium', 'VSCodium', 'VSCodium']]) {
    const users = roots.map(root => join(root, folder, 'User')).filter(fs.existsSync);
    if (env.VSCODE_PORTABLE && folder === 'Code') users.push(join(env.VSCODE_PORTABLE, 'user-data/User'));
    if (!users.length && (app(name, product) || app(name, 'Microsoft ' + product) || app(name, folder))) users.push(join(base, folder, 'User'));
    for (const dir of users) {
      for (const profile of [dir, ...dirs(join(dir, 'profiles'))]) {
        client(name, join(profile, 'mcp.json'), 'servers', { type: 'stdio' }, true);
      }
    }
  }

  for (const root of roots) {
    for (const editor of dirs(root, /^(Code|Code - Insiders|VSCodium|Cursor|Windsurf|Antigravity)$/i)) {
      const storage = join(editor, 'User/globalStorage');
      for (const [extension, name, file] of [
        ['saoudrizwan.claude-dev', 'Cline', 'cline_mcp_settings.json'],
        ['rooveterinaryinc.roo-cline', 'Roo Code', 'mcp_settings.json'],
        ['kilocode.kilo-code', 'Kilo Code', 'mcp_settings.json'],
      ]) {
        const dir = join(storage, extension);
        if (fs.existsSync(dir)) client(name, join(dir, 'settings', file));
      }
    }
  }

  // Existing named client profiles sometimes live outside the default
  // profile. Require a recognizable MCP file and schema before touching it.
  const appRoots = [
    ...dirs(user, /^\.(cursor|codeium|windsurf|kiro|lmstudio)(?:[-.].*)?$/i),
    ...roots.flatMap(root => dirs(root)),
  ];
  for (const dir of appRoots) {
    const profiles = [dir, ...dirs(join(dir, 'profiles'))];
    for (const part of ['settings', 'config', 'windsurf', 'User', 'Default']) {
      const child = join(dir, part);
      try {
        if (fs.lstatSync(child, { throwIfNoEntry: false })?.isDirectory()) profiles.push(child);
      } catch { /* An inaccessible profile should not prevent other registrations. */ }
    }
    for (const profile of profiles) {
      for (const filename of ['mcp.json', '.mcp.json', 'mcp_config.json', 'mcp-config.json']) {
        const file = join(profile, filename);
        if (!fs.existsSync(file)) continue;
        try {
          const servers = json(file).mcpServers;
          if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
            const name = path.basename(dir).replace(/^\./, '').replace(/[^\p{L}\d ._-]/gu, '').slice(0, 60);
            client(name || 'MCP', file);
          }
        } catch { /* No schema match. */ }
      }
    }
  }
  return { hooks, adapters, clients, profiles, hasDesktop };
}
module.exports = { claudeProfiles, discover, desktop, codex };
