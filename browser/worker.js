'use strict';
// Each port represents a live top-level document. No URL, text, tab ID or
// conversation identifier is sent to the native host.
const documents = new Map();
let native, retry, mask = 0;
const browser = navigator.userAgent.includes('Edg/') ? 'msedge' : 'chrome';
function connect() {
  if (native || !documents.size || retry) return;
  const host = native = chrome.runtime.connectNative('org.alektor.background');
  host.onMessage.addListener(msg => {
    if (Number.isInteger(msg.mask) && msg.mask >= 0 && msg.mask < 4) {
      mask = msg.mask;
      for (const { port } of documents.values()) port.postMessage({ mask });
    } else if (msg.open && documents.has(msg.open)) {
      const { tab } = documents.get(msg.open);
      chrome.tabs.update(tab, { active: true }).then(t =>
        chrome.windows.update(t.windowId, { focused: true })).catch(() => {});
    }
  });
  host.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    native = null;
    mask = 0;
    for (const { port } of documents.values()) port.postMessage({ mask });
    if (documents.size) retry = setTimeout(() => { retry = null; connect(); }, 15000);
  });
}
chrome.runtime.onConnect.addListener(port => {
  const sender = port.sender;
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || sender.tab.incognito) return;
  let key = crypto.randomUUID().replaceAll('-', '');
  documents.set(key, { port, tab: sender.tab.id });
  port.onDisconnect.addListener(() => {
    documents.delete(key);
    if (!documents.size && native) native.disconnect();
    if (!documents.size) { native = null; mask = 0; }
  });
  port.onMessage.addListener(({ app, event, duration }) => {
    if (event === 'connected') {
      // Expire old card destinations on same-document navigation.
      documents.delete(key);
      key = crypto.randomUUID().replaceAll('-', '');
      documents.set(key, { port, tab: sender.tab.id });
    }
    if (mask && native) native.postMessage({ key, browser, app, event, duration });
  });
  connect();
  port.postMessage({ mask });
});
