import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {canReopenSession} from '../features/chat/session-files.mjs';
import {createSessionRegistry} from '../features/chat/session-registry.mjs';

const cwd = '/fixture', grace = 10 * 60_000;

function fixture({canReopen, onShutdown} = {}) {
  let time = 0;
  const disposed = [], closed = [], shutdowns = [], errors = [], managers = new Map();
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const registry = createSessionRegistry({
    now:() => time, canReopen, getCurrentCwd:() => cwd,
    recentUnarchived:async () => managers.get('A'),
    loadSession:async id => managers.has(id) ? {manager:managers.get(id), cwd} : null,
    archived:async () => false, commandModels:{match:() => null}, onRecoveryError:error => errors.push(error),
    async buildSession(manager) {
      const id = manager.getSessionId();
      return {sessionId:id, sessionManager:manager, model:{id:'fixture'}, isIdle:true, subscribe:() => () => {},
        async shutdownExtensions() { shutdowns.push(id); await onShutdown?.(id); closed.push(id); },
        dispose:() => { assert.ok(shutdowns.includes(id)); disposed.push(id); },
        async prompt(input) { started.resolve(); await finish.promise; manager.messages.push(input); }};
    },
  });
  const request = (panel, requested, handler = () => {}, method = 'GET') => registry.runRequest({panel, requested, method, cwd}, async () => {
    registry.bindRequestPanel();
    await handler();
  });
  async function add(id) {
    const manager = {getSessionId:() => id, getCwd:() => cwd, getLeafId:() => null, messages:[]};
    managers.set(id, manager);
    return registry.openLiveSession(manager, cwd);
  }
  const open = panel => registry.subscribe({write() {}}, panel);
  const advance = delta => { time += delta; return registry.sweepIdle(); };
  return {registry, add, open, request, advance, disposed, closed, errors, started, finish};
}

test('idle cleanup drops disconnected bindings and releases only unviewed chats', async () => {
  const f = fixture();
  const a = await f.add('A');
  await f.add('B');
  const offA = f.open('left');
  const offB = f.open('right');
  await f.request('left', 'A');
  await f.request('right', 'B');
  offA();
  await f.advance(grace - 1);
  assert.deepEqual(f.closed, []);
  assert.deepEqual(f.disposed, []);
  await f.advance(1);
  assert.deepEqual(f.closed, ['A']);
  assert.deepEqual(f.disposed, ['A']);
  assert.equal(f.registry.currentSessionId('left'), null);
  assert.equal(f.registry.currentSessionId('right'), 'B');

  a.sessionManager.messages.push('saved');
  const reopen = f.open('left');
  assert.equal(await f.request('left', 'A', () => {
    assert.equal(f.registry.readRequestContext().sessionId, 'A');
    assert.deepEqual(a.sessionManager.messages, ['saved']);
  }), true);
  assert.notEqual(await f.registry.openLiveSession(a.sessionManager, cwd), a);
  reopen(); offB();
});

test('closing a panel during a reply leaves the reply running and starts grace at completion', async () => {
  const f = fixture();
  const agent = await f.add('A');
  const close = f.open('panel');
  const done = Promise.withResolvers();
  const watcher = f.registry.subscribe({write(line) {
    if (JSON.parse(line.slice(6)).kind === 'done') done.resolve();
  }}, 'observer');
  await f.request('observer', 'A');
  await f.request('panel', 'A', () => f.registry.promptRequest(async () => ({sessionId:'A',message:'question'}), () => {}), 'POST');
  await f.started.promise;
  close();
  await f.add('B');
  await f.request('observer', 'A', async () => { await f.registry.selectLoaded('B'); }, 'POST');
  await f.advance(2 * grace);
  assert.equal(f.registry.status('A').streaming, true);
  assert.deepEqual(f.closed, []);
  assert.deepEqual(f.disposed, []);
  f.finish.resolve();
  await done.promise;
  assert.deepEqual(agent.sessionManager.messages, ['question']);
  await f.advance(grace - 1);
  assert.deepEqual(f.closed, []);
  assert.deepEqual(f.disposed, []);
  await f.advance(1);
  assert.deepEqual(f.closed, ['A']);
  assert.deepEqual(f.disposed, ['A']);
  watcher();
});

test('an in-memory branch selection is not reconstructable from the last saved entry', () => {
  const manager = {getSessionFile:() => fileURLToPath(import.meta.url), getEntries:() => [{id:'old'},{id:'saved'}]};
  assert.equal(canReopenSession({...manager,getLeafId:() => 'old'}), false);
  assert.equal(canReopenSession({...manager,getLeafId:() => null}), false);
  assert.equal(canReopenSession({...manager,getLeafId:() => 'saved'}), true);
});

test('idle cleanup preserves unfinished requests and chats that cannot yet be reopened', async () => {
  const f = fixture({canReopen:manager => manager.getSessionId() !== 'B'});
  await f.add('A');
  await f.add('B');
  const entered = Promise.withResolvers(), leave = Promise.withResolvers();
  const read = f.request('reader', 'A', async () => { entered.resolve(); await leave.promise; });
  await entered.promise;
  await f.advance(2 * grace);
  assert.deepEqual(f.disposed, []);
  leave.resolve();
  await read;
  await f.advance(grace);
  assert.deepEqual(f.disposed, ['A']);
  assert.ok(f.registry.status('B'));
});

test('a returning request waits for an in-progress extension shutdown without losing the chat', async () => {
  const entered = Promise.withResolvers(), leave = Promise.withResolvers();
  let closes = 0;
  const f = fixture({onShutdown:async () => { closes++; entered.resolve(); await leave.promise; }});
  await f.add('A');
  const sweep = f.advance(grace);
  await entered.promise;
  const nextSweep = f.advance(1);
  let resumed = false;
  const request = f.request('panel', 'A', () => { resumed = true; });
  await new Promise(setImmediate);
  assert.equal(resumed, false);
  assert.equal(closes, 1);
  assert.deepEqual(f.disposed, []);
  leave.resolve();
  await Promise.all([request, sweep, nextSweep]);
  assert.equal(resumed, true);
  assert.deepEqual(f.disposed, ['A']);
  assert.equal(closes, 1);
  assert.ok(f.registry.status('A'));
});

test('failed extension shutdown releases the instance once and the next opener builds another', async () => {
  let tries = 0;
  const f = fixture({onShutdown:() => { if (++tries === 1) throw new Error('extension shutdown failed'); }});
  const first = await f.add('A');
  await f.advance(grace);
  assert.equal(f.errors[0]?.message, 'extension shutdown failed');
  assert.deepEqual(f.disposed, ['A']);
  assert.equal(f.registry.status('A'), null);
  const next = await f.registry.openLiveSession(first.sessionManager, cwd);
  assert.notEqual(first, next);
  assert.equal(tries, 1);
  assert.equal(await f.request('returning', 'A'), true);
});

test('invalidating Pi settings uses the original in-memory conversation on its next request', async () => {
  const f = fixture();
  const initial = await f.add('A');
  await f.request('panel', 'A');
  f.registry.invalidate(cwd);
  assert.ok(f.registry.status('A'));
  await f.request('panel', 'A');
  const current = await f.registry.openLiveSession(initial.sessionManager, cwd);
  assert.notEqual(current, initial);
  assert.equal(current.sessionManager, initial.sessionManager);
  assert.equal(f.registry.currentSessionId('panel'), 'A');
});
