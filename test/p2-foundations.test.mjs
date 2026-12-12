import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import browserExtension from '../agent/extensions/browser/index.js';
import { browserMetrics, closeIdleSessionBrowsers, ensureBrowserCapacity, getMaxOpenBrowsers, trackSessionBrowser } from '../core/browser-lifecycle.mjs';
import { assertSignetCompatibility } from '../core/instance-config.mjs';
import { createJsonStore, createSyncJsonStore } from '../core/json-store.mjs';
import { bindRequestContext, createLogger, isTraceEnabled, runWithRequestContext } from '../core/logger.mjs';
import { createRuntimeRegistry } from '../core/runtime-registry.mjs';
import { createModuleHealth } from '../core/module-health.mjs';
import { createSessionArchive } from '../features/chat/session-archive.mjs';
import { canReopenSession } from '../features/chat/session-files.mjs';
import { createSessionRegistry } from '../features/chat/session-registry.mjs';
import { createAccountStore } from '../features/settings/account-store.mjs';
import { createAppearanceStore } from '../features/settings/appearance-store.mjs';
import { createIndependentRequestHandler } from '../routes/independent-routes.mjs';
import { PiChatConnection } from '../public/core/chat-connection.js';
import { createClientTrace } from '../public/core/client-trace.js';

test('createJsonStore caches reads, serializes concurrent updates, and reports errors', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'items.json');
  const reported = [];
  const store = createJsonStore({
    file,
    fallback: () => [],
    validate: list => {
      if (!Array.isArray(list)) throw new Error('must be array');
      return list;
    },
    onError: error => reported.push(error.message),
  });

  assert.deepEqual(await store.read(), []);
  await Promise.all([
    store.update(list => [...list, 'a']),
    store.update(list => [...list, 'b']),
    store.update(list => [...list, 'c']),
  ]);
  assert.deepEqual(await store.read(), ['a', 'b', 'c']);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), ['a', 'b', 'c']);

  // Reading again uses in-memory cache without failing even if file is temporarily removed.
  await fs.rm(file);
  assert.deepEqual(await store.read(), ['a', 'b', 'c']);

  store.invalidate();
  assert.deepEqual(await store.read(), []);
  assert.deepEqual(reported, []);

  // Mutating returned read() / update() objects must never corrupt the internal cache.
  const copy = await store.read();
  copy.push('mutated');
  assert.deepEqual(await store.read(), []);

  // Failed first update on corrupted disk file reports onError only once.
  await fs.writeFile(file, '{corrupt', 'utf8');
  store.invalidate();
  await assert.rejects(() => store.update(list => list));
  assert.equal(reported.length, 1);

  // Sync store also isolates caller mutations from its in-memory cache.
  const syncFile = path.join(dir, 'sync.json');
  const syncStore = createSyncJsonStore({ file: syncFile, fallback: () => ({ a: 1 }) });
  const initial = syncStore.read();
  initial.a = 999;
  assert.deepEqual(syncStore.read(), { a: 1 });
  const written = syncStore.write({ a: 2 });
  written.a = 888;
  assert.deepEqual(syncStore.read(), { a: 2 });
});

test('session-archive caches reads in memory and isolates caller mutations', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-archive-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const archive = createSessionArchive(path.join(dir, 'archive.json'));

  await archive.set('s1', true);
  const first = await archive.list();
  first.add('mutated');
  const second = await archive.list();
  assert.equal(second.has('s1'), true);
  assert.equal(second.has('mutated'), false);
});

