import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {canReopenSession} from '../features/chat/session-files.mjs';
import {createSessionRegistry} from '../features/chat/session-registry.mjs';

const cwd = '/fixture', grace = 10 * 60_000;

function fixture({canReopen} = {}) {
  let time = 0;
  const disposed = [], managers = new Map();
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const registry = createSessionRegistry({
    now:() => time, canReopen, getCurrentCwd:() => cwd,
    recentUnarchived:async () => managers.get('A'),
    loadSession:async id => managers.has(id) ? {manager:managers.get(id), cwd} : null,
    archived:async () => false, commandModels:{match:() => null},
    async buildSession(manager) {
      const id = manager.getSessionId();
      return {sessionId:id, sessionManager:manager, model:{id:'fixture'}, isIdle:true, subscribe:() => () => {},
        dispose:() => disposed.push(id),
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
  const advance = delta => { time += delta; registry.sweepIdle(); };
  return {registry, add, open, request, advance, disposed, started, finish};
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
  f.advance(grace - 1);
  assert.deepEqual(f.disposed, []);
  f.advance(1);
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
  // An observer can receive the final event without pinning the conversation under test.
  await f.add('B');
  await f.request('observer', 'A', async () => { await f.registry.selectLoaded('B'); }, 'POST');
  f.advance(2 * grace);
  assert.equal(f.registry.status('A').streaming, true);
  assert.deepEqual(f.disposed, []);
  f.finish.resolve();
  await done.promise;
  assert.deepEqual(agent.sessionManager.messages, ['question']);
  f.advance(grace - 1);
  assert.deepEqual(f.disposed, []);
  f.advance(1);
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
  f.advance(2 * grace);
  assert.deepEqual(f.disposed, []);
  leave.resolve();
  await read;
  f.advance(grace);
  assert.deepEqual(f.disposed, ['A']);
  assert.ok(f.registry.status('B'));
});
