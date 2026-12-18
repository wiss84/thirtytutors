// Sends the problems of the page to the server's log file (diagnostics.py, POST /api/client-log), where they sit
// next to the server's own problems with the time the page saw them.
//
// installClientLog() reports: errors the page does not catch, promises that failed unhandled, files (scripts,
// images) that did not load, everything the page writes with console.error, and calls to /api/ that fail, take
// longer than PENDING_REPORT_MS, or answer with an error status. clientLog(level, message) lets a module report
// a problem of its own ('error' or 'warn').
//
// The reports are sent in batches, one request at a time. When the server does not answer, they wait in the page
// and are sent when it does; each carries the time it happened.

const ENDPOINT = '/api/client-log';
const FLUSH_MS = 2000;
const SEND_TIMEOUT_MS = 15000;
const PENDING_REPORT_MS = 5000;
const MAX_WAITING = 200;
const STACK_LINES = 6;

let queue = [];
let flushTimer = 0;
let sending = false;
let installed = false;
// Each report has an id, so that the server can tell a report it already wrote from a new one when a batch is sent again.
const pageId = Math.random().toString(36).slice(2, 10);
let reportCount = 0;

function describe(value) {
  if (value instanceof Error) {
    const stack = (value.stack || '').split('\n').slice(0, STACK_LINES).join('\n');
    return stack.includes(value.message) ? stack : `${value.name}: ${value.message}\n${stack}`;
  }
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function scheduleFlush() {
  if (flushTimer || sending) return;
  flushTimer = setTimeout(flush, FLUSH_MS);
}

async function flush() {
  flushTimer = 0;
  if (sending || queue.length === 0) return;
  sending = true;
  const events = queue;
  queue = [];
  try {
    const response = await (window.__nativeFetch || window.fetch)(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
  } catch {
    queue = events.concat(queue).slice(-MAX_WAITING);
  } finally {
    sending = false;
    if (queue.length > 0) scheduleFlush();
  }
}

/** Reports a problem of the page. `level` is 'error' or 'warn'. */
export function clientLog(level, message) {
  queue.push({ id: `${pageId}-${reportCount++}`, level, message: String(message), at: Date.now() });
  scheduleFlush();
}

export function installClientLog() {
  if (installed) return;
  installed = true;
  window.__nativeFetch = window.fetch.bind(window);

  const nativeError = console.error.bind(console);
  console.error = (...args) => {
    nativeError(...args);
    clientLog('error', args.map(describe).join(' '));
  };

  window.addEventListener('error', (event) => {
    const target = event.target;
    if (target && target !== window && (target.src || target.href)) {
      clientLog('error', `failed to load ${target.src || target.href}`);
    } else {
      clientLog('error', `${event.message} (${event.filename}:${event.lineno}:${event.colno})`);
    }
  }, true);
  window.addEventListener('unhandledrejection', (event) => {
    clientLog('error', `unhandled promise rejection: ${describe(event.reason)}`);
  });
  window.addEventListener('pagehide', () => {
    if (queue.length === 0) return;
    navigator.sendBeacon(ENDPOINT, new Blob([JSON.stringify({ events: queue })], { type: 'application/json' }));
    queue = [];
  });

  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname === ENDPOINT || !url.pathname.startsWith('/api/') || url.origin !== location.origin) {
      return window.__nativeFetch(input, init);
    }
    const method = (init && init.method) || (input instanceof Request && input.method) || 'GET';
    const label = `${method} ${url.pathname}`;
    const startedAt = performance.now();
    const pending = setTimeout(() => {
      clientLog('warn', `${label} has waited ${PENDING_REPORT_MS / 1000} s for its answer`);
    }, PENDING_REPORT_MS);
    return window.__nativeFetch(input, init).then((response) => {
      clearTimeout(pending);
      const seconds = (performance.now() - startedAt) / 1000;
      if (seconds * 1000 >= PENDING_REPORT_MS) clientLog('warn', `${label} was answered after ${seconds.toFixed(1)} s (status ${response.status})`);
      else if (!response.ok) clientLog('warn', `${label} was answered with status ${response.status}`);
      return response;
    }, (error) => {
      clearTimeout(pending);
      clientLog('error', `${label} failed after ${((performance.now() - startedAt) / 1000).toFixed(1)} s: ${describe(error)}`);
      throw error;
    });
  };
}
