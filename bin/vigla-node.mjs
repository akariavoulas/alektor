/*
Vigla Node recorder, packages/node/dist/index.js (npm ci && npm run build)
https://github.com/akariavoulas/vigla/commit/bb536571a10be32a201c19f79ee72817a2f6cf5a

MIT License

Copyright (c) 2026 Andreas Kariavoulas

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
// packages/node/index.ts
import { request as http } from "node:http";
import { request as https } from "node:https";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";

// packages/core/index.ts
function scrub(input, tokens = true, ascii = true) {
  const text = input.slice(0, 2048).replace(/[?#][^\s]*/g, "").replace(/((?:\/home\/|\/Users\/|\\Users\\))[^/\\]+/gi, "$1~").replace(/(https?:\/\/)[^/\s@]+@/gi, "$1").replace(/bearer\s+\S+|eyJ[\w-]*\.[\w-]+\.[\w-]+/gi, "~").replace(/[^/\\\s]+/g, (part) => /@|%[a-f\d]{2}/i.test(part) ? "~" : part).replace(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}/gi, "~").replace(
    /(?:\d{1,3}\.){3}\d{1,3}|(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4}/gi,
    "~"
  ).replace(/\b[\da-f]{16,}/gi, "~");
  return (tokens ? text.replace(/[A-Za-z0-9_+/-]{24,}={0,2}/g, "~") : text).replace(/\+?\d(?:[ ().-]{0,3}\d){6,}/g, "~").replace(ascii ? /[^ -~]+/g : /[^\p{L}\p{M}\p{N} -~]+/gu, "~");
}
function path(value2) {
  return scrub(value2, false).replace(/%[\da-f]{2}/gi, "~").replace(
    /[^/\\]+/g,
    (part) => /^[A-Z][a-z]+(?:[-_.+ ][A-Z][a-z]+)+$/.test(part) ? "~" : part
  ).replace(
    /[\w+=-]{16,}/g,
    (part) => part.length >= 24 || /\d/.test(part) && /[a-z]/.test(part) && /[A-Z]/.test(part) ? "~" : part
  ).slice(0, 400);
}
function sourceFile(value2) {
  const name = value2.replace(/[?#].*$/s, "").match(/[^/\\]*$/)[0];
  return /^(?=.*[a-z].*\.)[\w.~+-]{1,120}\.(?:[cm]?[jt]sx?|css|vue|svelte)$/i.test(
    name
  ) && !/^(?:[A-Z]{2})?\d{9,}\.|^eyJ/.test(name) ? path(value2).replace(/[^/\\]*$/, name).slice(-400) : path(value2);
}
function identifier(value2, n) {
  const s = value2.slice(0, n);
  return /^(?:new |async )?[a-z_$#<][\w$.<>#]*(?: \[as [\w$.]+\])?$/i.test(s) && !/\d{7}|[\da-f]{16}|^eyJ/i.test(s) ? s : "~";
}
function checkName(value2) {
  const s = value2.slice(0, 64);
  const plain = s.replace(/[^ -~]/g, "x");
  return scrub(plain, false) === plain ? s.replace(/[^\p{L}\p{M}\p{N} _.~-]+/gu, "~") : "~";
}
var terms = /\b(?:cannot|read|reading|properties|property|of|null|undefined|is|not|a|an|function|object|error|failed|fetch|networkerror|network|timeout|timed|out|aborted|server|unreachable|script|link|style|image|img|resource|load|quota|exceeded|memory|heap|permission|denied|unexpected|token|json|parse|invalid|syntax|missing|module|file|find|database|connection|refused|port|in|use|certificate|expired|stack|maximum|call|size|check|rejected|promise|offline|blocked|cors|security|operation|supported|access|notallowederror|econnrefused|econnreset|enotfound|enospc|enoent|eacces|eaddrinuse|etimedout|module_not_found|cert_has_expired|found|defined|allowed|forbidden|unauthorized|lost|closed|save|array|length|range|required|exist|exists|already|too|much|many|recursion|allocation|5\d\d)\b/gi;
var greek = [
  [/(?:εληξ|ληξη|υπερβ)[α-ω]* (?:[α-ω]+ )?(?:χρον|αναμον)/, "timed out"],
  [/ (?:αποτυχ|απετυχ)/, "failed"],
  [/ (?:σφαλμα|λαθοσ|λαθη)/, "error"],
  [/ συνδε[σθ]/, "connection"],
  [/ (?:αποσυνδε|χαθηκ)/, "lost"],
  [/ βασ(?:η|ησ|εισ) (?:δεδομεν|τησ? |[α-ω]*$)/, "database"],
  [/ αρχει/, "file"],
  [/ (?:δεν|μη|μην) /, "not"],
  [/ βρεθηκ/, "found"],
  [/ λειπ/, "missing"],
  [/ ακυρ/, "invalid"],
  [/ (?:αδεια|δικαιωμα)/, "permission"],
  [/ (?:αρνη|απορριφθ|απαγορευ)/, "denied"],
  [/ προσβασ/, "access"],
  [/ μνημη/, "memory"],
  [/ δικτυ/, "network"],
  [/ (?:διακομιστ|εξυπηρετητ)/, "server"],
  [/ πιστοποιητικ/, "certificate"],
  [/ αποθηκευ/, "save"],
  [/ φορτω/, "load"]
];
function words(value2) {
  const text = value2.slice(0, 2048);
  const found = scrub(text).match(terms) || [];
  if (/[\u0370-\u03ff]/.test(text)) {
    const plain = " " + text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ς/g, "\u03C3").replace(/[^α-ω]+/g, " ").trim();
    for (const [re, term] of greek) if (re.test(plain)) found.push(term);
  }
  return found.join(" ").slice(0, 500);
}
function prose(value2) {
  return scrub(
    value2.slice(0, 2048).replace(/[\u00ab\u00bb\u201c\u201d\u201e]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(
      /(["'`])([^"'`]{0,200})\1/g,
      (_, q, inner) => /^[\w.$/\\:-]{1,80}$/.test(inner) ? q + inner + q : q + "~" + q
    ),
    true,
    false
  ).replace(/\s+/g, " ").trim().slice(0, 500);
}
function label(value2, n = 64) {
  const s = scrub(value2);
  return /^[a-z][\w.-]*(?: \d{1,3})?$/i.test(s) && !s.includes(".") ? s.slice(0, n) : "~";
}
function clean(e, messages = false) {
  const c = e.context, err = e.error;
  const version = (s) => scrub(s).replace(/[^\w.~-]/g, "~").slice(0, 64);
  return {
    ...e,
    release: version(e.release),
    env: label(e.env),
    sdk: { name: label(e.sdk.name), version: version(e.sdk.version) },
    context: {
      ...c,
      path: path(c.path),
      route: label(c.route),
      language: label(c.language),
      viewport: label(c.viewport),
      device: label(c.device),
      os: label(c.os),
      browser: label(c.browser)
    },
    error: {
      name: e.type === "check" ? checkName(err.name) : err.name.includes(".") ? "~" : identifier(err.name, 80),
      message: messages ? prose(err.message) : words(err.message),
      frames: err.frames.slice(0, 50).map((f) => ({
        ...f,
        file: sourceFile(f.file),
        fn: f.fn && identifier(f.fn, 100)
      }))
    },
    breadcrumbs: e.breadcrumbs.slice(-30).map((b) => {
      const joined = [
        b.msg,
        b.data.tag,
        b.data.id,
        b.data.role,
        b.data.name
      ].join("");
      if (/bearer|@|[0-9]{7}/i.test(joined))
        return { ts: b.ts, cat: b.cat, msg: "~", data: {} };
      const data = {};
      for (const [k, v] of Object.entries(b.data)) {
        if (k === "path") data.path = path(v).slice(0, 200);
        else if (k === "status" || k === "duration")
          data[k] = /^\d{1,6}$/.test(v) ? v : "~";
        else if (["tag", "id", "role", "name", "method"].includes(k))
          data[k] = label(v);
      }
      return { ...b, msg: label(b.msg), data };
    })
  };
}
function bytes(value2) {
  return new TextEncoder().encode(JSON.stringify(value2)).length;
}
function fit(e) {
  while (bytes(e) > 32768) {
    if (e.error.frames.length)
      e.error.frames = e.error.frames.slice(0, e.error.frames.length >> 1);
    else if (e.breadcrumbs.length)
      e.breadcrumbs = e.breadcrumbs.slice(Math.ceil(e.breadcrumbs.length / 2));
    else throw Error();
  }
  return e;
}
var uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function shape(x, keys, optional = false) {
  return x !== null && typeof x === "object" && !Array.isArray(x) && Object.keys(x).every((k) => keys.split(" ").includes(k)) && (optional || Object.keys(x).length === keys.split(" ").length);
}
var str = (v, n = 64) => typeof v === "string" && v.length <= n;
var num = (v) => Number.isSafeInteger(v) && v >= 0;
function valid(e) {
  if (!shape(
    e,
    "v event_id ts release env platform sdk type error breadcrumbs context" + (e?.type === "heartbeat" ? " interval" : "")
  ))
    return false;
  const c = e.context, r = e.error;
  return e.v === 1 && str(e.event_id) && uuid.test(e.event_id) && num(e.ts) && str(e.release) && str(e.env) && ["browser", "node"].includes(e.platform) && shape(e.sdk, "name version") && str(e.sdk.name) && str(e.sdk.version) && [
    "error",
    "unhandledrejection",
    "resource",
    "http",
    "check",
    "heartbeat",
    "sdk_error",
    "message"
  ].includes(e.type) && (e.type !== "heartbeat" || e.platform === "node" && num(e.interval) && e.interval > 0 && e.interval <= 864e5) && shape(r, "name message frames") && str(r.name, 80) && str(r.message, 500) && Array.isArray(r.frames) && r.frames.length <= 50 && r.frames.every(
    (f) => shape(f, "file line col fn in_app") && str(f.file, 400) && num(f.line) && num(f.col) && str(f.fn, 100) && typeof f.in_app === "boolean"
  ) && Array.isArray(e.breadcrumbs) && e.breadcrumbs.length <= 30 && e.breadcrumbs.every(
    (b) => shape(b, "ts cat msg data") && num(b.ts) && ["nav", "click", "net", "console", "lifecycle", "check"].includes(
      b.cat
    ) && str(b.msg, 200) && shape(b.data, "tag id role name method path status duration", true) && Object.values(b.data).every((x) => str(x, 200))
  ) && shape(
    c,
    "session age path route language viewport device os browser online"
  ) && str(c.session) && uuid.test(c.session) && num(c.age) && str(c.path, 400) && [c.route, c.language, c.viewport, c.device, c.os, c.browser].every(
    (x) => str(x)
  ) && typeof c.online === "boolean" && bytes(e) <= 32768;
}
function fingerprint(e, app = "") {
  const msg = e.error.message.replace(
    /https?:\/\/\S+|["'`][^"'`]*["'`]|[\da-f-]{8,}|\b[\w-]*\d[\w-]*\b/gi,
    "~"
  );
  const s = JSON.stringify([
    app,
    e.type,
    e.error.name,
    msg,
    e.error.frames.filter((f) => f.in_app).slice(0, 3).map((f, i) => [
      // One endpoint is one problem, whichever record it was asked for.
      e.type === "http" ? f.file.replace(/[^/]*\d[^/]*/g, "~") : f.file,
      f.fn,
      // When nothing in the message was recognized, the place of the throw
      // is all that separates two failures in the same function. Splitting
      // an issue on a new release is better than hiding a second problem.
      ...i || msg ? [] : [f.line, f.col]
    ])
  ]);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ s.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
}

// packages/core/session.ts
function options(o) {
  const {
    key,
    endpoint,
    env,
    release,
    route = "",
    persist = false,
    messages = false
  } = o;
  if (typeof key !== "string" || !/^[-\w]{43}$/.test(key) || typeof endpoint !== "string" || endpoint.length > 2048 || ![env, release, route].every(
    (x) => typeof x === "string" && x.length <= 64
  ) || !env || !release || typeof persist !== "boolean" || typeof messages !== "boolean")
    throw Error();
  const u = new URL(endpoint);
  if (!/^https?:/.test(u.protocol) || u.origin !== endpoint || u.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    throw Error();
  return { key, endpoint, env, release, route, persist, messages };
}
function value(err, key) {
  try {
    if (err && typeof err === "object")
      return Object.getOwnPropertyDescriptor(err, key)?.value;
  } catch {
  }
}
function field(err, key) {
  const v = value(err, key);
  return typeof v === "string" ? v.slice(0, 512) : "";
}
function prototype(err) {
  try {
    if (err && typeof err === "object") return Object.getPrototypeOf(err);
  } catch {
  }
}
var place = "((?:https?|file):\\/\\/.+?|\\/.+?|[A-Za-z]:[\\\\/].+?):(\\d{1,9}):(\\d{1,9})";
var v8 = new RegExp(
  "^\\s*at (?:async )?(?:(.{1,160}?) \\()?" + place + "\\)?$"
);
var others = new RegExp("^(?:([^@]{0,160})@)?" + place + "$");
function frame(line) {
  const m = line.length < 1024 && (line.match(v8) || line.match(others));
  if (m && !m[2].includes("<anonymous>"))
    return {
      fn: (m[1] || "").replace(/^async[ *]|\/?<$/g, ""),
      file: m[2].replace(/^https?:\/\/[^/]+|^file:\/\/(?=\/)/, ""),
      line: +m[3],
      col: +m[4],
      in_app: !m[2].includes("node_modules")
    };
}
function describe(err) {
  let name = field(err, "name") || field(prototype(err), "name") || "Error";
  let message = typeof err === "string" ? err.slice(0, 512) : [
    field(err, "message"),
    field(err, "code"),
    // Node says only "fetch failed". The reason is one level down.
    field(value(err, "cause"), "code")
  ].join(" ");
  const frames = [];
  try {
    if (typeof DOMException !== "undefined" && err instanceof DOMException) {
      name = err.name;
      message = err.message.slice(0, 512);
    }
    if (err instanceof Error) {
      const stack = err.stack;
      if (typeof stack === "string")
        for (const line of stack.slice(0, 8192).split("\n").slice(0, 20)) {
          const f = frame(line);
          if (f) frames.push(f);
        }
    }
  } catch {
  }
  return { name, message, frames };
}
function session(o, platform, context, send2, timer, uuid2 = () => crypto.randomUUID()) {
  const id = uuid2(), start = Date.now(), crumbs = [], seen = /* @__PURE__ */ new Map(), sent = [];
  let queue = [], disabled = false, busy = false, pending = false, rate = 1, max = 30, delay = 1e3, next = 0, faults = 0, work = 0, reset = 0, dropped = 0;
  let save;
  function snapshot() {
    if (save)
      save(
        queue.map((e) => ({ ...e, context: { ...e.context, session: "" } }))
      );
  }
  function guard(fn) {
    try {
      if (!disabled) fn();
    } catch {
      if (!faults++)
        try {
          record("sdk_error", "RecorderError", "error");
        } catch {
        }
    }
  }
  function disable2() {
    disabled = true;
    queue = [];
    crumbs.length = 0;
    try {
      save?.([]);
    } catch {
    }
  }
  function schedule() {
    if (pending || disabled || busy || !queue.length || !max) return;
    pending = true;
    timer(
      () => guard(() => {
        pending = false;
        flush();
      }),
      Math.max(30, Math.ceil(next - Date.now()))
    );
  }
  function flush(last2, cap = 6e4) {
    const now = Date.now();
    if (disabled || !queue.length || !max || !last2 && busy) return;
    if (!last2 && now < next) {
      schedule();
      return;
    }
    while (sent.length && sent[0] <= now - 6e4) sent.shift();
    if (sent.length >= max) {
      next = sent[0] + 60001;
      schedule();
      return;
    }
    const batch = [];
    let size = 0;
    const heartbeat = !last2 && queue[0].type === "heartbeat";
    for (const e of last2 ? [...queue].reverse() : queue) {
      if (last2 && e.type === "heartbeat") continue;
      if (batch.length >= Math.min(20, max - sent.length) || e.type === "heartbeat" !== heartbeat || (size += bytes(e)) > cap && (!last2 || batch.length))
        break;
      batch.push(e);
    }
    if (!batch.length) return;
    const url = o.endpoint + "/api/v1/" + (heartbeat ? "heartbeat" : "ingest");
    const body = JSON.stringify({ key: o.key, events: batch });
    for (const _ of batch) sent.push(now);
    const remove = () => {
      queue = queue.filter((x) => !batch.includes(x));
      snapshot();
    };
    busy = true;
    const finish = (config) => guard(() => {
      busy = false;
      if (config?.enabled === false) {
        disable2();
        return;
      }
      if (config && typeof config.enabled === "boolean" && Number.isFinite(config.sample_rate) && Number.isInteger(config.max_per_minute)) {
        rate = Math.max(0, Math.min(1, config.sample_rate));
        max = Math.min(30, Math.max(0, config.max_per_minute));
        delay = 1e3;
        next = 0;
        remove();
      } else {
        next = Date.now() + Math.min(3e5, delay * (1 + Math.random()));
        delay = Math.min(3e5, delay * 2);
      }
      schedule();
    });
    try {
      (last2 || send2)(url, body).then(finish, () => finish());
    } catch {
      finish();
    }
  }
  function record(type, name, message, frames = [], interval) {
    const ts = Date.now();
    if (disabled || !max || Math.random() >= rate) return;
    const e = fit(
      clean(
        {
          v: 1,
          event_id: uuid2(),
          ts,
          type,
          platform,
          env: o.env,
          release: o.release,
          sdk: { name: platform, version: "1.0.0" },
          error: { name, message, frames },
          breadcrumbs: crumbs,
          context: {
            age: Math.max(0, Math.floor((ts - start) / 1e3)),
            session: id,
            path: "",
            route: o.route || "",
            language: "",
            viewport: "",
            device: "",
            os: "",
            browser: "",
            online: true,
            ...context()
          },
          ...interval ? { interval } : {}
        },
        o.messages
      )
    );
    if (type === "heartbeat") {
      queue = queue.filter((x) => x.type !== "heartbeat");
    } else {
      const fp = fingerprint(e), count = seen.get(fp) || 0;
      if (count >= 3 || !count && seen.size >= 512) {
        dropped++;
        return;
      }
      seen.set(fp, count + 1);
    }
    queue.push(e);
    if (queue.length > 30) queue.shift();
    schedule();
    snapshot();
  }
  function budget() {
    const now = Date.now();
    if (now >= reset) {
      work = 0;
      reset = now + 1e3;
    }
    if (work++ < 60) return true;
    dropped++;
    return false;
  }
  function capture2(err, type = "error") {
    guard(() => {
      if (!budget()) return;
      const { name, message, frames } = describe(err);
      record(type, name, message, frames);
    });
  }
  function check2(name, fn) {
    guard(() => {
      const fail = () => guard(() => {
        if (budget())
          record(
            "check",
            typeof name === "string" ? name : "Check",
            "check failed"
          );
      });
      try {
        const x = fn();
        if (x === false) fail();
        else if (typeof x?.then === "function")
          x.then((v) => {
            if (v === false) fail();
          }, fail);
      } catch {
        fail();
      }
    });
  }
  function crumb(cat, msg, data = {}) {
    crumbs.push({ ts: Date.now(), cat, msg, data });
    if (crumbs.length > 30) crumbs.shift();
  }
  return {
    guard,
    disable: disable2,
    check: check2,
    record,
    capture: capture2,
    crumb,
    budget,
    flush,
    persist(load, write) {
      save = write;
      queue = [
        ...load.map((e) => ({ ...e, context: { ...e?.context, session: id } })).filter(valid).map((e) => fit(clean(e, o.messages))),
        ...queue
      ].slice(-30);
      snapshot();
      schedule();
    },
    stats: () => ({
      queue: queue.length,
      crumbs: crumbs.length,
      seen: seen.size,
      dropped,
      faults,
      sent: sent.length,
      disabled
    })
  };
}

// packages/node/index.ts
var current;
var warned = false;
var send = (url, body) => new Promise((resolve, reject) => {
  const req = (url.startsWith("https:") ? https : http)(
    url,
    { method: "POST", agent: false, signal: AbortSignal.timeout(3e3) },
    (res) => {
      res.on("error", reject);
      if (res.statusCode !== 200) {
        reject();
        res.destroy();
        return;
      }
      let text = "";
      res.on("data", (chunk) => {
        try {
          if (text.length + chunk.length > 1024) {
            reject();
            res.destroy();
          } else text += chunk.toString();
        } catch {
          reject();
        }
      });
      res.on("end", () => {
        try {
          resolve(JSON.parse(text));
        } catch {
          reject();
        }
      });
    }
  );
  req.on("error", reject);
  req.on("socket", (socket) => {
    try {
      socket.unref();
    } catch {
    }
  });
  req.end(body);
});
var marker = "VIGLA_SENDER";
function plainNode() {
  return /^node(?:js|\d+)?(?:\.exe)?$/i.test(basename(process.execPath)) && !process.versions.electron && !process.getBuiltinModule?.("node:sea")?.isSea();
}
var last = (url, body) => new Promise(() => {
  if (!plainNode()) return;
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./crash.js", import.meta.url))],
    {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
      env: { [marker]: "1", VIGLA_TARGET: url, VIGLA_PACKET: body }
    }
  );
  child.on("error", () => {
  });
  child.unref();
});
function init(input) {
  try {
    if (current || process.env[marker]) return;
    const o = options(input);
    const {
      heartbeat = false,
      interval = 3e5,
      directory = ".vigla-queue"
    } = input;
    if (typeof heartbeat !== "boolean" || !Number.isInteger(interval) || interval < 2e3 || interval > 864e5 || typeof directory !== "string")
      throw Error();
    const s = current = session(
      o,
      "node",
      () => ({ os: process.platform, device: "server" }),
      send,
      (fn, n) => setTimeout(fn, n).unref(),
      randomUUID
      // Node 18 has no global crypto object.
    );
    let unsaved;
    process.on(
      "uncaughtExceptionMonitor",
      (err, origin) => s.capture(
        err,
        origin === "unhandledRejection" ? "unhandledrejection" : "error"
      )
    );
    const rejected = (reason) => s.capture(reason, "unhandledrejection");
    const name = "unhandledRejection";
    if (process.listenerCount(name)) process.on(name, rejected);
    process.on(
      "newListener",
      (event, fn) => s.guard(() => {
        if (event === name && fn !== rejected && !process.listeners(name).includes(rejected))
          process.on(name, rejected);
      })
    );
    process.on("removeListener", (event) => {
      try {
        if (event === name && process.listeners(name).every((f) => f === rejected))
          process.off(name, rejected);
      } catch {
      }
    });
    process.on("exit", () => {
      s.guard(() => unsaved?.());
      s.guard(() => s.flush(last, 24e3));
    });
    if (heartbeat) {
      const beat = () => s.guard(() => s.record("heartbeat", "Heartbeat", "", [], interval));
      setInterval(beat, interval).unref();
      setImmediate(beat).unref();
    }
    if (o.persist) {
      const file = join(directory, o.key + ".json"), final = file + ".last";
      const read = async (name2) => {
        try {
          const saved = JSON.parse(await readFile(name2, "utf8"));
          return Array.isArray(saved) ? saved : [];
        } catch {
          return [];
        }
      };
      void mkdir(directory, { recursive: true, mode: 448 }).then(async () => {
        const saved = [...await read(file), ...await read(final)];
        let newest = "[]", pending, writing = false;
        unsaved = () => {
          if (newest !== "[]") writeFileSync(final, newest, { mode: 384 });
        };
        async function write() {
          if (writing) return;
          writing = true;
          try {
            while (pending !== void 0) {
              const data = pending;
              pending = void 0;
              await writeFile(file, data, { mode: 384 });
              await rm(final, { force: true });
            }
          } finally {
            writing = false;
          }
        }
        s.guard(
          () => s.persist(saved.slice(-30), (q) => {
            pending = newest = JSON.stringify(q);
            void write().catch(() => {
            });
          })
        );
      }).catch(() => {
      });
    }
  } catch {
    try {
      if (input?.env === "development" && !warned) {
        warned = true;
        console.warn("Invalid recorder configuration");
      }
    } catch {
    }
  }
}
function capture(err) {
  try {
    current?.capture(err);
  } catch {
  }
}
function check(name, fn) {
  try {
    current?.check(name, fn);
  } catch {
  }
}
function disable() {
  try {
    current?.disable();
  } catch {
  }
}
export {
  capture,
  check,
  disable,
  init
};
