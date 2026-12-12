'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

function windows(action, env = {}) {
  const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
    '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'claude.ps1'), action], {
    windowsHide: true, encoding: 'utf8', env: { ...process.env, ...env },
    timeout: action === 'status' ? 10000 : action === 'open' ? 25000 : undefined,
  });
  if (r.status !== 0) throw new Error('Αποτυχία ελέγχου του Claude Desktop (' + action + ').');
  return r.stdout.trim();
}
const controller = process.platform === 'win32' ? {
  running: () => windows('status') === 'running',
  close(retry) {
    const target = windows('close', {
      ALEKTOR_DIALOG: (retry ? 'Το Claude άλλαξε τη ρύθμιση. Θα γίνει μία ακόμη προσπάθεια.\n\n' : '') +
        'Το Claude Desktop είναι ανοιχτό. Αποθήκευσε την εργασία σου. Με το OK το Alektor θα το κλείσει για τη ρύθμιση και θα το ανοίξει ξανά.',
      ALEKTOR_QUIT: 'Το Claude παραμένει ανοιχτό. Επίλεξε Έξοδο (Quit) από το εικονίδιό του δίπλα στο ρολόι και πάτησε OK.',
    });
    if (target === 'cancel') throw new Error('Ακυρώθηκε η αλλαγή στο Claude Desktop.');
    return target;
  },
  reopen: target => windows('open', { ALEKTOR_REOPEN: target }),
  message: text => windows('message', { ALEKTOR_DIALOG: text }),
} : null;

// Re-discover and read the files after shutdown AND after startup. A new
// Claude build may have moved the profile or saved changes during shutdown.
function synchronize({ host = controller, plan, verify, silent = false, reload = false }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let changes = plan();
    if ((changes.length || reload) && host?.running()) {
      if (silent) return 'pending';
      const target = host.close(attempt);
      try {
        if (host.running()) throw new Error('Το Claude Desktop παραμένει ανοιχτό.');
        changes = plan();
        for (const apply of changes) apply();
      } finally {
        if (target) host.reopen(target);
      }
    } else {
      for (const apply of changes) apply();
    }
    if (verify()) return attempt ? 'retried' : 'ok';
    if (!attempt && !silent) console.error('Το Claude άλλαξε τη ρύθμιση. Νέος έλεγχος και μία επανάληψη.');
  }
  throw new Error('Το Claude Desktop δεν διατήρησε τη ρύθμιση μετά από δύο προσπάθειες.');
}

module.exports = { controller, synchronize };
