'use strict';
const fs = require('node:fs');
const path = require('node:path');
const catalog = require('../bin/agent-profiles.json');
const profiles = require('../native/windows/Alektor.Sensor/profiles.json');
const source = path.join(__dirname, '../browser');
function build(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'));
  const sites = catalog.Agents.filter(a => a.Sites.length);
  const routes = sites.flatMap(a => a.Sites);
  const hosts = routes.filter(s => !s.includes('/'));
  manifest.content_scripts[0].matches = routes.filter(s => !s.includes('/') || !hosts.includes(s.split('/')[0]))
    .map(s => 'https://' + s + (s.includes('/') ? '*' : '/*'));
  fs.mkdirSync(dir, { recursive: true });
  for (const script of ['worker.js', 'watch.js']) fs.copyFileSync(path.join(source, script), path.join(dir, script));
  const { Stop, Send, Approve, Generating } = catalog;
  const { Failed, Cancelled, Complete, Waiting } = profiles;
  const rules = { sites, Stop, Send, Approve, Generating, Failed, Cancelled, Complete, Waiting };
  fs.writeFileSync(path.join(dir, 'rules.js'), 'const rules = ' + JSON.stringify(rules) + ';\n');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
module.exports = build;
