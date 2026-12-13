'use strict';
// Stage editable publisher metadata before compiling the helper. Packaging never signs.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const native = path.resolve(__dirname, '../native/windows');
const stage = path.resolve(__dirname, '../dist/sensor');

function prepare(env = process.env) {
  const publisher = env.ALEKTOR_PUBLISHER || 'CN=Alektor Test';
  const revision = env.ALEKTOR_REVISION || '0';
  if (!/^CN=[^\r\n]+$/.test(publisher) || !/^\d{1,5}$/.test(revision) || +revision > 65535)
    throw Error('Expected the full certificate subject and a numeric revision (0-65535)');
  const layout = path.join(stage, 'identity');
  fs.mkdirSync(layout, { recursive: true });
  const render = name => fs.readFileSync(path.join(native, 'identity', name), 'utf8')
    .replace('@VERSION@', require('../package.json').version + '.' + revision)
    .replace('@PUBLISHER@', () => publisher.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'));
  const manifest = path.join(stage, 'app.manifest');
  fs.writeFileSync(manifest, render('app.manifest'));
  fs.writeFileSync(path.join(layout, 'AppxManifest.xml'), render('AppxManifest.xml'));
  const msix = path.join(stage, 'Alektor.Sensor.msix');
  fs.rmSync(msix, { force: true });
  execFileSync('dotnet', ['publish', path.join(native, 'Alektor.Sensor'), '-c', 'Release',
    '-r', 'win-x64', '-o', stage, '-p:SensorManifest=' + manifest], { stdio: 'inherit' });
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.Drawing; foreach ($pair in @{Logo=50; Small=44; Large=150}.GetEnumerator()) {' +
      '$b=New-Object Drawing.Bitmap($pair.Value,$pair.Value); $g=[Drawing.Graphics]::FromImage($b);' +
      '$g.FillEllipse([Drawing.Brushes]::LimeGreen,0,0,$pair.Value,$pair.Value);' +
      '$b.Save((Join-Path $PWD ($pair.Key+".png")),[Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose() }'],
    { cwd: layout, stdio: 'inherit' });
    execFileSync('makeappx.exe', ['pack', '/o', '/d', layout, '/p', msix], { stdio: 'inherit' });
  } else console.log('Cross-build: UI Automation only. Use Windows SDK MakeAppx for the identity package.');
}
if (require.main === module) prepare();
module.exports = { prepare, stage };
