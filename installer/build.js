'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.dirname(__dirname);
const dist = path.join(root, 'dist');
const stage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'alektor-build-'));
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const sensor = require('./sensor-build');
if (!process.argv.includes('--prepared')) sensor.prepare();
fs.mkdirSync(dist, { recursive: true });
try {
  const npm = process.env.npm_execpath ? [process.execPath, process.env.npm_execpath] : ['npm'];
  const packed = execFileSync(npm[0], [...npm.slice(1), 'pack', '--silent', '--pack-destination', stage], { cwd: root, encoding: 'utf8' }).trim();
  fs.renameSync(path.join(stage, packed), path.join(stage, 'alektor.tgz'));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: stage, stdio: 'inherit' });
  fs.copyFileSync(require.resolve('qrcode-generator'), path.join(stage, 'qrcode.js'));
  fs.writeFileSync(path.join(stage, 'pair.js'), read('pair.js'));
  if (process.platform !== 'win32') buildUnix();
  function buildUnix() {
    run('tar', 'xzf', 'alektor.tgz', '--strip-components=1');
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
  }
  // Preserve the single UTF-8 BOM required by Windows PowerShell 5.1.
  fs.copyFileSync(path.join(__dirname, 'windows.ps1'), path.join(stage, 'windows.ps1'));
  for (const script of ['tray.ps1', 'delivery.ps1']) {
    fs.copyFileSync(path.join(root, 'bin', script), path.join(stage, script));
  }
  require('./browser-build')(path.join(stage, 'browser'));
  fs.writeFileSync(path.join(stage, 'alektor.nsi'), read('alektor.nsi'));
  for (const name of ['Alektor.Sensor.exe', 'Alektor.Sensor.msix']) {
    const source = path.join(sensor.stage, name);
    if (name.endsWith('.msix') && process.platform !== 'win32' && !fs.existsSync(source)) continue;
    fs.copyFileSync(source, path.join(stage, name));
  }
  const identity = fs.readFileSync(path.join(sensor.stage, 'identity', 'AppxManifest.xml'), 'utf8');
  const version = identity.match(/<Identity [^>]*Version="([0-9.]+)"/)?.[1];
  if (!version?.startsWith(require('../package.json').version + '.')) throw Error('Run sensor:prepare first');
  fs.writeFileSync(path.join(stage, 'sensor-version.txt'), version);
  const flag = process.platform === 'win32' ? '/' : '-';
  run('makensis', flag + 'V2', flag + 'INPUTCHARSET', 'UTF8', 'alektor.nsi');
  fs.copyFileSync(path.join(stage, 'Alektor-Setup.exe'), path.join(dist, 'Alektor-Setup.exe'));
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