test('logger attaches AsyncLocalStorage request context and gates debug by PIWEB_TRACE', async () => {
  const entries = [];
  const sink = {
    info: (_prefix, json) => entries.push(JSON.parse(json)),
    warn: (_prefix, json) => entries.push(JSON.parse(json)),
    error: (_prefix, json) => entries.push(JSON.parse(json)),
  };
  let traceFlag = false;
  const logger = createLogger('test', { sink, trace: () => traceFlag });

  await runWithRequestContext({ requestId: 'req-42', method: 'GET', route: '/api/state' }, async () => {
    logger.info('loaded', { ms: 12 });
    logger.debug('suppressed', { ms: 1 });
    traceFlag = true;
    logger.debug('captured', { ms: 2 });
  });

  assert.equal(entries.length, 2);
  assert.equal(entries[0].requestId, 'req-42');
  assert.equal(entries[0].route, '/api/state');
  assert.equal(entries[0].event, 'loaded');
  assert.equal(entries[1].event, 'captured');
  assert.equal(isTraceEnabled({ PIWEB_TRACE: '1' }), true);
  assert.equal(isTraceEnabled({ PIWEB_TRACE: '0' }), false);
});

test('runtime registry aggregates subsystem metrics safely and runs all shutdown hooks', async () => {
  const registry = createRuntimeRegistry();
  const closed = [];
  registry.register('ok', { metrics: () => ({ count: 3 }), shutdown: () => closed.push('ok') });
  registry.register('broken', {
    metrics: () => { throw new Error('boom'); },
    shutdown: () => { closed.push('broken'); throw new Error('close err'); },
  });

  assert.deepEqual(registry.snapshot(), { ok: { count: 3 }, broken: null });
  await registry.shutdownAll();
  assert.deepEqual(closed, ['ok', 'broken']);
});

test('session registry evicts oldest idle reopenable sessions when exceeding maxLiveSessions', async () => {
  let clock = 1000;
  const disposed = [];
  const makeSession = id => ({
    sessionId: id,
    isIdle: true,
    browserBusy: false,
    browserLastUsed: -Infinity,
    sessionManager: { getSessionId: () => id, getCwd: () => '/tmp', getSessionFile: () => `/tmp/${id}.jsonl` },
    subscribe: () => () => {},
    dispose: () => disposed.push(id),
    closeIdleBrowser: async () => {},
  });

  const registry = createSessionRegistry({
    buildSession: async manager => makeSession(manager.getSessionId()),
    recentUnarchived: async () => ({ getSessionId: () => 's1' }),
    getCurrentCwd: () => '/tmp',
    loadSession: async () => null,
    reopenSession: async () => null,
    archived: async () => false,
    commandModels: { match: () => null },
    canReopen: () => true,
    now: () => clock,
    idleMs: 600_000,
    maxLiveSessions: 2,
  });

  await registry.openLiveSession({ getSessionId: () => 's1' }, '/tmp');
  clock += 100;
  await registry.openLiveSession({ getSessionId: () => 's2' }, '/tmp');
  clock += 100;
  await registry.openLiveSession({ getSessionId: () => 's3' }, '/tmp');
  await registry.sweepIdle();

  assert.deepEqual(disposed, ['s1']);
  assert.equal(registry.metrics().liveSessions, 2);
  assert.equal(registry.metrics().maxLiveSessions, 2);
});

test('independent routes return unified { error, code } payload on /api/updates errors', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-upd-err-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const health = createModuleHealth({ log: () => {} });
  let captured = null;
  const handler = await createIndependentRequestHandler({
    configDirectory: dir,
    clientDiagnostics: async () => {},
    json: (_res, data, code = 200, headers = {}) => { captured = { data, code, headers }; },
    readJson: async () => ({}),
    health,
  });

  await handler({ method: 'DELETE' }, {}, new URL('http://localhost/api/updates'), { getUser: () => ({ id: 'u1' }) });
  assert.equal(captured.code, 405);
  assert.equal(captured.data.code, 'updateUnavailable');
  assert.ok(typeof captured.data.error === 'string' && captured.data.error.length > 0);
  handler.shutdown();
});

