// The QR encoder is bundled only in installers. No topic goes to a QR service.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const qrcode = require('./qrcode');

const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.alektor', 'config.json'), 'utf8'));
const server = new URL(cfg.ntfyServer);
if (!['https:', 'http:'].includes(server.protocol) || server.username || server.password ||
    !/^[A-Za-z0-9_-]+$/.test(cfg.topic)) throw new Error('Invalid ntfy server or topic');
const url = server.origin + server.pathname.replace(/\/+$/, '') + '/' + cfg.topic;
const qr = qrcode(0, 'M');
qr.addData(url);
qr.make();
const android = 'ntfy://' + server.host + '/' + cfg.topic + (server.protocol === 'http:' ? '?secure=false' : '');
const appQR = qrcode(0, 'M');
appQR.addData(android);
appQR.make();
const escaped = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
fs.writeFileSync(path.join(__dirname, 'pair.html'), `<!doctype html>
<html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width">
<title>Alektor · Connect your phone</title>
<style>body{font:18px/1.5 system-ui;color:#162338;background:#f1f5fb;text-align:center;max-width:38em;margin:3vh auto;padding:1em}
main{background:white;border-radius:20px;padding:1em}img{max-width:100%;height:auto}a,code{overflow-wrap:anywhere;color:#06599c}</style>
<main><h1>Alektor · ntfy</h1>
<p>Scan to open the topic. In the ntfy app tap + and subscribe.<br>
Σκάναρε τον κωδικό. Στην εφαρμογή ntfy πάτησε + και γράψε το topic.</p>
${qr.createImgTag(7, 28, 'ntfy')}
<p><a href="${escaped}">${escaped}</a></p><p>Topic <code>${cfg.topic}</code></p>
<details><summary>Android · ntfy</summary>
${appQR.createImgTag(7, 28, 'Android ntfy')}<p><a href="${android}">Subscribe in ntfy / Εγγραφή στο ntfy</a></p></details>
<p>Keep this private. Return to setup for a test.<br>Κράτησέ το μυστικό. Συνέχισε την εγκατάσταση για δοκιμή.</p></main></html>`, { mode: 0o600 });
console.log('ntfy: ' + url);
if (process.argv.includes('--terminal')) console.log(qr.createASCII(1));
