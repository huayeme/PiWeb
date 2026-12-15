import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { assertSignetCompatibility } from '../core/instance-config.mjs';
import { createJsonStore, createSyncJsonStore } from '../core/json-store.mjs';
import { bindRequestContext, createLogger, isTraceEnabled, runWithRequestContext, setTraceEnabled } from '../core/logger.mjs';
import { createRuntimeRegistry } from '../core/runtime-registry.mjs';
import { createModuleHealth } from '../core/module-health.mjs';
import { createSessionArchive } from '../features/chat/session-archive.mjs';
import { canReopenSession } from '../features/chat/session-files.mjs';
import { createSessionRegistry } from '../features/chat/session-registry.mjs';
import { createAccountStore } from '../features/settings/account-store.mjs';
import { createAppearanceStore } from '../features/settings/appearance-store.mjs';
import { createIndependentRequestHandler } from '../routes/independent-routes.mjs';
import { PiChatConnection } from '../public/core/chat-connection.js';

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

  await fs.rm(file);
  assert.deepEqual(await store.read(), ['a', 'b', 'c']);

  store.invalidate();
  assert.deepEqual(await store.read(), []);
  assert.deepEqual(reported, []);

  const copy = await store.read();
  copy.push('mutated');
  assert.deepEqual(await store.read(), []);

  await fs.writeFile(file, '{corrupt', 'utf8');
  store.invalidate();
  await assert.rejects(() => store.update(list => list));
  assert.equal(reported.length, 1);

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

test('logger attaches AsyncLocalStorage request context and gates debug by configured trace', async () => {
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
  setTraceEnabled(true);
  assert.equal(isTraceEnabled(), true);
  setTraceEnabled(false);
  assert.equal(isTraceEnabled(), false);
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
  const evicted = Promise.withResolvers();
  const makeSession = id => ({
    sessionId: id,
    isIdle: true,
    browserBusy: false,
    browserLastUsed: -Infinity,
    sessionManager: { getSessionId: () => id, getCwd: () => '/tmp', getSessionFile: () => `/tmp/${id}.jsonl` },
    subscribe: () => () => {},
    dispose: () => { disposed.push(id); evicted.resolve(); },
    closeIdleBrowser: async () => {},
  });

  const registry = createSessionRegistry({
    buildSession: async manager => makeSession(manager.getSessionId()),
    getCurrentCwd: () => '/tmp',
    files:{
      find:id => ({id, cwd:'/tmp'}),
      open:({id, cwd}) => ({getSessionId:() => id, getCwd:() => cwd}),
    },
    archived: async () => false,
    commandModels: { match: () => null },
    canReopen: () => true,
    now: () => clock,
    idleMs: 600_000,
    maxLiveSessions: 2,
  });

  const visit = id => registry.application.runRequest({method:'GET', cwd:'/tmp', requested:id}, () => {});
  assert.equal(await visit('s1'), true);
  clock += 100;
  assert.equal(await visit('s2'), true);
  clock += 100;
  assert.equal(await visit('s3'), true);
  await registry.sweepIdle();
  await evicted.promise;

  assert.deepEqual(disposed, ['s1']);
  assert.equal(registry.metrics().liveSessions, 2);
  assert.equal(registry.metrics().maxLiveSessions, 2);
});

