# 🐓 Alektor

**Wake the human.** Alektor beeps on your computer *and* buzzes your phone when your AI agent finishes a task or stops to wait for your approval, so you can walk away, take a nap, or do something else without the agent sitting idle for hours.

*Alektor* (Ἀλέκτωρ) is the ancient Greek word for the rooster: the one that wakes everybody up.

- 🔔 **Computer:** a soft "tik-tik-tik" (5 beeps by default) plus a desktop popup. Works on **Windows, macOS and Linux**.
- 📳 **Phone:** a push notification that **vibrates** (iPhone & Android) through the free, open-source [ntfy](https://ntfy.sh) app. Approval requests are sent as *urgent* alerts.
- 🤖 **Automatic for Claude Code, OpenAI Codex and Google Gemini CLI.** It uses their built-in hooks, so it fires **every single time** the agent asks for approval or finishes, whether it ran 1 second or 10 hours. You don't have to remember to ask.
- 🧩 **Works with every AI company's agents:** an MCP server with a `notify_user` tool is added automatically to Cursor, Claude Desktop, Windsurf and Gemini CLI, and you can add it to any other MCP agent (Grok, Copilot, Cline, Continue, Zed, …). Agents without MCP can simply run `alektor notify`.
- ⏱️ It tells you how long the task took.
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
2. add hooks to the agents it finds: **Claude Code** (`~/.claude/settings.json`), **Codex** (`~/.codex/hooks.json` + `~/.codex/config.toml`) and **Gemini CLI** (`~/.gemini/settings.json`),
3. register the `notify_user` MCP tool in **Cursor**, **Claude Desktop**, **Windsurf** and **Gemini CLI** if they are installed,
4. print the phone instructions.

Your existing settings are kept, and a backup is saved next to each file. Then restart your agents. **Codex only:** type `/hooks` once and trust the alektor hook (Codex asks you to approve new hooks).

### Phone (vibration)

1. Install the free **ntfy** app ([App Store](https://apps.apple.com/app/ntfy/id1625396347) / [Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy)).
2. Tap **+** → *Subscribe to topic* → paste the topic shown by `alektor phone`.
3. Run `alektor test`. Your computer beeps and your phone buzzes.

**Approvals ring 3 times:** each approval request sends 3 phone alerts, 4 seconds apart, and each one rings and vibrates. Change it with `alektor config approvalRepeat 5` or `alektor config repeatGapSeconds 10`.

**Volume:** the beeps play at the volume you set on your computer, and the phone alert at your phone's notification volume. Just use the normal volume buttons. Approvals are sent as *urgent* alerts, which use the strongest vibration pattern the phone allows.

**Sound, vibration or both?** The phone decides this, not the computer:
- **iPhone:** put the phone on silent (switch / Action button) for vibration only. Change sound and banners in *Settings → Notifications → ntfy*.
- **Android:** in the ntfy app open your topic → *Notification settings* and choose sound and/or vibration for each priority (approvals are sent as *urgent*, finished tasks as *high*).

Keep your topic secret: anyone who knows it can send you alerts. You can use your own ntfy server too (`alektor config ntfyServer https://your-server`).

---

## What triggers an alert

| Agent | Task finished | Needs approval / input |
|---|---|---|
| Claude Code | ✅ `Stop` hook (with duration) | ✅ `Notification` hook (permission prompts, waiting for input) |
| OpenAI Codex | ✅ `notify` (with the agent's last message) | ✅ `PermissionRequest` hook |
| Google Gemini CLI | ✅ `AfterAgent` hook | ✅ `Notification` hook (tool permission) |
| Cursor, Claude Desktop, Windsurf, Grok, Copilot, any MCP agent | ✅ agent calls `notify_user` | ✅ agent calls `notify_user` with `event: "approval"` |
| Any other hook system (JSON on stdin) | `alektor hook generic` | `alektor hook generic` |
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
alektor config minSeconds 60   # optional: alert "done" only for tasks longer than 60s (default 0 = always)
alektor config language el     # en | el (Greek)
```

Environment variables override settings: `ALEKTOR_MODE`, `ALEKTOR_BEEPS`, `ALEKTOR_TOPIC`, `ALEKTOR_SERVER`, `ALEKTOR_LANG`, `ALEKTOR_MIN_SECONDS`.

## Commands

```
alektor setup [claude|codex|gemini|mcp|all]   Install + hook into your agents
alektor uninstall                  Remove all alektor hooks / MCP entries
alektor test                       Send a test alert
alektor notify [message] [--event done|approval|info] [--title T]
alektor phone                      Show phone setup
alektor config [key value]         Show or change settings
alektor mcp                        Run as MCP server (tool: notify_user)
alektor mcp-config                 Print MCP config for other agents
```

## Uninstall

```bash
alektor uninstall          # removes only alektor's entries, your own settings stay
npm uninstall -g alektor
```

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

**Το Alektor ξυπνάει τον άνθρωπο.** Κάθε φορά που ο AI agent σου (Claude Code, Codex, Gemini, Cursor, Grok ή όποιος άλλος) ζητάει έγκριση ή τελειώνει μια εργασία, όσο κι αν κράτησε, ο υπολογιστής κάνει «τικ-τικ-τικ» και βγάζει μήνυμα, και το κινητό σου χτυπάει και δονείται. Έτσι μπορείς να κοιμηθείς ή να κάνεις άλλες δουλειές χωρίς να μένει ο agent κολλημένος για ώρες.

**Εγκατάσταση:**

```bash
npm install -g github:akariavoulas/alektor
alektor setup
```

**Κινητό:** κατέβασε τη δωρεάν εφαρμογή **ntfy**, πάτα **+** και γράψε το «topic» που δείχνει η εντολή `alektor phone`. Μετά τρέξε `alektor test`. Αν θέλεις μόνο δόνηση, βάλε το κινητό στο αθόρυβο (iPhone) ή διάλεξέ το στις ρυθμίσεις του ntfy (Android).

**Εγκρίσεις:** κάθε αίτηση έγκρισης στέλνει 3 ειδοποιήσεις στο κινητό, με 4 δευτερόλεπτα διαφορά, και κάθε μία χτυπάει και δονείται.

**Ένταση:** ρυθμίζεται από την ένταση του υπολογιστή και του κινητού. Οι εγκρίσεις στέλνονται ως «επείγουσες», με τη δυνατότερη δόνηση που επιτρέπει το κινητό.

**Ελληνικά μηνύματα:** `alektor config language el`

Δωρεάν, ανοιχτού κώδικα, για όλους.