test('PiChatConnection uses addEventListener so multiple listeners coexist on a shared EventSource', async () => {
  const target = new EventTarget();
  target.readyState = 1;
  const receivedA = [];
  const receivedB = [];

  const connA = PiChatConnection.create({
    open: () => target,
    receive: event => receivedA.push(event),
    reconnect: () => {},
  });
  const connB = PiChatConnection.create({
    open: () => target,
    receive: event => receivedB.push(event),
    reconnect: () => {},
  });

  target.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind: 'ping' }) }));
  assert.deepEqual(receivedA, [{ kind: 'ping' }]);
  assert.deepEqual(receivedB, [{ kind: 'ping' }]);

  connA.dispose();
  target.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind: 'pong' }) }));
  assert.deepEqual(receivedA, [{ kind: 'ping' }]);
  assert.deepEqual(receivedB, [{ kind: 'ping' }, { kind: 'pong' }]);
  connB.dispose();
});

test('createSyncJsonStore, account-store, and appearance-store cache reads in memory', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-sync-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const store = createSyncJsonStore({
    file: path.join(dir, 'cfg.json'),
    fallback: () => ({ count: 0 }),
  });
  assert.deepEqual(store.read(), { count: 0 });
  store.write({ count: 7 });
  await fs.rm(path.join(dir, 'cfg.json'));
  assert.deepEqual(store.read(), { count: 7 });

  const account = createAccountStore(dir);
  account.write({ name: 'Alice', avatar: '', hidden: false });
  const copy = account.read();
  copy.name = 'Mutated';
  assert.equal(account.read().name, 'Alice');

  const appearance = createAppearanceStore(dir);
  appearance.write({ theme: 'dark' });
  assert.deepEqual(appearance.read(), { theme: 'dark' });
});

test('createClientTrace gates routine events unless debug trace is enabled, while reporting errors and slow renders', () => {
  const sent = [];
  let debug = false;
  const { trace, flush } = createClientTrace({
    enabled: () => debug,
    send: async (_url, opts) => { sent.push(JSON.parse(opts.body).events); },
  });

  trace('render-end', { durationMs: 40 });
  flush();
  assert.equal(sent.length, 0);

  trace('sse-error', { readyState: 2 });
  trace('render-end', { durationMs: 820 });
  flush();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].map(e => e.event), ['sse-error', 'render-end']);

  debug = true;
  trace('sse-open', { readyState: 1 });
  flush();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].map(e => e.event), ['sse-open']);
});

test('assertSignetCompatibility passes for current node-signet and rejects outdated implementations', async () => {
  const { createSignet } = await import('node-signet');
  assert.doesNotThrow(() => assertSignetCompatibility(createSignet));
  assert.throws(
    () => assertSignetCompatibility(() => ({ handle() {}, getUser() {} })),
    /npm ci/
  );
});

test('browser tool close action untracks browser resource so tracked metrics do not leak', async () => {
  const before = browserMetrics().tracked;
  const manager = { getSessionId: () => 'browser-leak-test' };
  const context = new EventEmitter();
  const page = Object.assign(new EventEmitter(), {
    isClosed: () => false,
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    goto: async () => {},
    url: () => 'https://example.test/',
    title: async () => 'Example',
    locator: () => ({ innerText: async () => 'Example' }),
  });
  context.newPage = async () => {
    context.emit('page', page);
    return page;
  };
  let tool;
  const browser = { newContext: async () => context, close: async () => {} };
  browserExtension({ registerTool: value => { tool = value; }, on() {} }, { launch: async () => browser });

  await tool.execute('t1', { action: 'open', url: 'https://example.test/' }, undefined, undefined, { sessionManager: manager });
  assert.equal(browserMetrics().tracked, before + 1);
  assert.equal(browserMetrics().open, 1);

  await tool.execute('t2', { action: 'close' }, undefined, undefined, { sessionManager: manager });
  assert.equal(browserMetrics().tracked, before);
  assert.equal(browserMetrics().open, 0);

  // Calling closeIdleSessionBrowsers after self-close is a clean no-op.
  await closeIdleSessionBrowsers(manager);
  assert.equal(browserMetrics().tracked, before);
});