test('independent routes leave the update endpoint to the update handler', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-upd-err-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const health = createModuleHealth({ log: () => {} });
  let captured = null;
  const handler = await createIndependentRequestHandler({
    configDirectory: dir,
    json: (_res, data, code = 200, headers = {}) => { captured = { data, code, headers }; },
    health,
  });

  assert.equal(await handler({ method:'GET' }, {}, new URL('http://localhost/api/updates')), false);
  assert.equal(captured, null);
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

test('state stores cache reads and appearance always reads the configuration file', async t => {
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
  await fs.writeFile(path.join(dir, 'account.json'), JSON.stringify({name:'Alice'}));
  const copy = account.read();
  copy.name = 'Mutated';
  assert.equal(account.read().name, 'Alice');
  assert.deepEqual(account.read(), {name:'Alice',avatar:'',hidden:false});
  const profile = {name:'Élodie',avatar:'data:image/png;base64,YQ==',hidden:true};
  assert.deepEqual(account.write({...profile,name:' Élodie '}), profile);
  assert.throws(() => account.write({...profile,avatar:'data:image/svg+xml;base64,YQ=='}), {status:400});
  assert.throws(() => account.write({...profile,name:' '.repeat(25)}), {status:400});
  assert.throws(() => account.write({...profile,hidden:'true'}), {status:400});
  assert.deepEqual(createAccountStore(dir).read(), profile);

  const appearance = createAppearanceStore(dir);
  await fs.writeFile(path.join(dir, 'appearance.json'), JSON.stringify({theme:'dark'}));
  assert.deepEqual(appearance.read(), { theme:'dark', style:'bubble', textSize:'standard', showVoice:true });
  await fs.writeFile(path.join(dir, 'appearance.json'), JSON.stringify({ theme: 'light', style: 'bare', sidebarCollapsed: true }));
  assert.deepEqual(appearance.read(), { theme:'light', style:'bare', textSize:'standard', showVoice:true });
  assert.deepEqual(appearance.update({style:'bubble'}), {theme:'light', style:'bubble', textSize:'standard', showVoice:true});
  assert.throws(() => appearance.update({style:'invalid'}), {status:400});
  assert.equal(createAppearanceStore(dir).read().style, 'bubble');
});

test('assertSignetCompatibility passes for current node-signet and rejects outdated implementations', async () => {
  const { createSignet } = await import('node-signet');
  assert.doesNotThrow(() => assertSignetCompatibility(createSignet));
  assert.throws(
    () => assertSignetCompatibility(() => ({ handle() {}, getUser() {} })),
    /npm ci/
  );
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

  emitter.emit('finish');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].requestId, 'req-99');
  assert.equal(entries[0].method, 'GET');
  assert.equal(entries[0].route, '/api/state');
  assert.equal(entries[0].totalMs, 2100);
});

test('new settings preserve the conversation and stop old extensions before rebuilding it', async () => {
  const events = [];
  const agents = [];
  const manager = {getSessionId:() => 's1', getCwd:() => '/tmp', getSessionFile:() => '/tmp/s1.jsonl'};
  const registry = createSessionRegistry({
    async buildSession(manager) {
      const agent = {
        sessionId:manager.getSessionId(), isIdle:true, sessionManager:manager,
        subscribe:() => () => events.push('unsubscribe'),
        shutdownExtensions:async () => { events.push('shutdownExtensions'); },
        dispose:() => { events.push('dispose'); },
      };
      agents.push(agent);
      return agent;
    },
    getCurrentCwd: () => '/tmp',
    files:{find:() => ({id:'s1', cwd:'/tmp'}), open:() => manager},
    archived: async () => false,
    commandModels: { match: () => null },
  });

  const sessions = registry.application;
  const visit = () => sessions.runRequest({method:'GET', panel:'fixture', cwd:'/tmp', requested:'s1'}, sessions.bindRequestPanel);
  assert.equal(await visit(), true);
  const previous = agents.at(-1);
  registry.invalidate();
  assert.deepEqual(events, []);
  assert.ok(sessions.status('s1'));
  assert.equal(await visit(), true);
  const current = agents.at(-1);
  assert.notEqual(current, previous);
  assert.equal(current.sessionManager, manager);
  assert.equal(sessions.currentSessionId('fixture'), 's1');
  assert.deepEqual(events, ['unsubscribe', 'shutdownExtensions', 'dispose']);
});

test('canReopenSession allows reclaiming completely blank unsaved chats while protecting unsaved entries', () => {
  const missingFile = path.join(os.tmpdir(), `piweb-nonexistent-${Date.now()}.jsonl`);
  assert.equal(canReopenSession({ getSessionFile: () => missingFile, getEntries: () => [], getLeafId: () => null }), true);
  assert.equal(canReopenSession({ getSessionFile: () => missingFile, getEntries: () => [{ id: 'e1' }], getLeafId: () => 'e1' }), false);
});
