'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { home } = require('./alerts.cjs');
const { digest, atomic } = require('./settings');
const dir = path.join(home, 'connections');
const report = path.join(home, 'agents.json');
const installerReport = path.join(home, 'installer-report.json');
const clientId = file => digest(file).slice(0, 24);

// Some hosts identify every extension as the same generic MCP client.
function registeredName(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) return;
  try { return JSON.parse(fs.readFileSync(report, 'utf8')).find(row => row.id === id)?.name; }
  catch { return; }
}

function observe(id) {
  if (!id || !/^[a-z0-9-]+$/.test(id)) return;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Record no chat, command, URL, or user input. This is diagnostic only.
    fs.writeFileSync(path.join(dir, id), '', { mode: 0o600 });
  } catch { /* Diagnostics must not block a notification. */ }
}

function observed(id, file) {
  try {
    return fs.statSync(path.join(dir, id)).mtimeMs >= fs.statSync(file).mtimeMs;
  } catch { return false; }
}

function summarize(rows) {
  const groups = new Map();
  for (const { name, state, id, file } of rows) {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(state === 'ready' && observed(id, file) ? 'seen' : state);
  }
  const lines = ['Alektor · Έλεγχος εφαρμογών'];
  for (const [state, label] of [
    ['seen', 'Επιβεβαιωμένη επικοινωνία'], ['ready', 'Ρυθμίστηκαν, αναμένεται πρώτη επικοινωνία'],
    ['pending', 'Μετά το κλείσιμο της εφαρμογής'], ['off', 'Ανενεργό'], ['failed', 'Δεν ολοκληρώθηκε η ρύθμιση'],
  ]) {
    const names = [...groups].filter(([, values]) => values.includes(state)
      && !(state === 'ready' && values.includes('seen'))).map(([name]) => name);
    if (names.length) lines.push(label + ' · ' + names.join(', '));
  }
  if (!groups.size) lines.push('Δεν εντοπίστηκαν συμβατές εφαρμογές.');
  if (rows.some(row => row.retried)) lines.push('Έγινε δεύτερη προσπάθεια για το Claude Desktop.');
  for (const message of new Set(rows.map(r => r.message).filter(Boolean))) lines.push(message);
  return lines.join('\n');
}
function saveReport(rows, silent) {
  const text = JSON.stringify(rows);
  if (!silent) atomic(installerReport, text);
  if (!fs.existsSync(report) || fs.readFileSync(report, 'utf8') !== text) atomic(report, text);
}
function summary() {
  // A scheduled check while the QR is open must not erase a retry/error.
  const file = fs.existsSync(installerReport) ? installerReport : report;
  const text = summarize(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (file === installerReport) fs.unlinkSync(file);
  return text;
}
module.exports = { registeredName, observe, observed, clientId, saveReport, summary, summarize };
