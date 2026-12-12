'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.dirname(__dirname);
const dist = path.join(root, 'dist');
const stage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'alektor-build-'));
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
fs.mkdirSync(dist, { recursive: true });
try {
  const packed = execFileSync('npm', ['pack', '--silent', '--pack-destination', stage], { cwd: root, encoding: 'utf8' }).trim();
  fs.renameSync(path.join(stage, packed), path.join(stage, 'alektor.tgz'));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: stage, stdio: 'inherit' });
  run('tar', 'xzf', 'alektor.tgz', '--strip-components=1');
  fs.copyFileSync(require.resolve('qrcode-generator'), path.join(stage, 'qrcode.js'));
  fs.writeFileSync(path.join(stage, 'pair.js'), read('pair.js'));
  run('tar', 'czf', 'payload.tgz', 'bin', 'qrcode.js', 'pair.js', 'LICENSE');
  const payload = fs.readFileSync(path.join(stage, 'payload.tgz')).toString('base64').match(/.{1,76}/g).join('\n');
  for (const [platform, file] of [['Darwin', 'Alektor.command'], ['Linux', 'alektor-linux.sh']]) {
    const script = read('unix.sh').replace('@PAYLOAD@', payload).replaceAll('@PLATFORM@', platform);
    fs.writeFileSync(path.join(dist, file), script, { mode: 0o755 });
    run('bash', '-n', path.join(dist, file));
  }
  const app = 'Install Alektor.app';
  const contents = path.join(stage, app, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(contents, 'Info.plist'), read('Info.plist'));
  fs.copyFileSync(path.join(dist, 'Alektor.command'), path.join(contents, 'MacOS', 'install'));
  run('zip', '-qr', 'Alektor-macOS.zip', app);
  fs.copyFileSync(path.join(stage, 'Alektor-macOS.zip'), path.join(dist, 'Alektor-macOS.zip'));
  // Windows PowerShell 5.1 needs a BOM to read the Greek strings.
  fs.writeFileSync(path.join(stage, 'windows.ps1'), '\uFEFF' + read('windows.ps1'));
  fs.writeFileSync(path.join(stage, 'alektor.nsi'), read('alektor.nsi'));
  run('makensis', '-V2', '-INPUTCHARSET', 'UTF8', 'alektor.nsi');
  fs.copyFileSync(path.join(stage, 'Alektor-Setup.exe'), path.join(dist, 'Alektor-Setup.exe'));
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
