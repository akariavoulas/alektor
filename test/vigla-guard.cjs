'use strict';
// Fail out of band too, even if the integration catches an exception.
const fs = require('node:fs');
const Module = require('node:module');
function fail(what) {
  fs.appendFileSync(process.env.GUARD_LOG, what + '\n');
  throw new Error('Forbidden while off: ' + what);
}
const load = Module._load;
Module._load = function (id, ...args) {
  if (/vigla-node/i.test(id)) fail('require recorder');
  return load.call(this, id, ...args);
};
// Dynamic import bypasses Module._load. Intercept resolution, even if
// the recorder is missing or fails before evaluating its first statement.
if (require('node:worker_threads').isMainThread) Module.register('data:text/javascript,' + encodeURIComponent(`
  import fs from 'node:fs';
  ${fail.toString()}
  export function resolve(id, context, next) {
    if (/vigla-node/i.test(id)) fail('import recorder');
    return next(id, context);
  }
`));
const guard = (obj, ...names) => {
  for (const name of names) obj[name] = () => fail(name);
};
const net = require('node:net');
const dns = require('node:dns');
guard(net, 'connect', 'createConnection', 'createServer');
guard(net.Socket.prototype, 'connect');
guard(net.Server.prototype, 'listen');
guard(require('node:dgram'), 'createSocket');
guard(require('node:tls'), 'connect');
for (const mod of ['node:http', 'node:https']) guard(require(mod), 'request', 'get');
guard(require('node:http2'), 'connect');
for (const api of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype])
  guard(api, ...Object.getOwnPropertyNames(api).filter(k => /^(lookup|resolve|reverse)/.test(k)));
guard(globalThis, 'fetch', 'WebSocket');
guard(require('node:child_process'), 'spawn', 'fork', 'exec', 'execFile', 'spawnSync', 'execSync', 'execFileSync');
Module.syncBuiltinESMExports();
