# Changelog

## 2.6.0 — Unreleased

- Add a Windows sensor with UI Automation, optional signed notification identity, local task tracking, and English/Greek diagnostics. Chat and Code also control monitoring without restarting Claude.
- Keep sensor event text local and discard it after classification. Windows sensor installations redact automatic hook and MCP phone alerts too. Exact phone conversation links are opt-in.
- See the [Greek laptop test](docs/TEST-v2.6-el.md) and [Windows build and signing steps](docs/BUILD-v2.6.md). Live coverage depends on the application exposing suitable signals.

## 2.5.1 — Unreleased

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
