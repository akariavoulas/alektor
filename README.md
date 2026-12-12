# 🐓 Alektor

[![Download Windows](https://img.shields.io/badge/Download-Windows-1769aa)](https://github.com/akariavoulas/alektor/actions?query=workflow%3A%22Alektor+installers%22)
[![Download macOS](https://img.shields.io/badge/Download-macOS-30363d)](https://github.com/akariavoulas/alektor/actions?query=workflow%3A%22Alektor+installers%22)
[![Download Linux](https://img.shields.io/badge/Download-Linux-20744a)](https://github.com/akariavoulas/alektor/actions?query=workflow%3A%22Alektor+installers%22)

**Wake the human.** Hear five soft beeps and get a desktop notification when your AI agent needs you. Your phone gets two urgent [ntfy](https://ntfy.sh) alerts one second apart for approval, or one high-priority alert when a task finishes. Alektor never checks whether the window has focus.

**Ελληνικά** · Ο Αλέκτωρ σε ειδοποιεί με ήχο και στο κινητό, ακόμη κι αν κοιτάς το παράθυρο του agent. Δύο επείγουσες ειδοποιήσεις με διαφορά ενός δευτερολέπτου για έγκριση, μία για ολοκλήρωση. Όταν υπάρχει σύνδεσμος, πάτησε την ειδοποίηση για να ανοίξεις την εργασία.

## Download the v2.1 preview · Λήψη

The buttons above open GitHub Actions. Artifacts are available only after a successful build. Sign in, open a successful **Alektor installers** run for the branch you trust and download your OS under **Artifacts**. Extract the ZIP. These preview builds are unsigned. No v2.1 release has been published.

Τα κουμπιά ανοίγουν το GitHub Actions. Συνδέσου, διάλεξε επιτυχημένο build και κατέβασε το αρχείο του συστήματός σου από τα **Artifacts**. Αποσυμπίεσε το ZIP.

| System | Install | Controls |
|---|---|---|
| Windows | Run **Alektor-Setup.exe**. Node.js LTS installs via winget if needed. | The tray shows Chat and Code at sign-in. Green means at least one is on. Grey means both are off. Switch either from the tray or Start menu. |
| macOS | Extract **Alektor-macOS.zip** and open **Install Alektor.app**. The original .command installer also works. | Desktop ON, OFF, Test and Uninstall shortcuts |
| Linux | Open **alektor-linux.sh** and select Run. Dialogs require Zenity or KDialog. Terminal fallback is available with `bash ./alektor-linux.sh`. | Desktop launchers for ON, OFF and Test. Some desktops require “Allow Launching”. |

**Quit Claude Desktop completely before setup.** Installers explain the changes, save backups, configure hooks and MCP, show the private QR code and link, then send a test. macOS and Linux use your Node.js or download a local copy for x64/arm64 and verify its SHA-256 against Node's manifest. The CLI goes in `~/.local/bin` on these systems.

1. Install ntfy on [iPhone](https://apps.apple.com/app/ntfy/id1625396347) or [Android](https://play.google.com/store/apps/details?id=io.heckel.ntfy). Open **+** and subscribe to the topic shown during setup. The QR opens the topic page. Android also has a direct subscription QR.
2. Allow notifications, sounds and lock-screen alerts. Continue setup to test. Restart the agents. In Codex, trust Alektor in `/hooks`.
3. Tap a notification or **Open** to follow the task URL. Your OS decides whether to open the app or browser. Focus, Do Not Disturb, battery restrictions, network access and phone settings can delay or silence alerts.

**Στο κινητό** · Εγκατάστησε το ntfy, πάτησε **+** και βάλε το μυστικό topic που δείχνει η εγκατάσταση. Επίτρεψε ήχο και ειδοποιήσεις στην οθόνη κλειδώματος. Συνέχισε για δοκιμή και άνοιξε ξανά τους agents. Στο Codex αποδέξου το hook με `/hooks`. Για μηνύματα στα ελληνικά, τρέξε `alektor config language el`.

## Claude Chat and Code · Δύο διακόπτες

Both switches start **ON**. Switching works immediately, even in a running MCP session. Upgrades keep previous mute settings.

| Switch | Notifications | Windows Start menu or macOS / Linux desktop |
|---|---|---|
| A · Claude Chat | Calls to the `notify_user` MCP tool from Claude Desktop, local Cowork where available, and other MCP clients | **Alektor Chat ON** / **Alektor Chat OFF** |
| B · Code | Hooks from Claude Code, Codex, Gemini and generic agents | **Alektor Code ON** / **Alektor Code OFF** |

**Ελληνικά** · Κλείσε πλήρως το Claude Desktop πριν από την εγκατάσταση και άνοιξέ το ξανά μετά. Από το εικονίδιο του Alektor ή την Έναρξη αλλάζεις χωριστά τις **συνομιλίες (Chat)** και τον **κώδικα (Code)**. Και οι δύο διακόπτες ξεκινούν ενεργοί. Αν λείπει το εργαλείο, κλείσε το Claude Desktop, επίλεξε **Repair Claude Chat** και άνοιξε ξανά την εφαρμογή. Μια συνομιλία ειδοποιεί μόνο όταν το Claude καλέσει το εργαλείο.

### Check Claude Desktop

1. After reopening Claude Desktop, check **Settings → Desktop app → Extensions → Manage → Local MCP servers**, or **Settings → Developer** in older versions. Look for **alektor**. In the chat's **+ → Connectors** menu check that the tool is available.
2. Start a new chat. Ask “Call notify_user now with event done and message Test.” Allow the tool if prompted. Try the same in a local Cowork task.
3. If missing, quit Claude completely. In the Windows tray choose **Repair Claude Chat**, then reopen Claude. The CLI equivalent is `alektor setup chat`. Run `alektor doctor` to see the config paths and test delivery. The local check launches Alektor and verifies `initialize` and `tools/list`. Only Claude can confirm it loaded the server.

Setup registers the local stdio server in `mcpServers.alektor` with absolute paths and preserves unrelated entries. It checks these locations for `claude_desktop_config.json`:

- Windows MSIX — `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude`
- Windows classic — `%APPDATA%\Claude`. When both files exist, both are updated. An existing shared file stays visible when MSIX has no private copy.
- macOS — `~/Library/Application Support/Claude`

The tool requests a short message and the known chat URL at every task end and before any approval or input request. Claude decides whether to call it. Host policy, disabled tools and remote sessions can prevent access to a local server. Local Code tabs may also expose the Desktop MCP tool. An explicit MCP call uses Chat even there, and can duplicate an automatic Code hook alert.

Sources — [Anthropic's Desktop data locations](https://claude.com/docs/cowork/hipaa-setup#where-cowork-stores-data), [Claude Desktop local servers](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop), [MCP configuration](https://modelcontextprotocol.io/docs/develop/connect-local-servers), [Windows AppData redirection](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes#appdata-operations-on-windows-10-version-1903-and-later). [MCP bundles](https://claude.com/docs/connectors/building/mcpb) require an installation step in Claude. Alektor uses the supported local JSON configuration directly.

## CLI setup

Node.js 18+ · zero runtime npm dependencies · [MIT](LICENSE) · Andreas Kariavoulas

```sh
npm install -g github:akariavoulas/alektor#codex/alektor-v2
alektor setup
alektor desktop-install
alektor phone
alektor test
alektor doctor
```

`setup [chat|claude|codex|gemini|mcp|all]` merges settings. `desktop-install` adds the tray and clickable toast handler on Windows, or shortcuts on macOS and Linux. `doctor` inspects supported configuration directories and command paths, reports missing hooks/MCP, and sends **one labeled test per detected agent** unless muted. A test checks delivery. Trigger a real task in the agent to verify that it trusts and runs the hook.

## Which Claude sessions send alerts?

| Where Claude Code runs | Which hooks load |
|---|---|
| [CLI](https://code.claude.com/docs/en/settings), [VS Code extension](https://code.claude.com/docs/en/vs-code), [Desktop **Code** tab, local](https://code.claude.com/docs/en/desktop) | All share `~/.claude/settings.json` on the execution host. Run setup there. For WSL, SSH or a remote workspace, this may be another machine. |
| [Remote Control](https://code.claude.com/docs/en/remote-control) from a phone, desktop or browser | The original computer runs the session and its hooks. Keep that computer awake. |
| [Claude Code cloud](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions) from mobile, web or Desktop | A single-repo checkout reads committed project hooks. Your computer's user settings stay local. Multi-repo cloud sessions skip repo hooks. |
| Regular Claude Chat, Cowork or a host that disables hooks | Claude Code user hooks cannot cover these surfaces. Use MCP where the host exposes it and permits a tool call. |

Update Claude Code, Desktop and the extension. [Claude Code 2.1.233](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#21233) fixed missing permission notifications in Desktop and VS Code. Check `/hooks`, project trust and managed policies. `CLAUDE_CONFIG_DIR` can change the user directory.

[PermissionRequest](https://code.claude.com/docs/en/hooks#permissionrequest) alerts immediately. [Notification](https://code.claude.com/docs/en/hooks#notification) covers other prompts, including input requests. Claude may wait about six seconds before emitting it. Alektor coalesces the delayed permission prompt with the initial request for the same session. `UserPromptSubmit` and `Stop` time the main task. `SubagentStart` and `SubagentStop` time each delegated task separately. Idle reminders and agent-view completion echoes do not generate extra completion alerts.

### Cloud setup · Ρύθμιση cloud

From the repository root, run `alektor project-hooks`. Review and commit **both** `.claude/settings.json` and `.claude/alektor.cjs`. No local path or topic is written to either file.

1. In a **trusted** [cloud environment](https://code.claude.com/docs/en/cloud-environments), set `ALEKTOR_TOPIC` to the topic from `alektor phone`. Anyone with access to that environment may be able to read it. Keep it out of git.
2. Allow outbound HTTPS to `ntfy.sh`, or set `ALEKTOR_SERVER=https://ntfy.example.org` and allow your server. Subscribe on that server too. [Self-hosted iPhone delivery](https://docs.ntfy.sh/config/#ios-instant-notifications) may require upstream forwarding.
3. Start a new single-repository session and run `node .claude/alektor.cjs --test` **there**. Check stderr or `~/.alektor/last-error.txt` for HTTP 403, proxy or timeout errors. A local test cannot verify the remote network.

The helper needs Node 18+ and uses system curl when an HTTPS proxy is configured. It only sends push alerts, with no laptop audio. It runs automatically when `CLAUDE_CODE_REMOTE=true`. Set `ALEKTOR_CLOUD=1` for another remote runner. Use `ALEKTOR_MODE=off` there to mute it. A switch on your laptop controls that laptop only.

**Στο cloud** · Χρειάζεται συνεδρία με ένα repo. Τρέξε `alektor project-hooks`, έλεγξε και πρόσθεσε τα δύο αρχεία στο git. Βάλε το `ALEKTOR_TOPIC` στο περιβάλλον της συνεδρίας και επίτρεψε HTTPS προς τον διακομιστή ntfy. Η ειδοποίηση πηγαίνει κατευθείαν στο κινητό.

## Codex, Gemini and MCP

- Codex uses `PermissionRequest` in `~/.codex/hooks.json` and top-level `notify` in `config.toml` for completion. An existing custom notify command is preserved. `CODEX_HOME` is respected.
- Gemini CLI uses `Notification` and `AfterAgent`.
- Alektor adds the `notify_user` MCP tool to detected Cursor, Windsurf, Claude Desktop, Gemini CLI, Grok Build, Copilot CLI and VS Code / Copilot configurations. If a client uses a different profile, run `alektor mcp-config` and merge the entry manually. Invalid JSON, including JSON with comments, is left untouched.
- For a client without hooks, ask the agent to call `notify_user` with `event` set to `approval` or `done`, plus `message` and the session `url` when available. Avoid requesting a second MCP notification when hooks already handle the same event.

## Open the right task

Alektor reads session, task or thread URLs from the event or environment, including `CLAUDE_CODE_SESSION_URL`, `CODEX_TASK_URL`, `CODEX_THREAD_URL` and `ALEKTOR_URL`. Claude's [Remote Control and cloud session IDs](https://code.claude.com/docs/en/env-vars) also supply real links. A local UUID alone doesn't identify a web task.

The ntfy [Click header](https://docs.ntfy.sh/publish/#click-action) and **Open** action prefer HTTPS. Supply `vscode_uri` or `terminal_uri` for a desktop handler. Without a link, desktop activation tries the window PID, title or application. Set `ALEKTOR_WINDOW_PID` or `ALEKTOR_WINDOW_TITLE` for ambiguous windows. Windows uses native toasts. macOS uses terminal-notifier if installed or the native notification API. Linux needs notify-send with action support and wmctrl for focusing X11 windows. Accessibility permissions and Wayland can restrict activation.

**Privacy** · The server sees the topic, alert text and task link, which can include a command or Codex's last message. Anyone who knows a public ntfy topic may read or send alerts. Use a private server for sensitive work. QR codes are generated locally.

## Settings and removal

```sh
alektor off chat                     # MCP calls return success silently
alektor on chat
alektor off code                     # silence hooks, leave Chat unchanged
alektor on code
alektor off                          # mute both
alektor on                           # resume with the previous configuration
alektor notify "Build finished" --url "https://example.org/tasks/42"
alektor notify --event approval "Review needed"
alektor config                       # includes your private topic
alektor config mode both             # both | sound | push | off
alektor config language el           # el | en
alektor config beeps 5
alektor config minSeconds 0          # optional duration threshold
alektor config approvalRepeat 2
alektor config repeatGapSeconds 1
alektor config ntfyServer https://your-server
```

Environment overrides include `ALEKTOR_MODE`, `ALEKTOR_BEEPS`, `ALEKTOR_TOPIC`, `ALEKTOR_SERVER`, `ALEKTOR_LANG`, `ALEKTOR_MIN_SECONDS`, `ALEKTOR_REPEAT` and `ALEKTOR_REPEAT_GAP`. Switches use `~/.alektor/off-chat` and `~/.alektor/off-code`. Global mute still uses `~/.alektor/off`. Configured mode `off` mutes all channels. Manual notifications and Test work when either switch is on. Exit closes the Windows tray only.

Remove Alektor through Windows Installed Apps, the macOS Uninstall shortcut or `~/.alektor/uninstall.command` on Linux. For npm installs run `alektor uninstall` then `npm uninstall -g alektor`. Setup keeps `.alektor-backup` copies. Uninstall restores unchanged files exactly and removes Alektor entries from files edited later. Private settings remain for reuse. Remove committed cloud hooks separately.

## Development

Run `npm test` with Node.js 18+. The tests use temporary homes and local servers. They measure hook return, first HTTP receipt and WAV player start against a two-second target. Actual phone arrival and audible playback require a device test. Local hooks launch delivery in the background. Sound and push run in parallel. Each POST has a 1.5 s timeout and one retry on network or transient server failures. A lost acknowledgement can cause duplicate delivery.

On Linux with NSIS, zip and unzip installed, run `npm ci --ignore-scripts && npm run build && node --test test/installers.test.js`. The only development dependency encodes QR codes for installers. The local build writes installers to `dist/` for a future release. It has read-only repository permissions.
