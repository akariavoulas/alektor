# Changelog

## 2.0.0 — Unreleased

- Added immediate Claude permission alerts, separate subagent durations and standalone HTTPS project hooks for single-repository cloud sessions.
- Added per-agent diagnostics, Grok Build and GitHub Copilot MCP registration, and session links in ntfy and desktop notifications.
- Added ON/OFF controls, a Windows tray and Start shortcuts, macOS and Linux desktop shortcuts, and bilingual installers with local QR generation and backup restoration.
- Moved local delivery to background workers. Push and sound run in parallel with bounded network timeouts and one transient retry. Default approvals still send two urgent alerts one second apart. Completed tasks send one high-priority alert.
- Added cross-platform tests and installer builds. Node.js 18+, MIT, no runtime npm dependencies.
