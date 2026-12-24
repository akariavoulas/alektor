# Changelog

## 2.6.2 — 2026-12-24

- Add optional reports of Alektor's own Node crashes, alert delivery failures and sensor startup failures to a user-configured Vigla collector. Reporting is off by default. Use `alektor vigla status` to check it and `alektor vigla off` to remove the setting.

## 2.6.1 — 2026-12-19

- Keep a Claude Desktop turn when UI Automation briefly loses an element at the end of a reply (0x80040201). The helper retries for up to eight seconds and reports why a turn was dropped. Before, that moment discarded the turn and no alert came.
- Recognise running, finished and waiting for approval from behaviour as well as from exact control names: a stop-type button beside the message box, another button in the place of Send, Send coming back, pairs of allow and deny buttons, and one allow-type button that comes up above the message box during a reply (the Claude app showed only "Allow for this session" for ten minutes without an alert). Read Chat, Code and Cowork from the Claude app's mode switch. A window that stays unreadable is reported as such.
- Prefer the official signal. While a hook reports a turn, the screen reading of the same place is left to it. When a Claude Code turn ends and no hook has spoken, the local session list ends the turn.
- Repair connections without waiting for the five-minute check: at start, when a turn ends without a hook, when a settings file with an Alektor connection changes, and when an agent app restarts or changes version.
- Stay silent for the hidden turn with which the Codex desktop app names a new conversation. Before, the first request of every new conversation gave a "done" alert about three seconds after it was sent, and a second one at the real end.
- Count the Codex `notify` as connected when the Codex desktop app has put its own program first and passes the turn on to Alektor. Before, the installer summary said that the setup of OpenAI Codex was not completed, although the alerts arrived. The line is never edited; when that program or the Node it would start is gone, the summary says so.
- Say when Alektor cannot see an app: one alert per problem per 20 hours for silent hooks, an unreadable app or a helper that stays down. The Windows tray shows an orange icon, the app names in the tooltip and a Health line in the menu.
- Fetch the control names as data from `labels/v1.json` in this repository, at most once a day. Names only, with a schema and size check. The helper checks them again, the broker returns to the previous names when the helper refuses or cannot run with them. `alektor config labelUpdates false` turns the request off.

## 2.6.0 — 2026-12-14

- Add a Windows sensor with UI Automation, optional signed notification identity, local task tracking, and English/Greek diagnostics. Chat and Code also control monitoring without restarting Claude.
- Keep sensor event text local and discard it after classification. Windows sensor installations redact automatic hook and MCP phone alerts too. Exact phone conversation links are opt-in.
- See the [Greek laptop test](docs/TEST-v2.6-el.md) and [Windows build and signing steps](docs/BUILD-v2.6.md). Live coverage depends on the application exposing suitable signals.

## 2.5.1 — 2026-12-13

- Restore the existing VS Code, Insiders, Cursor or Windsurf window on a click, even when its title differs from the hook folder. Avoid external file requests. Only a closed editor can receive a local project directory, excluding home and drive roots.
- Prefer a valid Claude Code Remote Control or cloud session over a generic Code link. Skip invalid IDs and log whether the phone received a session link or the Code list without recording the ID.

## 2.5.0

- Keep Windows reminders and fallback cards open until clicked or dismissed. Use a short alert only for a verified foreground source.
- Use Claude app links for mobile launch and Code sessions. Open known chats in Claude Desktop, prefer local Codex threads and focus or launch installed editors before falling back to the browser.
- Keep exact HTTPS links for individual Claude chats and ChatGPT on phones. Restrict native links to supported routes.
- Close test MCP sessions, HTTP connections and timers, and wait for detached workers before deleting temporary profiles.

## 2.4.0 — Unreleased

- Register and repair the Windows Start menu shortcut for `Alektor.Notify` during setup and tray startup. Check for visible banner text and start a separate clickable, topmost card when Windows cannot confirm it.
- Trace each local delivery in `~/.alektor/alektor.log` without recording message contents, task URLs or topics.
- Mark Claude Desktop MCP calls as Chat. Always send an HTTPS destination in ntfy Click, X-Click and Open, including retries. Use the exact task when supplied, then recent Claude chats or the relevant agent home.
- Start the HTTP timeout and approval repeat interval at dispatch, after the first HTTP client initialization.

## 2.3.0 — Unreleased

- Restart Claude Desktop automatically after one bilingual warning on Windows. Request a graceful close before ending only verified Desktop processes for the current user session. Keep the CLI and unrelated processes running.
- Send exact task URLs or service home links through ntfy. Use canonical Codex thread links and VS Code project paths on desktop without sending local identifiers to the phone.
- Show a clickable Windows card if the toast fails. Route clicks through the source window on Windows, macOS and Linux and dismiss an active match without reopening it.

## 2.2.0 — Unreleased

- Discover Windows Claude Desktop profiles under `Claude-Data` before legacy MSIX and roaming paths. Keep unrelated bytes intact, save private snapshots, refuse invalid configurations and replace files atomically.
- Register and remove Claude Desktop MCP with the Chat switch. Ask before closing a running Windows app, reopen it, verify the saved entry and retry once on a rewrite.
- Detect additional local agents, editor profiles and compatible MCP configuration files. Recheck at Windows sign-in and every five minutes while the tray is running. Defer changes to a running Claude Desktop during silent checks.
- Distinguish observed client contact from local verification in the Greek installer summary. Extend `doctor` with paths, process state and `--no-test`.

## 2.1.0 — Unreleased

- Registered Claude Desktop MCP in Windows MSIX and classic profiles and macOS Application Support. Setup and doctor now verify that the local server advertises `notify_user`. Added Repair Claude Chat to the Windows tray.
- Updated the tool instructions for every task completion and before requests for approval or input, including a short message and the chat link when available.
- Added independent Chat and Code controls in the tray, Start menu, desktop shortcuts and CLI. Both default to ON. Existing mute choices and global controls still work.
- Updated bilingual installers and added a Finder app for macOS.

## 2.0.0 — Unreleased

- Added immediate Claude permission alerts, separate subagent durations and standalone HTTPS project hooks for single-repository cloud sessions.
- Added per-agent diagnostics, Grok Build and GitHub Copilot MCP registration, and session links in ntfy and desktop notifications.
- Added ON/OFF controls, a Windows tray and Start shortcuts, macOS and Linux desktop shortcuts, and bilingual installers with local QR generation and backup restoration.
- Moved local delivery to background workers. Push and sound run in parallel with bounded network timeouts and one transient retry. Default approvals still send two urgent alerts one second apart. Completed tasks send one high-priority alert.
- Added cross-platform tests and installer builds. Node.js 18+, MIT, no runtime npm dependencies.
