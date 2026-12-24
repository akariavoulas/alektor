'use strict';
// Observe the actual detached process until it exits. Production deliberately
// drops NODE_OPTIONS, so pass this preload to that process only in the test.
const fs = require('node:fs');
const cp = require('node:child_process');
const log = line => fs.appendFileSync(process.env.PROBE_LOG, line + '\n');
process.on('uncaughtExceptionMonitor', (_, origin) => log('unexpected ' + origin));
if (process.argv[1]?.endsWith('reporting.js')) {
  process.on('exit', code => log('exit ' + code));
  if (process.env.PROBE_CWD) fs.writeFileSync(process.env.PROBE_CWD, process.cwd());
  const dns = require('node:dns');
  dns.lookup = (host, opts, cb) => {
    log('lookup ' + host);
    setImmediate(cb, Object.assign(new Error('test DNS failure'), { code: 'ENOTFOUND' }));
  };
  for (const api of [require('node:http'), require('node:https')]) {
    const request = api.request;
    api.request = (...args) => {
      const req = request(...args);
      req.on('error', e => log(e.code));
      req.on('response', res => log('response ' + res.statusCode));
      return req;
    };
  }
  require('node:module').syncBuiltinESMExports();
} else {
  const spawn = cp.spawn;
  cp.spawn = (cmd, args, opts) => {
    if (!args[0].endsWith('reporting.js')) return spawn(cmd, args, opts);
    log('spawn ' + args[1]);
    if (process.env.BLOCK_SPAWN) throw new Error('reporter unavailable');
    return spawn(cmd, ['--unhandled-rejections=strict', '--require', __filename, ...args],
      { ...opts, env: { ...opts.env, PROBE_LOG: process.env.PROBE_LOG, PROBE_CWD: process.env.PROBE_CWD } });
  };
}
