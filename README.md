# 🐓 Alektor — Wake the human.

**Stop babysitting your AI agent.** Get a sound + desktop notification and a push on your phone when Claude Code, Codex or another compatible agent finishes a task or needs your approval. Tap the alert to open the agent.

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20(signed)-1769aa?style=for-the-badge)](https://github.com/akariavoulas/alektor/releases/latest/download/Alektor-Setup.exe)

Free · Open source (MIT) · Signed Windows installer · Built by [Andreas Kariavoulas](https://akariavoulas.github.io/apps/), independent app developer

> macOS and Linux installers are coming soon. You can already run Alektor from source with Node.js (see *Development* below).
>
> **Privacy:** phone alerts are delivered through [Bark](https://github.com/Finb/Bark) on iPhone and [ntfy](https://ntfy.sh) on Android. That server sees the alert title, text and link. For confidential work use your own private server (Settings → barkServer or ntfyServer).

**Wake the human.** Hear five soft beeps and get a desktop notification when your AI agent needs you. Your phone gets two urgent alerts one second apart for approval, or one high-priority alert when a task finishes. Alerts can arrive while you work in another window.

**Ελληνικά** · Ο Αλέκτωρ σε ειδοποιεί με ήχο και στο κινητό, ακόμη κι αν κοιτάς το παράθυρο του agent. Δύο επείγουσες ειδοποιήσεις με διαφορά ενός δευτερολέπτου για έγκριση, μία για ολοκλήρωση. Όταν υπάρχει σύνδεσμος, πάτησε την ειδοποίηση για να ανοίξεις την εργασία.

## Download · Λήψη

The buttons above open the latest published release. Choose the installer for your system under **Assets**. Changes in a draft pull request are only in the development build.

Τα κουμπιά ανοίγουν την τελευταία δημοσιευμένη έκδοση. Στα **Assets** διάλεξε το αρχείο για το σύστημά σου. Οι αλλαγές ενός πρόχειρου PR υπάρχουν μόνο στη δοκιμαστική έκδοση.

| System | Install | Controls |
|---|---|---|
| Windows | Run **Alektor-Setup.exe**. Node.js LTS installs via winget if needed. | The tray shows Chat and Code at sign-in. Green means at least one is on. Grey means both are off. Switch either from the tray or Start menu. |
| macOS | *Installer coming soon.* Extract **Alektor-macOS.zip** and open **Install Alektor.app**. The original .command installer also works. | Desktop ON, OFF, Test and Uninstall shortcuts |
| Linux | *Installer coming soon.* Open **alektor-linux.sh** and select Run. Dialogs require Zenity or KDialog. Terminal fallback is available with `bash ./alektor-linux.sh`. | Desktop launchers for ON, OFF and Test. Some desktops require “Allow Launching”. |

Setup finds supported local agents, backs up their settings, configures hooks and MCP, and shows a Greek connection summary. No terminal is needed for graphical setup. Windows asks before closing a running Claude Desktop. Keep work saved. The private QR code and test are for phone pairing. macOS and Linux use your Node.js or download a local copy for x64/arm64 and verify its SHA-256 against Node's manifest. The CLI goes in `~/.local/bin` on these systems.

1. **iPhone:** install the free [Bark](https://apps.apple.com/app/bark-custom-notifications/id1403753865) app and open it. Copy the address it shows and run `alektor config barkKey <address>` on the computer. Bark gets alerts from Apple directly. The public ntfy server reaches iPhones through a shared relay that [refuses most alerts at set minutes of every hour](https://github.com/binwiederhier/ntfy/issues/2249), so an iPhone without a Bark key misses alerts. **Android:** install [ntfy](https://play.google.com/store/apps/details?id=io.heckel.ntfy), run `alektor config phonePlatform android`, open **+** and subscribe to the topic shown during setup. Then open the topic, go to the menu, **Subscription settings**, and turn on **Instant delivery**: without it the public server sends through Firebase, which delays or loses alerts. With an iPhone and an Android together, run `alektor config phonePlatform both`: the iPhone gets each alert through Bark and the Android through ntfy. The QR opens the topic page. Android also has a direct subscription QR.
2. Allow notifications, sounds and lock-screen alerts. Continue setup to test. Some agents load settings only at the next launch or ask for trust before running a hook or tool.
3. Tap a notification or **Open** to follow the task URL. Your OS decides whether to open the app or browser. Focus, Do Not Disturb, battery restrictions, network access and phone settings can delay or silence alerts.

**Στο κινητό** · iPhone: εγκατάστησε τη δωρεάν εφαρμογή Bark, άνοιξέ την, αντίγραψε τη διεύθυνση που δείχνει και τρέξε στον υπολογιστή `alektor config barkKey <διεύθυνση>`. Android: εγκατάστησε το ntfy, τρέξε `alektor config phonePlatform android`, πάτησε **+** και βάλε το μυστικό topic που δείχνει η εγκατάσταση. Μετά άνοιξε το θέμα, πάτησε το μενού, **Subscription settings**, και άναψε το **Instant delivery**: χωρίς αυτό οι ειδοποιήσεις αργούν ή δεν έρχονται. iPhone και Android μαζί: τρέξε `alektor config phonePlatform both`. Επίτρεψε ήχο και ειδοποιήσεις στην οθόνη κλειδώματος. Πάτησε OK για δοκιμή. Η συνδρομή στο κινητό και τυχόν εγκρίσεις της εφαρμογής ανήκουν στον χρήστη.

## Supported agents in Windows 2.6.2

Version 2.6.2 changes nothing in this table: it only adds the optional crash reports described further down. **Laptop** means a real alert was seen on the owner's laptop: with 2.6.0.3 or 2.6.0.4, and again with 2.6.1 for Claude Desktop Chat, Claude Code in VS Code, Codex in a Chrome tab and the Codex desktop app. Revision 6 of 2.6.0 repairs the Windows card launch and the iPhone link for ChatGPT and Codex. Both were checked on the owner's laptop and iPhone. The other new background and mobile behavior still needs laptop and phone verification. **Simulated** means the new code was exercised with synthetic controls or host events. Every simulated surface is experimental, including the Store version of ChatGPT. A profile cannot guarantee that a given version of an app exposes those controls.

| Agent or surface | Source and switch | Done | Approval or input | Evidence |
|---|---|---|---|---|
| Claude Desktop Chat | App · Chat | Yes | Paired controls or waiting status | Laptop for completion, simulated for prompts |
| Claude Code in VS Code | Hook · Code | Yes | Yes | Laptop for hook alerts, simulated event cases |
| Cowork | App · Chat | Explicit status or Send after running | Paired controls or waiting status | Simulated |
| ChatGPT | App or browser · Chat | Yes | Yes | Laptop for completion in an Edge-hosted window, simulated for prompts |
| Microsoft Copilot, Perplexity | App or browser · Chat | Yes | Yes | Simulated |
| OpenAI Codex | App or browser · Code | Yes | Yes | Laptop for completion in a Chrome tab and in the desktop app, and for an approval card of the desktop app while its window is visible. Simulated for other prompts |
| Claude.ai, Gemini, Google AI Studio, Microsoft 365 Copilot, Grok, DeepSeek, Mistral Le Chat, Meta AI | Browser · Chat | Yes | Yes | Simulated |
| Claude.ai Code, Manus, GitHub Copilot, Jules, Lovable, Bolt.new, v0, Replit Agent | Browser · Code | Yes | Yes | Simulated |
| Cursor, Windsurf, VS Code and Insiders, JetBrains IDEs, Zed, Warp | App · Code | Yes | Yes | Simulated, depends on accessible controls |
| Claude Code, Codex CLI, Gemini CLI, GitHub Copilot CLI, Qwen Code | Hook or notify · Code | Yes | Yes | Simulated host input, subject to host support and trust |
| OpenCode, Amp | Local plugin · Code | Yes | Yes | Simulated plugin events |
| Aider | Notification command · Code | No separate event | Ready for input | Simulated |
| Other AI | Visible page or foreground app · Chat | Strict controls only | No | Simulated |

**Visible tabs.** The helper checks the selected tab of each non-minimized Chrome, Microsoft Edge, Brave, Opera, Vivaldi, Arc or Firefox window where Windows UI Automation exposes a usable address and document. No extension, browser restart or accessibility flag is required. Each window is tracked separately, including windows from different browser profiles. The browser may hide its address or controls. Hidden tabs, minimized windows, very short responses, navigation within a single page and remote runs without local UI can lead to missing or incorrect alerts. Monitoring never switches tabs. A taskbar pin alone provides no signal.

**Background and minimized windows.** Revision 5 keeps up to 32 live turns for up to 30 minutes while hidden. It can use the original accessible controls or an explicit task status on the tab. A missing Stop, changed title, spinner or attention dot alone cannot prove completion. With Windows notification permission, the helper checks recent notifications about every three seconds. Browser notifications need a recognized sender, a supported site label and a matching event phrase. The site and browser must already allow those notifications. Windows can hide the page or withdraw the notification before the next check.

**Optional Chrome and Edge extension.** For hidden tabs, sign in to the right browser profile, open `chrome://extensions` or `edge://extensions`, enable Developer mode, select **Load unpacked** and choose `%LOCALAPPDATA%\Programs\Alektor\Browser` from the revision 6 installer. Refresh existing agent tabs. Repeat for each profile. This is experimental and unavailable where organization policy blocks unpacked extensions. The extension inspects control labels on the [listed sites](bin/agent-profiles.json) and reports hidden-tab outcomes through a local native messaging host. It sends fixed labels, elapsed time and a temporary random key. The key lets a click select a live tab. No chat, title or URL is sent. Suspended or discarded pages, closed tabs and cloud-only tasks may still be missed. Remove the extension from each profile when uninstalling.

**Routing.** `chatgpt.com/codex` and `chatgpt.com/local` use **Code**. Regular `chatgpt.com` uses **Chat**. `claude.ai/code` uses **Code**. `github.com/copilot`, `github.com/agents` and `x.com/i/grok` have explicit path boundaries. See the [complete domain and process list](bin/agent-profiles.json). The helper matches exact hosts and fixed route prefixes locally. It discards the address and never sends it to the broker. Desktop ChatGPT and Codex can be recognized by process, Windows package family or AppUserModelID, including a packaged child of a Windows frame. A Chromium window class alone cannot identify an app.

**How detection works.** For the new profiles Alektor watches for a Stop or generation control, then waits for about two seconds of consistent observations on the same live surface. A Retry button alone does not mean failure. A new enabled approval control or input status during a task raises one event. By default one approval event requests two urgent phone pushes. A detected stop click, cancellation, failure or closed window interrupts the turn. Unexposed stop clicks and long streaming pauses can still cause false alerts. Unknown surfaces require an explicit control such as **Stop generating** or **Διακοπή απάντησης** followed by the return of Send. A generic **Stop** or **Διακοπή** is insufficient. A newly seen unknown desktop app must be in the foreground.

**Editors.** VS Code uses one shared window profile for controls that GitHub Copilot Chat / agent, Codex, Claude Code, Cline, Roo Code or Continue expose. JetBrains AI Assistant and Junie likewise share the IDE profile. The sensor cannot reliably identify individual extensions, separate multiple panes of the same editor or see inaccessible custom-rendered controls. Matching hooks and UI events are correlated when their identities are compatible. Ambiguous identities can cause duplicates or misses.

**Diagnostics.** Open **Sensor Diagnostics / Έλεγχος αισθητήρα** in the tray. Check the App, Browser or Hook row, then the event source and matched controls. Configured hooks still need a real host invocation. A check mark marks an event accepted for delivery. Windows notification access is optional. On revision 4 the listener paused despite permission. Revision 5 reads snapshots on a worker thread without first subscribing to NotificationChanged. Look for polling or polled. Repeated errors pause the listener. UIA and hooks continue independently.

**Staying connected (2.6.1).** A hook or notify signal is preferred over the screen whenever the agent offers one. The broker checks Alektor's connections at start, when a Claude Code turn ends without a hook, when a settings file changes and when an agent app restarts or updates, and puts a missing entry back. The helper also recognises states from behaviour: a stop-type button beside the message box, Send coming back, allow or deny pairs and a single allow-type button that comes up during a reply, so a renamed button does not end detection. If an app is open and working and Alektor still catches nothing, it says "Alektor cannot see <app>" once and the tray icon turns orange. Once a day the broker requests [`labels/v1.json`](labels/v1.json) from `raw.githubusercontent.com`. The request carries no user data. The file holds control names only, never apps, processes or code. It is checked twice and the previous names return if the helper refuses it. Turn it off with `alektor config labelUpdates false`.

**Codex desktop app (2.6.1).** The end of a task arrives through the app's own notify signal. An approval card is announced only while the app's window is visible and shows that conversation, because the app sends no signal for it.

**Privacy and activation.** The helper uses UI Automation control properties and URL metadata, without screenshots, conversation text, window titles, clipboard access or transcript files. Sensor logs contain controlled status and identity categories, browser or app names, timestamps and allowlisted control labels. The installer includes the catalog in the helper, covered by the owner's signature when signed. Sensor alerts use the independent Windows card directly. It stays open unless the source is confirmed in front, in which case it closes after about five seconds. A click tries to restore the window and select the original tab when its identity is still available. A phone push uses a fixed app destination by default, with the app and event only. The optional `exactPhoneLinks` setting can use a validated conversation link supplied by a compatible source. Browser UIA supplies no such link. Windows can deny focus. See the [Greek laptop tests](docs/TEST-v2.6-el.md).

## Claude Chat and Code · Δύο διακόπτες

Both switches start **ON**. Upgrades keep previous mute settings. On Windows sensor installs the two switches mute their corresponding profiles and sources. Both off stops monitoring. Toggling leaves MCP registration in place and does not restart Claude Desktop. In earlier builds turning Chat off removes the Claude Desktop entry and turning it on restores registration. Code works independently.

| Switch | Notifications | Windows Start menu or macOS / Linux desktop |
|---|---|---|
| A · Claude Chat | Chat profiles in 2.6 and calls to the `notify_user` MCP tool from Claude Desktop, local Cowork where available, and other MCP clients | **Alektor Chat ON** / **Alektor Chat OFF** |
| B · Code | Coding profiles in 2.6 and CLI hooks or notification adapters | **Alektor Code ON** / **Alektor Code OFF** |

**Ελληνικά** · Το Alektor βρίσκει τις υποστηριζόμενες εφαρμογές και ρυθμίζει τις ειδοποιήσεις χωρίς τερματικό. Οι διακόπτες **Chat** και **Code** λειτουργούν ανεξάρτητα από το εικονίδιο ή την Έναρξη. Στα Windows με αισθητήρα 2.6 οι αλλαγές δεν κλείνουν το Claude. Στην παλιότερη έκδοση ο διακόπτης Chat προσθέτει ή αφαιρεί το Alektor από το Claude Desktop. Αν το Claude είναι ανοιχτό στα Windows, αποθήκευσε την εργασία σου. **Με ένα OK το Alektor κλείνει αυτόματα το Claude Desktop και το ανοίγει ξανά μετά την αλλαγή.** Αν η εφαρμογή μείνει στο παρασκήνιο για τέσσερα δευτερόλεπτα, το Alektor τερματίζει τις αναγνωρισμένες διεργασίες της. Μια εργασία σε εξέλιξη μπορεί να διακοπεί. Το Claude Code CLI εξαιρείται. Αν χαθεί η ρύθμιση, γίνεται μία δεύτερη προσπάθεια.

Η τελική σύνοψη ξεχωρίζει **επιβεβαιωμένη επικοινωνία**, **ρύθμιση που περιμένει πρώτη επικοινωνία**, εκκρεμότητες και αποτυχίες. Μετά τη σύνδεση στα Windows και κάθε πέντε λεπτά, όσο λειτουργεί το εικονίδιο, το Alektor ξαναψάχνει για νέες εφαρμογές και επαναφέρει ρυθμίσεις που χάθηκαν. Ο αυτόματος έλεγχος δεν κλείνει εφαρμογές. Για αλλαγές στο ανοιχτό Claude περιμένει τον επόμενο έλεγχο με την εφαρμογή κλειστή.

### Automatic discovery and verification

Windows checks every direct profile containing `claude_desktop_config.json` in **`%LOCALAPPDATA%\Claude-Data\*`** first. Claude Desktop 19.9903.1 MSIX used `Claude-Data\claude_pzs8sxrjxfjjc` on the reported Windows 11 installation. The name is discovered. The legacy `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude` and `%APPDATA%\Claude` locations are fallbacks. macOS uses `~/Library/Application Support/Claude`.

Alektor validates the JSON, backs up each distinct Claude file in `~/.alektor/backups` and edits only `mcpServers.alektor` with an atomic replacement. Other settings keep their original bytes, including large numeric IDs. It refuses invalid JSON and unrelated entries with the same name. The tray also has **Repair Claude Chat**.

**Save running tasks first.** In builds without a sensor, Windows setup and Chat changes ask once before restarting Claude Desktop. An upgrade reloads the running MCP server even when the configuration file is unchanged. Alektor requests a normal close on the app's windows. After four seconds it can end remaining processes with the verified Desktop executable, owner and Windows session. A running task may be interrupted. Claude Code CLI processes and unrelated children are excluded. If the identity or exit cannot be confirmed, the update stops. Alektor reloads settings after shutdown, reopens the previously running app, checks the entry and retries once on a rewrite.

At Windows sign-in the tray starts a hidden check after 30 seconds, then checks every five minutes for new clients and settings lost to updates. It waits for a check when Claude is closed to change that file in the background. Exit stops the checks. Background checks never close apps.

The installer distinguishes actual contact from local verification. A successful local MCP probe launches only Alektor and checks `initialize` and `tools/list`. Host contact requires an external MCP handshake and tool listing or an observed hook invocation. Alektor records a local timestamp, without the chat content. Many clients connect only on first use, allow tools only after consent, or expose no local configuration. No common MCP API can install tools into every app, check every remote session or force a model to call a tool.

The tool requests a short message and the known chat URL at every task end and before any approval or input request. Claude decides whether to call it. Host policy, disabled tools and remote sessions can prevent access to a local server. Local Code tabs may also expose the Desktop MCP tool. An explicit MCP call uses Chat even there, and can duplicate an automatic Code hook alert.

Sources — [Anthropic's Desktop data locations](https://claude.com/docs/cowork/hipaa-setup#where-cowork-stores-data), [Claude Desktop local servers](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop), [MCP configuration](https://modelcontextprotocol.io/docs/develop/connect-local-servers), [Windows AppData redirection](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes#appdata-operations-on-windows-10-version-1903-and-later). [MCP bundles](https://claude.com/docs/connectors/building/mcpb) require an installation step in Claude. Alektor uses the supported local JSON configuration directly.

## CLI setup

Node.js 18+ · zero runtime npm dependencies · [MIT](LICENSE) · [Andreas Kariavoulas](https://akariavoulas.github.io/apps/)

```sh
npm install -g github:akariavoulas/alektor#codex/alektor-v2
alektor setup
alektor desktop-install
alektor phone
alektor test
alektor doctor
```

`setup [chat|claude|codex|gemini|qwen|copilot|aider|opencode|amp|mcp|all]` merges settings. `desktop-install` adds the tray and clickable toast handler on Windows, or shortcuts on macOS and Linux. `doctor` prints the Claude.exe status on Windows, each discovered config path and the Alektor entry status, plus per-agent hook and MCP checks. It sends **one labeled test per detected agent** unless muted. Use `alektor doctor --no-test` for diagnostics without alerts. A test checks delivery. Trigger a real task in the agent to verify that it trusts and runs the hook.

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
- [Gemini CLI](https://geminicli.com/docs/hooks/reference/) uses `Notification` for tool permissions and `AfterAgent` for completion. [Qwen Code](https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/hooks.md) uses `PermissionRequest` and `Stop` in the user's settings.
- [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/hooks-reference) uses `agentStop` and interactive `notification` prompts in `~/.copilot/hooks/alektor.json` or under `COPILOT_HOME`. [Aider](https://aider.chat/docs/usage/notifications.html) uses the single ready-for-input notification in `~/.aider.conf.yml`. Existing notification overrides are kept.
- [OpenCode](https://opencode.ai/docs/plugins/) and [Amp](https://www.npmjs.com/package/@ampcode/plugin) use local adapters in `~/.config/{opencode,amp}/plugins/alektor.js` or under `XDG_CONFIG_HOME`. OpenCode watches busy-to-idle, questions and permissions. Amp watches successful agent endings and, where available, the awaiting-approval state. Only fixed event codes leave these plugins. Installation preserves unrelated files. Edited adapters need manual review on uninstall. Host versions, plugin policies and project overrides can prevent delivery.
- The installer checks user configuration roots, installed app folders, command paths, Windows package data and editor profiles. It handles Claude Desktop, Cursor, Windsurf, Gemini CLI, Grok Build, Copilot CLI, VS Code / Copilot, Insiders, VSCodium, Cline, Roo Code, Kilo Code, Antigravity, Qwen Code, Kiro, LM Studio, Amazon Q and [Zed](https://zed.dev/docs/ai/mcp). VS Code and Zed can use JSON with comments.
- Other local clients can be discovered through existing `mcp.json`, `.mcp.json`, `mcp_config.json` or `mcp-config.json` files containing an `mcpServers` object under app configuration roots and their profiles. Alektor does not scan arbitrary projects. Unsupported storage formats, admin policy, disabled hooks, existing custom commands and isolated cloud apps can limit automation. Codex may require trust in `/hooks`.
- For a client without hooks, ask the agent to call `notify_user` with `event` set to `approval` or `done`, plus `message` and the session `url` when available. Avoid requesting a second MCP notification when hooks already handle the same event.

## Tap to return · Πάτησε για επιστροφή

In the Windows 2.6 sensor build, exact phone links below require the optional setting and a supported source. Window-only observations use the source window on the computer and the service home on the phone.

**VS Code, Cursor και Windsurf** · Αν το παράθυρο υπάρχει, το Alektor το επαναφέρει και το φέρνει μπροστά, ακόμη κι αν άλλαξε ο τίτλος. Δεν ζητά να ανοίξει ξανά ο φάκελος. Αν το πρόγραμμα είναι κλειστό, μπορεί να ανοίξει τον τοπικό φάκελο του έργου. Εξαιρούνται ο προσωπικός φάκελος και η ρίζα του δίσκου.

**Claude Code στο κινητό** · Με ενεργή σύνδεση Remote Control, το Claude Code 2.1.199 και νεότερο δίνει στο hook το αναγνωριστικό της συνεδρίας. Το πάτημα οδηγεί εκεί. Αν λείπει έγκυρο αναγνωριστικό ή σύνδεσμος, ανοίγει η λίστα Code. Στο `alektor.log`, το `code-session` σημαίνει ότι στάλθηκε συγκεκριμένη συνεδρία και το `code-list` ότι στάλθηκε η λίστα.

**Στο κινητό** · Πάτησε την ειδοποίηση ή το **Open**. Το Claude ανοίγει με `claude://` όταν λείπει η διεύθυνση της συνομιλίας. Το Claude Code ανοίγει με `claude://code` ή με τον σύνδεσμο της απομακρυσμένης συνεδρίας. Αν ξέρουμε τη συγκεκριμένη συνομιλία, χρησιμοποιούμε το HTTPS της, γιατί δεν υπάρχει τεκμηριωμένη διαδρομή κινητού για συγκεκριμένο chat. Το iOS μπορεί τότε να ανοίξει Safari. Στη δοκιμαστική έκδοση με αισθητήρα, το Open για ChatGPT και Codex ζητά την εφαρμογή ChatGPT στο iPhone. Το Web ανοίγει τη διεύθυνση HTTPS.

**Στον υπολογιστή** · Το πάτημα προτιμά την εγκατεστημένη εφαρμογή. Το Claude Desktop ανοίγει τη γνωστή συνομιλία ή τις πρόσφατες. Αν δεν υπάρχει σύνδεσμος εφαρμογής, το Alektor αναζητά το παράθυρο ή την εγκατεστημένη εφαρμογή πριν δοκιμάσει τον browser. Αν βλέπεις ήδη το παράθυρο, το πάτημα κλείνει την ειδοποίηση.

**Windows** · Όταν δουλεύεις αλλού, η ειδοποίηση ζητά από τα Windows να μείνει ανοιχτή μέχρι να την πατήσεις ή να την κλείσεις. Αν το Alektor δεν επιβεβαιώσει την εμφάνισή της, εμφανίζει κάρτα πάνω από τα παράθυρα χωρίς χρονικό όριο. Μόνο όταν το παράθυρο της εργασίας είναι ήδη μπροστά, η ειδοποίηση είναι σύντομη και η κάρτα κλείνει σε πέντε δευτερόλεπτα. Το αρχείο `%USERPROFILE%\.alektor\alektor.log` καταγράφει τα στάδια και τους κωδικούς σφάλματος χωρίς τα μηνύματα, τα URL ή το ιδιωτικό topic.

**Phone** · Alektor sends the same destination in ntfy's [Click and X-Click headers, JSON click field](https://docs.ntfy.sh/publish/#click-action) and **Open** action. On [iOS](https://github.com/binwiederhier/ntfy-ios/blob/main/ntfy/App/AppDelegate.swift) and [Android](https://github.com/binwiederhier/ntfy-android/blob/main/app/src/main/java/io/heckel/ntfy/msg/NotificationService.kt), ntfy hands the URI to the OS. An app scheme needs a compatible installed app. A tap cannot guarantee a second attempt if the handler is missing. HTTPS may open in a browser.

On Windows sensor installs the new iPhone destinations use the app roots listed in [Dictus](https://github.com/getdictus/dictus-ios/blob/2a4959bad555a34f43e9daade9f929fd5c92997c/DictusCore/Sources/DictusCore/KnownAppSchemes.swift) and [VivaDicta](https://github.com/n0an/VivaDicta/blob/main/VivaDicta/VivaDictaApp.swift). ChatGPT and Codex use `https://chatgpt.com/#native`, a universal link that the ChatGPT app [declares](https://chatgpt.com/.well-known/apple-app-site-association). iOS opens the app, or Safari when it is missing. With exact links enabled, a known `chatgpt.com/c/…` conversation or `chatgpt.com/codex/tasks/…` task is sent instead and opens in the app. Gemini uses `gemini-app://`, Perplexity uses `perplexity-app://`, Grok uses `grok://` and GitHub Copilot uses `github://`. These third-party mappings can change. Microsoft Copilot, M365 Copilot and other services with no verified scheme keep HTTPS. Android users can set `"phonePlatform": "android"` in Settings to use HTTPS App Links for these services. The phone decides whether an installed app handles HTTPS. The default `"ios"` adds a separate **Web** action alongside the new app schemes. If the app is missing, use Web. Exact links are opt-in and require a compatible source. An app root cannot identify a Codex task.

| Source | Phone | Computer |
|---|---|---|
| Claude Desktop Chat, Cowork | [Claude mobile](https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link) via `claude://` without a chat URL. Keep an exact conversation HTTPS link when known. No mobile chat-specific scheme is assumed. | [Claude Desktop](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link) via `claude://claude.ai/chat/<id>` or `claude://claude.ai/recents`. MCP can supply `url` or `conversation_id`. |
| Claude Code | `claude://code/<session-id>` for [Remote Control](https://code.claude.com/docs/en/remote-control) or [cloud sessions](https://code.claude.com/docs/en/env-vars). Otherwise `claude://code`. Local UUIDs stay local. | Use the Code app link or a supplied terminal or editor route. Support for opening Code inside Claude Desktop depends on the installed version. |
| Codex app, CLI and ChatGPT | On sensor installs, the iPhone tap and Open action use the universal link `https://chatgpt.com/#native`, or the exact conversation or task link when exact links are enabled and the source supplies one. Web uses the supplied eligible HTTPS link or the app home. Other installs keep HTTPS. | Open [`codex://threads/<uuid>`](https://github.com/openai/codex/blob/main/codex-rs/tui/src/thread_links.rs) when a local thread ID is known, even if a different web URL was supplied. Otherwise prefer the app or terminal. |
| Cursor, Windsurf, VS Code and Copilot | The task URL or [Cursor](https://cursor.com/), [Windsurf](https://windsurf.com/), [VS Code](https://code.visualstudio.com/) or [Copilot](https://github.com/copilot). | Restore and focus the existing editor. If no window is found, launch the installed editor with a verified local project folder when possible. |
| Gemini CLI, Grok and other local agents | A supplied task URL, [Gemini](https://gemini.google.com/app), [Grok](https://grok.com/) or the known service home. | Focus the source window or terminal when available. |

**Remote Control** · Claude Code 2.1.199+ supplies [`CLAUDE_CODE_BRIDGE_SESSION_ID`](https://code.claude.com/docs/en/env-vars) to [hooks](https://code.claude.com/docs/en/hooks) while connected. Alektor checks that ID, then [`CLAUDE_CODE_REMOTE_SESSION_ID`](https://code.claude.com/docs/en/cloud-environments#link-output-back-to-the-session) for cloud sessions, then a remote `session_id` in the event. A `cse_` ID becomes `session_` for the transcript. An exact [mobile Code link](https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link) takes precedence over a generic Code link. The log shows `code-session` or `code-list` without recording the ID. Claude may show the list if the session is unknown.

**Editor clicks** · A matching window ends the search even if the title changed or Windows declined focus. Alektor never sends an editor file URI to an external protocol handler. For a closed editor it can pass the hook's project directory as a [normal launch argument](https://github.com/microsoft/vscode-docs/blob/main/docs/configure/command-line.md). Home directories, drive roots, inaccessible folders and paths from MCP links are excluded. A launcher that cannot accept a folder just starts the app.

Hooks accept `session_url`, `thread_url`, `task_url`, `CLAUDE_CODE_SESSION_URL`, `CODEX_TASK_URL`, `CODEX_THREAD_URL` and `ALEKTOR_URL`. Other clients can supply `home_url` or `ALEKTOR_HOME_URL`. Setup marks Claude Desktop with `ALEKTOR_MCP_SOURCE=claude-chat`. An unidentified client or manual test without a valid URL uses [Alektor's page](https://github.com/akariavoulas/alektor). Desktop-only URIs and folder names stay local.

**Windows delivery** · Setup and tray startup repair the Start menu shortcut for `Alektor.Notify` and register `alektor-open`. Background or unknown sources request a long reminder. Windows controls native banner retention. If Alektor cannot confirm the banner text, it opens a topmost card until you click the text or **X**. Only a verified foreground match gets a short banner or a five-second card. A locked desktop or system policy can limit visibility.

**Desktop activation** · A one-time token records the destination. Alektor prefers the registered app route, the source window or a local launcher, then a browser if it cannot find the app. A custom installation outside the OS app registry or unavailable desktop tools can prevent detection.

For diagnostics open `~/.alektor/alektor.log`. Match the same bracketed ID across sound, phone requests, toast submission, visibility checks, fallback and activation. Look for `banner confirmed` or `card visible and topmost`. The log records error codes without alert text, links, activation tokens or topics. Alektor keeps one previous log at around 1 MiB.

macOS uses [terminal-notifier](https://github.com/julienXX/terminal-notifier#-execute-command) or a native notification. Linux uses `notify-send` with actions, `wmctrl` and `xprop` on X11. Clicking checks for the source window first. An already active match dismisses the notification. PID, window title, project and application help identify the window. Accessibility restrictions, Wayland, a missing handler or notification permissions can limit clicks or visibility.

**Privacy** · The automatic sensor path in Windows 2.6 uses the privacy limits above. With manual notifications, cloud hooks or installations without the sensor, the server sees the topic, alert text and task link, which can include a command or Codex's last message. Anyone who knows a public ntfy topic may read or send alerts. Use a private server for sensitive work. QR codes are generated locally.

## Optional: report Alektor's own crashes to your Vigla

Crash reporting is **off by default**. Alektor has no built-in collector or ingest key. To opt in on this machine, use your own [Vigla](https://github.com/akariavoulas/vigla) collector's HTTPS origin and public ingest key.

```sh
alektor vigla on --endpoint <https-origin> --key <public-ingest-key>
alektor vigla status
alektor vigla off
```

`on` saves the setting in your private `~/.alektor/config.json`. `off` removes it. `alektor status` also shows the state. Only loopback tests on `127.0.0.1` or `localhost` may use HTTP.

On failure, Alektor sends the public key and one fixed category (uncaught exception, unhandled rejection, alert delivery failure or sensor startup failure). Vigla adds the timestamp, random event and session IDs, session age, Alektor version, `production`, Node platform and SDK version, OS, server and online flags, and event type and format version. The collector can see the connection IP. No error text, stack traces, paths, agents, chats, window titles, ntfy topics, Bark keys or tokens are included. Delivery is best effort, with no heartbeat or disk queue.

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
alektor config barkKey https://api.day.app/your-key/   # iPhone: the address the Bark app shows
alektor config phonePlatform android                    # Android phone: ntfy links and delivery
alektor config phonePlatform both                       # iPhone with Bark and Android with ntfy together
alektor config labelUpdates false                       # Windows sensor: never fetch newer control names
```

Environment overrides include `ALEKTOR_MODE`, `ALEKTOR_BEEPS`, `ALEKTOR_TOPIC`, `ALEKTOR_SERVER`, `ALEKTOR_LANG`, `ALEKTOR_MIN_SECONDS`, `ALEKTOR_REPEAT` and `ALEKTOR_REPEAT_GAP`. Switches use `~/.alektor/off-chat` and `~/.alektor/off-code`. Global mute still uses `~/.alektor/off`. Configured mode `off` mutes all channels. Manual notifications and Test work when either switch is on. Exit closes the Windows tray only.

Remove Alektor through Windows Installed Apps, the macOS Uninstall shortcut or `~/.alektor/uninstall.command` on Linux. For npm installs run `alektor uninstall` then `npm uninstall -g alektor`. Claude snapshots are private files under `~/.alektor/backups`. Older locations and other clients also retain `.alektor-backup` copies. Backups can contain private settings. Uninstall restores unchanged files exactly and removes Alektor entries from files edited later. Private settings remain for reuse. Remove committed cloud hooks separately.

## Development

Run `npm test` with Node.js 18.20 or newer. Tests use temporary homes, local servers and a test-only preload to track detached workers. Teardown closes MCP sessions and waits for pending writers before removing each profile. The timing tests measure hook return, first HTTP receipt and WAV player start against a two-second target. Actual phone arrival and audible playback require a device test. Local hooks launch delivery in the background. Sound and push run in parallel. Each POST has a 1.5 s timeout and one retry on network or transient server failures. A lost acknowledgement can cause duplicate delivery.

On Linux with NSIS, zip and unzip installed, run `npm ci --ignore-scripts && npm run build && node --test test/installers.test.js`. The only development dependency encodes QR codes for installers. The local build writes installers to `dist/` for a future release. It has read-only repository permissions.
