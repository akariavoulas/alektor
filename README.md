# 🐓 Alektor

**Wake the human.** Alektor beeps on your computer *and* buzzes your phone when your AI agent finishes a task or stops to wait for your approval, so you can walk away, take a nap, or do something else without the agent sitting idle for hours.

*Alektor* (Ἀλέκτωρ) is the ancient Greek word for the rooster: the one that wakes everybody up.

- 🔔 **Computer:** a soft "tik-tik-tik" (5 beeps by default) plus a desktop popup. Works on **Windows, macOS and Linux**.
- 📳 **Phone:** a push notification that **vibrates** (iPhone & Android) through the free, open-source [ntfy](https://ntfy.sh) app. Approval requests are sent as *urgent* alerts.
- 🤖 **Automatic for Claude Code and OpenAI Codex.** It uses their built-in hooks, so it fires every time. You don't have to remember to ask, and it even fires when the agent is paused waiting for permission.
- 🧩 **MCP server** with a `notify_user` tool for any other agent (Cursor, Claude Desktop, Windsurf, Cline, VS Code, …).
- ⏱️ It tells you how long the task took, and stays quiet for quick replies (configurable).
- 🪶 **Zero dependencies.** One file, Node.js 18+. MIT licensed, free forever.

> Laptops have no vibration motor, so on the computer Alektor uses sound. Vibration happens on your phone.

---

## Quick start (2 minutes)

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install -g github:akariavoulas/alektor
alektor setup
```

`setup` will:
1. create your settings in `~/.alektor/` with a **secret random topic** for your phone,
2. add hooks to **Claude Code** (`~/.claude/settings.json`) and **Codex** (`~/.codex/config.toml`). Your existing settings are kept, and a backup is saved next to each file,
3. print the MCP config for other agents and the phone instructions.

Then restart Claude Code / Codex.

### Phone (vibration)

1. Install the free **ntfy** app ([App Store](https://apps.apple.com/app/ntfy/id1625396347) / [Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy)).
2. Tap **+** → *Subscribe to topic* → paste the topic shown by `alektor phone`.
3. Run `alektor test`. Your computer beeps and your phone buzzes.

Keep your topic secret: anyone who knows it can send you alerts. You can use your own ntfy server too (`alektor config ntfyServer https://your-server`).

---

## What triggers an alert

| Agent | Task finished | Needs approval / input |
|---|---|---|
| Claude Code | ✅ `Stop` hook (with duration) | ✅ `Notification` hook (permission prompts, waiting for input) |
| OpenAI Codex | ✅ `notify` (with the agent's last message) | ✅ when Codex reports an approval event |
| Any MCP agent | ✅ agent calls `notify_user` | ✅ agent calls `notify_user` with `event: "approval"` |
| Scripts / CI | `alektor notify "Build done"` | `alektor notify --event approval "Need you"` |

### Other agents (MCP)

```bash
alektor mcp-config
```

Paste the printed block into your agent's MCP settings (Cursor `~/.cursor/mcp.json`, Claude Desktop `claude_desktop_config.json`, etc.). Then add to your agent's rules/instructions:

> When you finish a long task, or before you stop to wait for my approval, call the `notify_user` tool.

---

## Settings

```bash
alektor config                 # show settings
alektor config mode sound      # both | sound | push | off
alektor config beeps 4         # number of "tik" beeps
alektor config minSeconds 60   # only alert "done" for tasks longer than 60s (0 = always)
alektor config language el     # en | el (Greek)
```

Environment variables override settings: `ALEKTOR_MODE`, `ALEKTOR_BEEPS`, `ALEKTOR_TOPIC`, `ALEKTOR_SERVER`, `ALEKTOR_LANG`, `ALEKTOR_MIN_SECONDS`.

## Commands

```
alektor setup [claude|codex|all]   Install + hook into Claude Code / Codex
alektor test                       Send a test alert
alektor notify [message] [--event done|approval|info] [--title T]
alektor phone                      Show phone setup
alektor config [key value]         Show or change settings
alektor mcp                        Run as MCP server (tool: notify_user)
alektor mcp-config                 Print MCP config for other agents
```

## Uninstall

Remove the `alektor` entries from `~/.claude/settings.json` (hooks) and the `notify = [...] # alektor` line from `~/.codex/config.toml`, delete `~/.alektor/`, then run `npm uninstall -g alektor`.

## How it works

- **Sound:** Alektor generates a short beep WAV and plays it with what your OS already has: PowerShell `SoundPlayer` on Windows, `afplay` on macOS, `paplay` / `pw-play` / `aplay` on Linux. If none of these works, it falls back to the terminal bell.
- **Phone:** one HTTPS request to ntfy (`priority 5` = urgent for approvals, `4` for finished tasks).
- **Privacy:** no account, no tracking. Only the alert's title and short message are sent, and only to the ntfy server you choose.

## Contributing

Issues and pull requests are welcome. Run the tests with `npm test`.

## License

[MIT](LICENSE). Free for everyone, forever.

---

## 🇬🇷 Στα ελληνικά

**Το Alektor ξυπνάει τον άνθρωπο.** Μόλις ο AI agent σου (Claude Code, Codex, Cursor ή όποιος άλλος) τελειώσει μια εργασία ή σταματήσει για να περιμένει την έγκρισή σου, ο υπολογιστής κάνει «τικ-τικ-τικ» και το κινητό σου δονείται. Έτσι μπορείς να κοιμηθείς ή να κάνεις άλλες δουλειές χωρίς να μένει ο agent κολλημένος για ώρες.

**Εγκατάσταση:**

```bash
npm install -g github:akariavoulas/alektor
alektor setup
```

**Κινητό:** κατέβασε τη δωρεάν εφαρμογή **ntfy**, πάτα **+** και γράψε το «topic» που δείχνει η εντολή `alektor phone`. Μετά τρέξε `alektor test`.

**Ελληνικά μηνύματα:** `alektor config language el`

Δωρεάν, ανοιχτού κώδικα, για όλους.
