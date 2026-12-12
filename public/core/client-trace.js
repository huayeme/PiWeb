const ALWAYS_REPORT_EVENTS = new Set(['sse-error', 'reload-error']);
const SLOW_THRESHOLD_MS = 500;

export function createClientTrace({
  endpoint = '/api/client-diagnostics',
  send = (_url, _init) => Promise.resolve(),
  enabled = () => false,
} = {}) {
  let queue = [];
  let timer = null;

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!queue.length) return;
    const events = queue;
    queue = [];
    send(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events }),
      keepalive: true,
    }).catch(() => {});
  }

  function trace(event, details = {}) {
    const isNotable = ALWAYS_REPORT_EVENTS.has(event) || (Number.isFinite(details?.durationMs) && details.durationMs > SLOW_THRESHOLD_MS);
    if (!isNotable && !enabled()) return;
    queue.push({ event, monoMs: performance.now(), ...details });
    if (queue.length > 30) queue.shift();
    if (timer === null) timer = setTimeout(flush, 300);
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', flush);
  }

  return Object.freeze({ trace, flush });
}
