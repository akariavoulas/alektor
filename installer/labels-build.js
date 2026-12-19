'use strict';
// Writes labels/v1.json: the button names of this release as one data file.
// Installed copies of Alektor read that file from the repository once a day, so
// a renamed button is fixed for everybody by editing the two name lists, running
// "npm run labels" with a higher revision in bin/labels.js, and publishing.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { validate, BUILTIN } = require('../bin/labels');

function build() {
  const catalog = require('../bin/agent-profiles.json');
  const desktop = JSON.parse(fs.readFileSync(path.join(root, 'native/windows/Alektor.Sensor/profiles.json'), 'utf8'));
  const { Apps, ...lists } = desktop;
  const data = {
    schema: 1,
    revision: BUILTIN,
    desktop: { ...lists, Send: Object.fromEntries(Apps.map(a => [a.Id, a.Send])) },
    agents: {
      Stop: catalog.Stop, Send: catalog.Send, Approve: catalog.Approve, Generating: catalog.Generating,
      Agents: Object.fromEntries(catalog.Agents.filter(a => a.Id !== 'Other AI')
        .map(a => [a.Id, { Stop: a.Stop, Send: a.Send, Approve: a.Approve }])),
    },
  };
  // The file must pass the same check that every installed copy applies to it,
  // and the check must keep every list.
  const sorted = value => JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v);
  const checked = validate(data);
  if (sorted(checked) !== sorted(data)) throw new Error('labels do not pass their own check');
  return JSON.stringify(checked, null, 1) + '\n';
}

if (require.main === module) {
  const file = path.join(root, 'labels', 'v1.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, build());
  console.log('labels/v1.json revision ' + BUILTIN);
}
module.exports = { build };
