# Changelog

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
