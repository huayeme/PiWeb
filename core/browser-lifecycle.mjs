// Pi can load extensions through a different module loader. Key the shared registry
// by the actual SDK session manager, not by a session ID that a reopened chat reuses.
const key = Symbol.for('piweb.browser-resources');
const trackedKey = Symbol.for('piweb.browser-tracked');
const owners = globalThis[key] ??= new WeakMap();
const tracked = globalThis[trackedKey] ??= new Set();

export function untrackSessionBrowser(manager, browser) {
  if (manager) {
    const browsers = owners.get(manager);
    if (browsers) {
      browsers.delete(browser);
      if (!browsers.size) owners.delete(manager);
    }
  }
  tracked.delete(browser);
}

export function trackSessionBrowser(manager, browser) {
  if (!manager) return () => {};
  if (!owners.has(manager)) owners.set(manager, new Set());
  owners.get(manager).add(browser);
  tracked.add(browser);
  return () => untrackSessionBrowser(manager, browser);
}

export function sessionBrowserBusy(manager) {
  for (const browser of owners.get(manager) ?? []) if (browser.busy()) return true;
  return false;
}

export function sessionBrowserLastUsed(manager) {
  let lastUsed = -Infinity;
  for (const browser of owners.get(manager) ?? []) lastUsed = Math.max(lastUsed, browser.lastUsed);
  return lastUsed;
}

export async function closeIdleSessionBrowsers(manager) {
  const browsers = owners.get(manager);
  if (!browsers) return;
  if (sessionBrowserBusy(manager)) throw new Error('A browser tool is still running');
  // Leave a failed browser registered so the next idle sweep can retry.
  for (const browser of [...browsers]) {
    await browser.close();
    untrackSessionBrowser(manager, browser);
  }
}

const DEFAULT_MAX_OPEN_BROWSERS = 4;

export function getMaxOpenBrowsers(env = process.env) {
  const parsed = Number.parseInt(String(env?.PIWEB_MAX_BROWSERS || ''), 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_MAX_OPEN_BROWSERS;
}

export async function ensureBrowserCapacity(requester = null, { maxOpen = getMaxOpenBrowsers() } = {}) {
  const active = [...tracked].filter(browser => browser !== requester && browser.active?.());
  if (active.length < maxOpen) return;
  const idle = active
    .filter(browser => !browser.busy?.())
    .sort((a, b) => (a.lastUsed ?? -Infinity) - (b.lastUsed ?? -Infinity));
  let needed = active.length - maxOpen + 1;
  for (const browser of idle) {
    if (needed <= 0) break;
    try {
      await browser.close();
      needed--;
    } catch {}
  }
  const remaining = [...tracked].filter(browser => browser !== requester && browser.active?.()).length;
  if (remaining >= maxOpen) {
    throw new Error(`Browser concurrency limit reached (${maxOpen} active). Close an existing browser or try again later.`);
  }
}

export function browserMetrics() {
  let open = 0;
  let busy = 0;
  for (const browser of tracked) {
    if (browser.active?.()) open++;
    if (browser.busy?.()) busy++;
  }
  return { tracked: tracked.size, open, busy, maxOpen: getMaxOpenBrowsers() };
}
