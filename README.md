# 🐓 Alektor

[![Download Windows](https://img.shields.io/badge/Download-Windows-1769aa)](https://github.com/akariavoulas/alektor/actions?query=workflow%3A%22Alektor+installers%22)
[![Download macOS](https://img.shields.io/badge/Download-macOS-30363d)](https://github.com/akariavoulas/alektor/actions?query=workflow%3A%22Alektor+installers%22)
[![Download Linux](https://img.shields.io/badge/Download-Linux-20744a)](https://github.com/akariavoulas/alektor/actions?query=workflow%3A%22Alektor+installers%22)

**Wake the human.** Hear five soft beeps and get a desktop notification when your AI agent needs you. Your phone gets two urgent [ntfy](https://ntfy.sh) alerts one second apart for approval, or one high-priority alert when a task finishes. Alektor never checks whether the window has focus.

**Ελληνικά** · Ο Αλέκτωρ σε ειδοποιεί με ήχο και στο κινητό, ακόμη κι αν κοιτάς το παράθυρο του agent. Δύο επείγουσες ειδοποιήσεις με διαφορά ενός δευτερολέπτου για έγκριση, μία για ολοκλήρωση. Όταν υπάρχει σύνδεσμος, πάτησε την ειδοποίηση για να ανοίξεις την εργασία.

## Download the v2.4 preview · Λήψη

The buttons above open GitHub Actions. Artifacts are available only after a successful build. Sign in, open a successful **Alektor installers** run for the branch you trust and download your OS under **Artifacts**. Extract the ZIP. These preview builds are unsigned. No v2.4 release has been published.

Τα κουμπιά ανοίγουν το GitHub Actions. Συνδέσου, διάλεξε επιτυχημένο build και κατέβασε το αρχείο του συστήματός σου από τα **Artifacts**. Αποσυμπίεσε το ZIP.

| System | Install | Controls |
|---|---|---|
| Windows | Run **Alektor-Setup.exe**. Node.js LTS installs via winget if needed. | The tray shows Chat and Code at sign-in. Green means at least one is on. Grey means both are off. Switch either from the tray or Start menu. |
| macOS | Extract **Alektor-macOS.zip** and open **Install Alektor.app**. The original .command installer also works. | Desktop ON, OFF, Test and Uninstall shortcuts |
| Linux | Open **alektor-linux.sh** and select Run. Dialogs require Zenity or KDialog. Terminal fallback is available with `bash ./alektor-linux.sh`. | Desktop launchers for ON, OFF and Test. Some desktops require “Allow Launching”. |

Setup finds supported local agents, backs up their settings, configures hooks and MCP, and shows a Greek connection summary. No terminal is needed for graphical setup. Windows asks before closing a running Claude Desktop. Keep work saved. The private QR code and test are for phone pairing. macOS and Linux use your Node.js or download a local copy for x64/arm64 and verify its SHA-256 against Node's manifest. The CLI goes in `~/.local/bin` on these systems.

1. Install ntfy on [iPhone](https://apps.apple.com/app/ntfy/id1625396347) or [Android](https://play.google.com/store/apps/details?id=io.heckel.ntfy). Open **+** and subscribe to the topic shown during setup. The QR opens the topic page. Android also has a direct subscription QR.
2. Allow notifications, sounds and lock-screen alerts. Continue setup to test. Some agents load settings only at the next launch or ask for trust before running a hook or tool.
3. Tap a notification or **Open** to follow the task URL. Your OS decides whether to open the app or browser. Focus, Do Not Disturb, battery restrictions, network access and phone settings can delay or silence alerts.

**Στο κινητό** · Εγκατάστησε το ntfy, πάτησε **+** και βάλε το μυστικό topic που δείχνει η εγκατάσταση. Επίτρεψε ήχο και ειδοποιήσεις στην οθόνη κλειδώματος. Πάτησε OK για δοκιμή. Η συνδρομή στο κινητό και τυχόν εγκρίσεις της εφαρμογής ανήκουν στον χρήστη.

## Claude Chat and Code · Δύο διακόπτες

Both switches start **ON**. Upgrades keep previous mute settings. Turning Chat off removes Alektor from Claude Desktop and mutes other MCP sessions. Turning it on restores registration. Code works independently.

| Switch | Notifications | Windows Start menu or macOS / Linux desktop |
|---|---|---|
| A · Claude Chat | Calls to the `notify_user` MCP tool from Claude Desktop, local Cowork where available, and other MCP clients | **Alektor Chat ON** / **Alektor Chat OFF** |
| B · Code | Hooks from Claude Code, Codex, Gemini and generic agents | **Alektor Code ON** / **Alektor Code OFF** |

**Ελληνικά** · Το Alektor βρίσκει τις υποστηριζόμενες εφαρμογές και ρυθμίζει τις ειδοποιήσεις χωρίς τερματικό. Οι διακόπτες **Chat** και **Code** λειτουργούν ανεξάρτητα από το εικονίδιο ή την Έναρξη. Ο διακόπτης Chat προσθέτει ή αφαιρεί το Alektor από το Claude Desktop. Αν το Claude είναι ανοιχτό στα Windows, αποθήκευσε την εργασία σου. **Με ένα OK το Alektor κλείνει αυτόματα το Claude Desktop και το ανοίγει ξανά μετά την αλλαγή.** Αν η εφαρμογή μείνει στο παρασκήνιο για τέσσερα δευτερόλεπτα, το Alektor τερματίζει τις αναγνωρισμένες διεργασίες της. Μια εργασία σε εξέλιξη μπορεί να διακοπεί. Το Claude Code CLI εξαιρείται. Αν χαθεί η ρύθμιση, γίνεται μία δεύτερη προσπάθεια.

Η τελική σύνοψη ξεχωρίζει **επιβεβαιωμένη επικοινωνία**, **ρύθμιση που περιμένει πρώτη επικοινωνία**, εκκρεμότητες και αποτυχίες. Μετά τη σύνδεση στα Windows και κάθε πέντε λεπτά, όσο λειτουργεί το εικονίδιο, το Alektor ξαναψάχνει για νέες εφαρμογές και επαναφέρει ρυθμίσεις που χάθηκαν. Ο αυτόματος έλεγχος δεν κλείνει εφαρμογές. Για αλλαγές στο ανοιχτό Claude περιμένει τον επόμενο έλεγχο με την εφαρμογή κλειστή.

### Automatic discovery and verification

Windows checks every direct profile containing `claude_desktop_config.json` in **`%LOCALAPPDATA%\Claude-Data\*`** first. Claude Desktop 19.9903.1 MSIX used `Claude-Data\claude_pzs8sxrjxfjjc` on the reported Windows 11 installation. The name is discovered. The legacy `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude` and `%APPDATA%\Claude` locations are fallbacks. macOS uses `~/Library/Application Support/Claude`.

Alektor validates the JSON, backs up each distinct Claude file in `~/.alektor/backups` and edits only `mcpServers.alektor` with an atomic replacement. Other settings keep their original bytes, including large numeric IDs. It refuses invalid JSON and unrelated entries with the same name. The tray also has **Repair Claude Chat**.

**Save running tasks first.** Windows setup and Chat changes ask once before restarting Claude Desktop. An upgrade reloads the running MCP server even when the configuration file is unchanged. Alektor requests a normal close on the app's windows. After four seconds it can end remaining processes with the verified Desktop executable, owner and Windows session. A running task may be interrupted. Claude Code CLI processes and unrelated children are excluded. If the identity or exit cannot be confirmed, the update stops. Alektor reloads settings after shutdown, reopens the previously running app, checks the entry and retries once on a rewrite.

At Windows sign-in the tray starts a hidden check after 30 seconds, then checks every five minutes for new clients and settings lost to updates. It waits for a check when Claude is closed to change that file in the background. Exit stops the checks. Background checks never close apps.

The installer distinguishes actual contact from local verification. A successful local MCP probe launches only Alektor and checks `initialize` and `tools/list`. Host contact requires an external MCP handshake and tool listing or an observed hook invocation. Alektor records a local timestamp, without the chat content. Many clients connect only on first use, allow tools only after consent, or expose no local configuration. No common MCP API can install tools into every app, check every remote session or force a model to call a tool.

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

`setup [chat|claude|codex|gemini|mcp|all]` merges settings. `desktop-install` adds the tray and clickable toast handler on Windows, or shortcuts on macOS and Linux. `doctor` prints the Claude.exe status on Windows, each discovered config path and the Alektor entry status, plus per-agent hook and MCP checks. It sends **one labeled test per detected agent** unless muted. Use `alektor doctor --no-test` for diagnostics without alerts. A test checks delivery. Trigger a real task in the agent to verify that it trusts and runs the hook.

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
- The installer checks user configuration roots, installed app folders, command paths, Windows package data and editor profiles. It handles Claude Desktop, Cursor, Windsurf, Gemini CLI, Grok Build, Copilot CLI, VS Code / Copilot, Insiders, VSCodium, Cline, Roo Code, Kilo Code, Antigravity, Qwen Code, Kiro, LM Studio, Amazon Q and [Zed](https://zed.dev/docs/ai/mcp). VS Code and Zed can use JSON with comments.
- Other local clients can be discovered through existing `mcp.json`, `.mcp.json`, `mcp_config.json` or `mcp-config.json` files containing an `mcpServers` object under app configuration roots and their profiles. Alektor does not scan arbitrary projects. Unsupported storage formats, admin policy, disabled hooks, existing custom commands and isolated cloud apps can limit automation. Codex may require trust in `/hooks`.
- For a client without hooks, ask the agent to call `notify_user` with `event` set to `approval` or `done`, plus `message` and the session `url` when available. Avoid requesting a second MCP notification when hooks already handle the same event.

## Tap to return · Πάτησε για επιστροφή

**Ελληνικά** · Πάτησε την ειδοποίηση του κινητού ή το **Open**. Κάθε ειδοποίηση έχει σύνδεσμο. Αν ο agent στείλει τη διεύθυνση της εργασίας, το Alektor τη χρησιμοποιεί. Αλλιώς, το Claude Chat οδηγεί στις [πρόσφατες συνομιλίες](https://claude.ai/recents), το Claude Code στο [Code](https://claude.ai/code) και το ChatGPT στο [Codex](https://chatgpt.com/codex). Στο iPhone το ntfy μπορεί να εμφανιστεί στιγμιαία καθώς δίνει τον σύνδεσμο στο iOS. Το κινητό επιλέγει εφαρμογή ή browser και η υπηρεσία καθορίζει ποια συνομιλία φαίνεται πρώτη.

**Windows** · Η εγκατάσταση και κάθε εκκίνηση του εικονιδίου στο tray ελέγχουν τη συντόμευση Alektor στην Έναρξη και τη διορθώνουν αν χρειάζεται. Αν το Alektor δεν επιβεβαιώσει ότι φαίνεται η ειδοποίηση των Windows, εμφανίζει κάρτα πάνω από τα παράθυρα για 12 δευτερόλεπτα. Πάτησε το κείμενο για να ανοίξεις την εργασία. Το αρχείο `%USERPROFILE%\.alektor\alektor.log` καταγράφει τα στάδια και τους κωδικούς σφάλματος χωρίς τα μηνύματα, τα URL ή το ιδιωτικό topic.

Στον υπολογιστή το Alektor εμφανίζει κείμενο και αναζητά το παράθυρο της εργασίας. Αν το παράθυρο είναι ήδη μπροστά, το πάτημα απλώς κλείνει την ειδοποίηση. Το Codex μπορεί να ανοίξει τοπικό νήμα από το αναγνωριστικό του. Το Claude Code μπορεί να ανοίξει συνεδρία Remote Control ή cloud. Τα τοπικά ID του Claude Code και του Gemini CLI δεν δίνουν σύνδεσμο κινητού. Για Chat, Cowork, Cursor και άλλους agents χρειάζεται ο πραγματικός σύνδεσμος για να ανοίξει η ακριβής εργασία.

The default mode sends text to both screens. Alektor sends the same HTTPS destination in ntfy's [click field and headers](https://docs.ntfy.sh/publish/#click-action) and **Open** action. [iOS](https://github.com/binwiederhier/ntfy-ios/blob/main/ntfy/App/AppDelegate.swift) and [Android](https://github.com/binwiederhier/ntfy-android/blob/main/app/src/main/java/io/heckel/ntfy/msg/NotificationService.kt) hand the link to the OS. Tap the notification directly. App associations, sign-in and the agent's mobile features decide whether it opens in an app or browser. On iPhone, ntfy itself handles the tap and may appear briefly while handing off the link. Alektor cannot control the destination app’s ordering or guarantee access to a local session.

| Source | Exact destination when available | Without a task URL |
|---|---|---|
| Claude Desktop Chat, Cowork | `notify_user` accepts the conversation or task HTTPS `url`, including a supplied `claude.ai/chat/…` link. MCP does not guarantee a current-chat URL. | Claude window and [recent chats](https://claude.ai/recents) |
| Claude Code | Supplied link or [Remote Control](https://code.claude.com/docs/en/remote-control) and [cloud session](https://code.claude.com/docs/en/env-vars) identifiers. Local session UUIDs stay local. | Editor or terminal and [Claude Code](https://claude.ai/code) |
| Codex app, CLI and ChatGPT | Supplied cloud task link on both devices. A [notify thread ID](https://github.com/openai/codex/blob/main/codex-rs/hooks/src/legacy_notify.rs) or [approval session ID](https://github.com/openai/codex/blob/main/codex-rs/hooks/src/events/permission_request.rs) can open [`codex://threads/<uuid>`](https://github.com/openai/codex/blob/main/codex-rs/tui/src/thread_links.rs) on a desktop with the handler and the same thread store. | [Codex Web](https://chatgpt.com/codex) on the phone |
| Cursor and Windsurf | A supplied HTTPS agent link. No desktop workspace ID is converted into a cloud task. | Editor window, [Cursor](https://cursor.com/) or [Windsurf site](https://windsurf.com/) |
| VS Code and Copilot | Supplied URL or a [VS Code project/file URI](https://github.com/microsoft/vscode-docs/blob/main/docs/configure/command-line.md) on desktop. A folder identifies the project only. | Editor, [VS Code](https://code.visualstudio.com/) or [GitHub Copilot](https://github.com/copilot) |
| Gemini CLI, Grok and other local agents | A supplied task URL. [Gemini's hook](https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md) exposes a local session ID and working directory. | Terminal or project, [Gemini](https://gemini.google.com/app), [Grok](https://grok.com/) or the known service home |

Hooks accept `session_url`, `thread_url`, `task_url`, `CLAUDE_CODE_SESSION_URL`, `CODEX_TASK_URL`, `CODEX_THREAD_URL` and `ALEKTOR_URL`. Other clients can supply `home_url` or `ALEKTOR_HOME_URL`. Setup marks the Claude Desktop server with `ALEKTOR_MCP_SOURCE=claude-chat` so a missing or generic MCP client name still resolves to recent chats. For a manual test or unidentified client without a valid URL, the last resort is [Alektor's own page](https://github.com/akariavoulas/alektor). Desktop-only URIs and inferred folder names stay on this computer.

**Windows delivery** · Setup and tray startup check the Alektor Start menu shortcut, repair its `System.AppUserModel.ID` (`Alektor.Notify`) and register the `alektor-open` protocol. Each click uses a one-time token. Windows can accept a toast into history without displaying a banner. If Alektor cannot confirm the title and message on screen, it launches a separate topmost card for 12 seconds. Slow or inaccessible Windows UI can cause both to appear. A locked desktop or an OS policy can prevent display.

For diagnostics open `~/.alektor/alektor.log`. Match the same bracketed ID across sound, phone requests, toast submission, visibility checks, fallback and activation. Look for `banner confirmed` or `card visible and topmost`. The log records error codes without alert text, links, activation tokens or topics. Alektor keeps one previous log at around 1 MiB.

macOS uses [terminal-notifier](https://github.com/julienXX/terminal-notifier#-execute-command) or a native notification. Linux uses `notify-send` with actions, `wmctrl` and `xprop` on X11. Clicking checks for the source window first. An already active match dismisses the notification. PID, window title, project and application help identify the window. Accessibility restrictions, Wayland, a missing handler or notification permissions can limit clicks or visibility.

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

Remove Alektor through Windows Installed Apps, the macOS Uninstall shortcut or `~/.alektor/uninstall.command` on Linux. For npm installs run `alektor uninstall` then `npm uninstall -g alektor`. Claude snapshots are private files under `~/.alektor/backups`. Older locations and other clients also retain `.alektor-backup` copies. Backups can contain private settings. Uninstall restores unchanged files exactly and removes Alektor entries from files edited later. Private settings remain for reuse. Remove committed cloud hooks separately.

## Development

Run `npm test` with Node.js 18+. The tests use temporary homes and local servers. They measure hook return, first HTTP receipt and WAV player start against a two-second target. Actual phone arrival and audible playback require a device test. Local hooks launch delivery in the background. Sound and push run in parallel. Each POST has a 1.5 s timeout and one retry on network or transient server failures. A lost acknowledgement can cause duplicate delivery.

On Linux with NSIS, zip and unzip installed, run `npm ci --ignore-scripts && npm run build && node --test test/installers.test.js`. The only development dependency encodes QR codes for installers. The local build writes installers to `dist/` for a future release. It has read-only repository permissions.
