'use strict';
// Isolated content script. Inspect control labels only, never prompts,
// answer bodies, document titles, messages or input values.
(() => {
  const routes = rules.sites.flatMap(agent => agent.Sites.map(site => ({ agent, site })))
    .sort((a, b) => b.site.length - a.site.length);
  const norm = s => (s || '').trim().replace(/[.!…]+$/u, '').toLowerCase();
  const labels = (...sets) => new Set(sets.flat().map(norm));
  const port = chrome.runtime.connect();
  let mask = 0, agent, path, stop, send, approve, previous, timer, observer;
  let running = false, waiting = false, aborted = false, start = 0, end = 0;
  const report = event => port.postMessage({ app: agent.Id, event,
    duration: event === 'connected' ? 0 : Math.max(0, Date.now() - start) });
  function reset() {
    previous = null;
    running = waiting = aborted = false;
    start = end = 0;
  }
  function updateAgent() {
    // No query, fragment or route identifier leaves this document.
    const route = location.hostname + location.pathname;
    if (path === route) return;
    const next = routes.find(({ site }) => route === site || route.startsWith(site + '/'))?.agent;
    // A provider can assign an ID to the first reply of a new conversation.
    const initial = next && next === agent && running && agent.Sites.some(site => path === site || path === site + '/');
    if (!initial) reset();
    path = route;
    agent = next && ((next.Channel === 'chat' ? 1 : 2) & mask) ? next : null;
    if (!agent) return;
    stop = labels(rules.Stop, agent.Stop);
    send = labels(rules.Send, agent.Send);
    approve = labels(rules.Approve, agent.Approve);
    report('connected');
  }
  const done = labels(rules.Complete), cancelled = labels(rules.Cancelled, rules.Failed);
  const generating = labels(rules.Generating), input = labels(rules.Waiting);
  const button = 'button,[role="button"]';
  const label = el => norm(el.getAttribute('aria-label') ||
    (el.matches(button) && el.childElementCount === 0 ? el.textContent : ''));
  const isStop = el => stop.has(label(el)) || ['stop-button','stop-generating','stop-response','stop-streaming'].includes(el.dataset.testid);
  function scan() {
    timer = null;
    if (!mask) return;
    updateAgent();
    if (!agent) return;
    let busy = false, ready = false, prompt = false, error = false, complete = false;
    for (const el of document.querySelectorAll(button + ',[role="status"],[role="alert"]')) {
      if (el.closest('[hidden],[aria-hidden="true"]') || !el.getClientRects().length) continue;
      const name = label(el);
      if (el.matches(button)) {
        busy ||= isStop(el);
        ready ||= send.has(name) || ['send-button', 'composer-submit'].includes(el.dataset.testid);
        prompt ||= !el.disabled && el.getAttribute('aria-disabled') !== 'true' && approve.has(name);
      } else {
        busy ||= generating.has(name);
        complete ||= done.has(name);
        prompt ||= input.has(name);
        error ||= cancelled.has(name);
      }
    }
    const now = Date.now(), old = previous;
    previous = { prompt, error, complete };
    if (aborted || (error && !old?.error)) {
      running = waiting = false;
      aborted = busy;
      end = 0;
      return;
    }
    if (!waiting && (running || busy) && prompt && !old?.prompt) {
      if (!running) start = now;
      if (document.hidden) report('approval');
      waiting = true;
      running = false;
      end = 0;
      return;
    }
    if (waiting && prompt) return;
    if (busy) {
      if (!running) start = now;
      running = true;
      waiting = false;
      end = 0;
      return;
    }
    if (waiting && complete && !old?.complete) { waiting = false; running = true; }
    if (!running || (!ready && !complete)) { end = 0; return; }
    end ||= now;
    if (now - end < 2000) { schedule(2050 - (now - end)); return; }
    running = false;
    end = 0;
    if (document.hidden) report('done');
  }
  function schedule(delay = 200) { if (!timer && mask) timer = setTimeout(scan, delay); }
  function changed() { schedule(); }
  function clicked(e) {
    if (!agent || !e.isTrusted) return;
    const el = e.target.closest?.(button);
    if (el && isStop(el)) { aborted = true; schedule(); }
  }
  function enable(next) {
    if (next === mask) return;
    mask = next;
    clearTimeout(timer);
    timer = path = agent = null;
    reset();
    observer?.disconnect();
    document.removeEventListener('visibilitychange', changed);
    document.removeEventListener('click', clicked, true);
    if (!mask) return;
    observer = new MutationObserver(changed);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['aria-label', 'aria-hidden', 'disabled', 'hidden', 'data-testid'] });
    document.addEventListener('visibilitychange', changed);
    document.addEventListener('click', clicked, true);
    scan();
  }
  port.onMessage.addListener(msg => enable(msg.mask));
  port.onDisconnect.addListener(() => enable(0));
})();