test('bindRequestContext preserves AsyncLocalStorage fields for external EventEmitter callbacks', () => {
  const entries = [];
  const sink = {
    info: (_prefix, json) => entries.push(JSON.parse(json)),
    warn: (_prefix, json) => entries.push(JSON.parse(json)),
    error: (_prefix, json) => entries.push(JSON.parse(json)),
  };
  const logger = createLogger('http', { sink });
  const emitter = new EventEmitter();

  runWithRequestContext({ requestId: 'req-99', method: 'GET', route: '/api/state' }, () => {
    emitter.once('finish', bindRequestContext(() => {
      logger.warn('http-slow', { totalMs: 2100 });
    }));
  });

  // Emit completely outside runWithRequestContext.
  emitter.emit('finish');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].requestId, 'req-99');
  assert.equal(entries[0].method, 'GET');
  assert.equal(entries[0].route, '/api/state');
  assert.equal(entries[0].totalMs, 2100);
});

test('sessionRegistry.invalidate closes idle browsers before disposing live sessions', async () => {
  const events = [];
  const registry = createSessionRegistry({
    buildSession: async manager => ({
      sessionId: manager.getSessionId(),
      isIdle: true,
      browserBusy: false,
      browserLastUsed: -Infinity,
      sessionManager: { getSessionId: () => manager.getSessionId(), getCwd: () => '/tmp', getSessionFile: () => '/tmp/s1.jsonl' },
      subscribe: () => () => events.push('unsubscribe'),
      closeIdleBrowser: async () => { events.push('closeIdleBrowser'); },
      dispose: () => { events.push('dispose'); },
    }),
    recentUnarchived: async () => ({ getSessionId: () => 's1' }),
    getCurrentCwd: () => '/tmp',
    loadSession: async () => null,
    reopenSession: async () => null,
    archived: async () => false,
    commandModels: { match: () => null },
  });

  await registry.openLiveSession({ getSessionId: () => 's1' }, '/tmp');
  registry.invalidate();
  await Promise.resolve();

  assert.deepEqual(events, ['unsubscribe', 'closeIdleBrowser', 'dispose']);
});

test('canReopenSession allows reclaiming completely blank unsaved chats while protecting unsaved entries', () => {
  const missingFile = path.join(os.tmpdir(), `piweb-nonexistent-${Date.now()}.jsonl`);
  assert.equal(canReopenSession({ getSessionFile: () => missingFile, getEntries: () => [], getLeafId: () => null }), true);
  assert.equal(canReopenSession({ getSessionFile: () => missingFile, getEntries: () => [{ id: 'e1' }], getLeafId: () => 'e1' }), false);
});

test('ensureBrowserCapacity evicts oldest idle browser and rejects when all active browsers are busy', async () => {
  assert.equal(getMaxOpenBrowsers({ PIWEB_MAX_BROWSERS: '3' }), 3);
  assert.equal(getMaxOpenBrowsers({ PIWEB_MAX_BROWSERS: '0' }), 4);

  const m1 = {}, m2 = {};
  let open1 = true, open2 = true, busy1 = false, busy2 = true;
  const closed = [];
  const b1 = { active: () => open1, busy: () => busy1, lastUsed: 100, close: async () => { open1 = false; closed.push('b1'); } };
  const b2 = { active: () => open2, busy: () => busy2, lastUsed: 200, close: async () => { open2 = false; closed.push('b2'); } };
  const u1 = trackSessionBrowser(m1, b1);
  const u2 = trackSessionBrowser(m2, b2);
  try {
    await ensureBrowserCapacity(null, { maxOpen: 2 });
    assert.deepEqual(closed, ['b1']);
    assert.equal(open1, false);
    assert.equal(open2, true);

    // When all open browsers are busy, exceeding capacity rejects.
    open1 = true;
    busy1 = true;
    await assert.rejects(() => ensureBrowserCapacity(null, { maxOpen: 2 }), /Browser concurrency limit/);
  } finally {
    u1();
    u2();
  }
});
