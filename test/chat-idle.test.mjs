import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {canReopenSession} from '../features/chat/session-files.mjs';
import {createSessionRegistry} from '../features/chat/session-registry.mjs';

const cwd = '/fixture', grace = 10 * 60_000;

function fixture({canReopen, onShutdown, beforeBuild, initializeAgent, beforeFind, allowsWorkspace, modelsQuery, stateQuery, draftStore,
  archived = async () => false} = {}) {
  let time = 0, created = 0;
  const disposed = [], closed = [], shutdowns = [], errors = [], aborts = [], managers = new Map(), agents = new Map();
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const registry = createSessionRegistry({
    now:() => time, canReopen, allowsWorkspace, getCurrentCwd:() => cwd,
    files:{
      create:() => seed('blank-' + ++created, false),
      recent:async (_cwd, excluded) => managers.has('A') && !excluded.includes('A') ? {id:'A', cwd} : null,
      async find(id) {
        await beforeFind?.(id);
        return managers.has(id) ? {id, cwd} : null;
      },
      open:({id}) => managers.get(id),
    },
    archived, modelsQuery, stateQuery, draftStore, commandModels:{match:() => null}, onRecoveryError:error => errors.push(error),
    async buildSession(manager) {
      const id = manager.getSessionId();
      await beforeBuild?.(id);
      const agent = {sessionId:id, sessionManager:manager, model:{id:'fixture'}, isIdle:true,
        subscribe(listener) { this.emit = listener; return () => { this.emit = null; }; },
        setSessionName: name => manager.appendSessionInfo(name),
        async abort() { aborts.push(id); finish.resolve(); },
        async shutdownExtensions() { shutdowns.push(id); await onShutdown?.(id); closed.push(id); },
        dispose:() => { assert.ok(shutdowns.includes(id)); disposed.push(id); },
        async prompt(input) { started.resolve(); await finish.promise; manager.messages.push(input); }};
      initializeAgent?.(agent);
      agents.set(id, agent);
      return agent;
    },
  });
  const sessions = registry.application;
  const request = (panel, requested, handler = () => {}, method = 'GET') => sessions.runRequest({panel, requested, method, cwd}, async () => {
    sessions.bindRequestPanel();
    await handler();
  });
  function seed(id, saved = true) {
    const manager = {
      getSessionId:() => id, getCwd:() => cwd, getLeafId:() => null, messages:[],
      appendSessionInfo(name) { this.name = name; },
    };
    if (saved) managers.set(id, manager);
    return manager;
  }
  async function openSession(id) {
    assert.equal(await request(undefined, id), true);
    return agents.get(id);
  }
  const add = id => { seed(id); return openSession(id); };
  const open = panel => sessions.subscribe({write() {}}, panel);
  const advance = delta => { time += delta; return registry.sweepIdle(); };
  return {registry, sessions, add, seed, openSession, open, request, advance, disposed, closed, errors, aborts, started, finish};
}

test('repeated new chats immediately release the previous blank runtime', async () => {
  const f = fixture();
  const panel = 'blank-tab';
  assert.equal(await f.sessions.runRequest({panel, method:'GET', cwd, blank:true}, f.sessions.bindRequestPanel), true);
  const disconnect = f.open(panel);
  for (let i = 0; i < 30; i++) {
    assert.equal(await f.sessions.runRequest({panel, method:'POST', cwd, switchView:true},
      () => f.sessions.startSession(cwd)), true);
    assert.equal(f.registry.metrics().liveSessions, 1);
  }
  const id = f.sessions.currentSessionId(panel);
  assert.deepEqual(f.sessions.drafts(cwd), []);
  await f.advance(grace);
  assert.equal(f.registry.metrics().liveSessions, 1);
  assert.equal(f.sessions.currentSessionId(panel), id);
  disconnect();
  await f.advance(grace);
  assert.equal(f.registry.metrics().liveSessions, 0);
  assert.equal(f.disposed.length, 31);
  assert.deepEqual(f.errors, []);
  await f.registry.shutdown();
});

test('a replaced blank chat stays live for other tabs and in-flight requests', async () => {
  const f = fixture();
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let reading;
  try {
    const first = 'first-tab', second = 'second-tab';
    assert.equal(await f.sessions.runRequest({panel:first, method:'GET', cwd, blank:true}, f.sessions.bindRequestPanel), true);
    const original = f.sessions.currentSessionId(first);
    assert.equal(await f.request(second, original), true);
    reading = f.request(second, original, async () => {
      started.resolve();
      await release.promise;
    });
    await started.promise;

    const newChat = panel => f.sessions.runRequest({panel, method:'POST', cwd, switchView:true}, () => f.sessions.startSession(cwd));
    assert.equal(await newChat(first), true);
    assert.equal(f.sessions.currentSessionId(second), original);
    assert.equal(f.registry.metrics().liveSessions, 2);
    assert.equal(await newChat(second), true);
    assert.equal(f.registry.metrics().liveSessions, 3);
    release.resolve();
    await reading;
    assert.equal(f.sessions.status(original), null);
    assert.equal(f.registry.metrics().liveSessions, 2);
  } finally {
    release.resolve();
    await reading;
    await f.registry.shutdown();
  }
});

test('a named blank chat is not saved when its first prompt fails before delivery', async () => {
  const saved = [], observed = Promise.withResolvers();
  const f = fixture({
    draftStore:{save:manager => saved.push(manager.getSessionId()), list:() => []},
    initializeAgent(agent) { agent.prompt = async () => { throw new Error('Input rejected'); }; },
  });
  try {
    const panel = 'blank-rejected';
    await f.sessions.runRequest({panel, method:'GET', cwd, blank:true}, f.sessions.bindRequestPanel);
    const sessionId = f.sessions.currentSessionId(panel);
    const detach = f.sessions.subscribe({write(line) {
      const event = JSON.parse(line.slice(6));
      if (event.delivery?.status === 'failed') observed.resolve();
    }}, panel);
    try {
      await f.sessions.renameSession(sessionId, cwd, 'Name typed before first send');
      await f.request(panel, sessionId,
        () => f.sessions.promptRequest(() => ({sessionId, requestId:'first-attempt-id', message:'First prompt'}), () => {}), 'POST');
      await observed.promise;
      assert.deepEqual(saved, []);
    } finally { detach(); }
  } finally { await f.registry.shutdown(); }
});

test('switching away during a rejected first prompt releases the blank chat once the task ends', async () => {
  const started = Promise.withResolvers(), rejectPrompt = Promise.withResolvers(), retired = Promise.withResolvers();
  const f = fixture({
    onShutdown:retired.resolve,
    initializeAgent(agent) {
      agent.prompt = async () => {
        started.resolve();
        await rejectPrompt.promise;
        throw new Error('Input rejected');
      };
    },
  });
  const panel = 'blank-with-prompt';
  try {
    await f.sessions.runRequest({panel, method:'GET', cwd, blank:true}, f.sessions.bindRequestPanel);
    const original = f.sessions.currentSessionId(panel);
    await f.request(panel, original,
      () => f.sessions.promptRequest(() => ({sessionId:original, requestId:'rejected-prompt-id', message:'First prompt'}), () => {}), 'POST');
    await started.promise;

    assert.equal(await f.sessions.runRequest({panel, method:'POST', cwd, switchView:true},
      () => f.sessions.startSession(cwd)), true);
    assert.equal(f.sessions.status(original)?.busy, true);
    rejectPrompt.resolve();
    assert.equal(await retired.promise, original);
    assert.equal(f.registry.metrics().liveSessions, 1);
  } finally {
    rejectPrompt.resolve();
    await f.registry.shutdown();
  }
});

test('a bound panel can discard a queued message while its session runtime cannot open', async () => {
  const panel = 'queue-recovery', id = 'A';
  let failBuild = false;
  const f = fixture({beforeBuild() { if (failBuild) throw new Error('Fixture failed to reopen'); }});
  const blocked = Promise.withResolvers();
  try {
    await f.add(id);
    await f.request(panel, id, () => {}, 'GET');
    const off = f.sessions.subscribe({write(line) {
      const event = JSON.parse(line.slice(6));
      if (event.queue?.blockedId) blocked.resolve(event.queue);
    }}, panel);
    try {
      const send = (message, queue = false) => f.request(panel, id,
        () => f.sessions.promptRequest(() => ({sessionId:id, requestId:queue ? 'waiting-prompt-id' : 'running-prompt-id', message, queue}), () => {}),
        'POST');
      await send('Running');
      await f.started.promise;
      await send('Waiting', true);
      failBuild = true;
      f.registry.invalidate(cwd);
      f.finish.resolve();
      const {blockedId} = await blocked.promise;
      await assert.rejects(f.sessions.changeQueue('another-panel', cwd, id, blockedId), {status:409});
      assert.deepEqual(await f.sessions.changeQueue(panel, cwd, id, blockedId), {count:0, paused:false, error:null});
    } finally { off(); }
  } finally {
    f.finish.resolve();
    await f.registry.shutdown();
  }
});
test('startup extension output is discoverable before and after runtime reclamation', async () => {
  const f = fixture({canReopen:canReopenSession});
  const manager = f.seed('extension');
  manager.getSessionFile = () => null;
  manager.getEntries = manager.getBranch = () => [{type:'custom_message', display:true, content:'Ready'}];
  await f.openSession('extension');
  assert.deepEqual(f.sessions.drafts(cwd).map(item => item.id), ['extension']);
  await f.advance(grace);
  assert.deepEqual(f.disposed, ['extension']);
  assert.deepEqual(f.sessions.drafts(cwd).map(item => item.id), ['extension']);
  const next = await f.openSession('extension');
  assert.equal(next.sessionManager, manager);
  assert.deepEqual(f.sessions.drafts(cwd).map(item => item.id), ['extension']);
  await f.registry.shutdown();
});

test('a runtime published during extension startup exposes the active run to state and stop requests', async () => {
  const idle = Promise.withResolvers();
  let stops = 0;
  const f = fixture({
    stateQuery:{archived:async () => false, sessionEntryToContextMessages:() => []},
    initializeAgent(agent) {
      Object.assign(agent, {
        isIdle:false, runActive:true, waitForIdle:() => idle.promise,
        async abort() {
          stops++;
          agent.isIdle = true;
          agent.runActive = false;
          agent.emit({type:'agent_settled'});
          idle.resolve();
        },
      });
    },
  });
  f.seed('A').getBranch = () => [];
  let runId;
  await f.request('tab', 'A', async () => {
    const snapshot = await f.sessions.readState({});
    assert.equal(snapshot.streaming, true);
    assert.ok(snapshot.runId);
    runId = snapshot.runId;
  });
  await f.advance(grace);
  assert.deepEqual(f.disposed, []);
  await f.request('tab', 'A', () => f.sessions.abortRequest(runId), 'POST');
  assert.equal(stops, 1);
  assert.equal(f.sessions.status('A').streaming, false);
  await f.registry.shutdown();
});

test('a failed startup snapshot leaves no disposed runtime in the live registry', async () => {
  let first;
  const f = fixture({initializeAgent(agent) {
    if (first) return;
    first = agent;
    agent.runActive = true;
    Object.defineProperty(agent, 'liveAssistant', {get() { throw new Error('snapshot unavailable'); }});
  }});
  await assert.rejects(f.add('A'), /snapshot unavailable/);
  assert.equal(first.emit, null);
  assert.equal(f.sessions.status('A'), null);
  assert.deepEqual(f.disposed, ['A']);
  assert.notEqual(await f.openSession('A'), first);
  await f.registry.shutdown();
});

test('a prompt received under the old tool policy cannot run after another panel changes it', async () => {
  const f = fixture();
  const manager = f.seed('A');
  const entries = [];
  manager.getEntries = () => entries;
  manager.appendCustomEntry = (customType, data) => entries.push({type:'custom', customType, data});
  const original = await f.openSession('A');
  await f.request('slow', 'A');
  const admitted = Promise.withResolvers(), body = Promise.withResolvers();
  const waiting = assert.rejects(f.request('slow', 'A', () => f.sessions.promptRequest(() => {
    admitted.resolve();
    return body.promise;
  }, () => assert.fail('unexpected acknowledgement')), 'POST'), {status:409});
  await admitted.promise;
  await f.request('settings', 'A', async () => {
    const {revision} = f.sessions.readSessionSettings('A');
    const result = await f.sessions.saveSessionSettings('A', {revision, changes:{toolMode:'disabled'}});
    assert.equal(result.values.toolMode, 'disabled');
  }, 'POST');
  body.resolve({sessionId:'A', message:'Queued under the old policy'});
  await waiting;
  assert.notEqual(await f.openSession('A'), original);
  assert.deepEqual(original.sessionManager.messages, []);
  await f.registry.shutdown();
});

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
  assert.equal(f.sessions.currentSessionId('left'), null);
  assert.equal(f.sessions.currentSessionId('right'), 'B');

  a.sessionManager.messages.push('saved');
  const reopen = f.open('left');
  assert.equal(await f.request('left', 'A', () => {
    assert.equal(f.sessions.readRequestContext().sessionId, 'A');
    assert.deepEqual(a.sessionManager.messages, ['saved']);
  }), true);
  assert.notEqual(await f.openSession('A'), a);
  reopen(); offB();
});

test('closing a panel during a reply leaves the reply running and starts grace at completion', async () => {
  const f = fixture();
  const agent = await f.add('A');
  const close = f.open('panel');
  const done = Promise.withResolvers();
  const watcher = f.sessions.subscribe({write(line) {
    if (JSON.parse(line.slice(6)).kind === 'done') done.resolve();
  }}, 'observer');
  await f.request('observer', 'A');
  await f.request('panel', 'A', () => f.sessions.promptRequest(async () => ({sessionId:'A',message:'question'}), () => {}), 'POST');
  await f.started.promise;
  close();
  await f.add('B');
  await f.request('observer', 'A', async () => { await f.sessions.selectSession('B', cwd); }, 'POST');
  await f.advance(2 * grace);
  assert.equal(f.sessions.status('A').streaming, true);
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
  assert.ok(f.sessions.status('B'));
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
  assert.ok(f.sessions.status('A'));
});

test('failed extension shutdown releases the instance once and the next opener builds another', async () => {
  let tries = 0;
  const f = fixture({onShutdown:() => { if (++tries === 1) throw new Error('extension shutdown failed'); }});
  const first = await f.add('A');
  await f.advance(grace);
  assert.equal(f.errors[0]?.message, 'extension shutdown failed');
  assert.deepEqual(f.disposed, ['A']);
  assert.equal(f.sessions.status('A'), null);
  const next = await f.openSession('A');
  assert.notEqual(first, next);
  assert.equal(tries, 1);
  assert.equal(await f.request('returning', 'A'), true);
});

test('invalidating Pi settings uses the original in-memory conversation on its next request', async () => {
  const f = fixture();
  const initial = await f.add('A');
  await f.request('panel', 'A');
  f.registry.invalidate(cwd);
  assert.ok(f.sessions.status('A'));
  await f.request('panel', 'A');
  const current = await f.openSession('A');
  assert.notEqual(current, initial);
  assert.equal(current.sessionManager, initial.sessionManager);
  assert.equal(f.sessions.currentSessionId('panel'), 'A');
});

test('concurrent openers share a single instance and cannot switch across workspaces', async () => {
  const f = fixture();
  const original = await f.add('shared');
  await f.advance(grace);
  const [one, two] = await Promise.all([f.openSession('shared'), f.openSession('shared')]);
  assert.equal(one, two);
  assert.notEqual(one, original);
  await f.add('draft');
  await f.request('tab', 'shared', async () => {
    assert.equal(await f.sessions.selectSession('draft', '/unrelated'), false);
    assert.equal(f.sessions.currentSessionId('tab'), 'shared');
    assert.equal(await f.sessions.selectSession('draft', cwd), true);
    assert.equal(f.sessions.currentSessionId('tab'), 'draft');
  }, 'POST');
  assert.equal(await f.request('tab', 'shared', () => assert.fail('stale write'), 'POST'), false);
  await f.registry.shutdown();
  assert.deepEqual(f.disposed.sort(), ['draft','shared','shared']);
});

test('a configuration update during opening retires the unpublished runtime and shares the replacement', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let builds = 0;
  const f = fixture({beforeBuild:async () => {
    if (++builds === 1) { entered.resolve(); await release.promise; }
  }});
  f.seed('A');
  const first = f.openSession('A');
  await entered.promise;
  f.registry.invalidate(cwd);
  const second = f.openSession('A');
  release.resolve();
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one, two);
  assert.equal(builds, 2);
  assert.deepEqual(f.disposed, ['A']);
  assert.equal(f.registry.metrics().liveSessions, 1);
  await f.registry.shutdown();
});

test('a model lookup cannot apply after its tab switched away and back', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const f = fixture({modelsQuery:{available:async () => {
    entered.resolve();
    await release.promise;
    return [{id:'next', provider:'fixture'}];
  }}});
  const agent = await f.add('A');
  await f.add('B');
  const writes = [];
  agent.setModel = model => { writes.push(model.id); agent.model = model; };
  const configure = panel => f.request(panel, 'A', () => f.sessions.configureRequest({
    kind:'model', value:'next', match:(_, models) => models[0],
  }), 'POST');
  const pending = configure('tab');
  await entered.promise;
  await f.request('tab', 'A', () => f.sessions.selectSession('B', cwd), 'POST');
  await f.request('tab', 'B', () => f.sessions.selectSession('A', cwd), 'POST');
  release.resolve();
  await assert.rejects(pending, {status:409});
  assert.deepEqual(writes, []);
  assert.equal(f.sessions.status('A').busy, false);
  assert.equal(await configure('tab'), true);
  assert.deepEqual(writes, ['next']);
  await f.registry.shutdown();
});

test('a model change already submitted to Pi still notifies the original session after switching', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const model = {provider:'fixture', id:'next'};
  const f = fixture({modelsQuery:{available:async () => [model]}});
  const agent = await f.add('A');
  await f.add('B');
  await f.request('observer', 'A');
  const changes = [];
  const disconnect = f.sessions.subscribe({write(line) {
    const event = JSON.parse(line.slice(6));
    if (event.kind === 'model') changes.push([event.sessionId, event.selectedModel.id]);
  }}, 'observer');
  agent.setModel = async value => {
    entered.resolve();
    await release.promise;
    agent.model = value;
  };
  const pending = f.request('tab', 'A', () => f.sessions.configureRequest({
    kind:'model', value:model.id, match:(_, models) => models[0],
  }), 'POST');
  await entered.promise;
  await f.request('tab', 'A', () => f.sessions.selectSession('B', cwd), 'POST');
  release.resolve();
  assert.equal(await pending, true);
  assert.equal(f.sessions.currentSessionId('tab'), 'B');
  assert.deepEqual(changes, [['A', 'next']]);
  disconnect();
  await f.registry.shutdown();
});

for (const kind of ['thinking', 'extension']) {
  test(kind + ' checks the original panel after an asynchronous archive lookup', async () => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const f = fixture({archived:async () => { entered.resolve(); await release.promise; return false; }});
    const agent = await f.add('A');
    await f.add('B');
    agent.getAvailableThinkingLevels = () => ['high'];
    agent.setThinkingLevel = agent.executeExtensionCommand = () => assert.fail('stale command');
    const pending = f.request('tab', 'A', () => {
      const operations = f.sessions.commandOperations();
      return kind === 'thinking' ? operations.applySetting(kind, 'high') : operations.executeExtensionCommand('demo', '');
    }, 'POST');
    await entered.promise;
    await f.request('tab', 'A', () => f.sessions.selectSession('B', cwd), 'POST');
    release.resolve();
    await assert.rejects(pending, {status:409});
    assert.equal(f.sessions.status('A').busy, false);
    await f.registry.shutdown();
  });
}

test('a removed workspace cannot be reached through a live or dormant session', async () => {
  let allowed = true;
  const f = fixture({allowsWorkspace:dir => allowed && dir === cwd});
  await f.add('A');
  await f.request('tab', 'A');
  allowed = false;
  assert.equal(await f.request('tab', 'A', () => assert.fail('live session')), false);
  await f.advance(grace);
  assert.equal(f.sessions.status('A'), null);
  assert.equal(await f.request('other', 'A', () => assert.fail('dormant session')), false);
  assert.equal(f.sessions.status('A'), null);
  await f.registry.shutdown();
});

test('an unloaded rename finishes before recent and explicit requests open the same session', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let lookups = 0;
  const f = fixture({beforeFind:async () => {
    if (++lookups === 1) { entered.resolve(); await release.promise; }
  }});
  const manager = f.seed('A');
  const renamed = f.sessions.renameSession('A', cwd, 'Saved name');
  await entered.promise;
  const recent = f.request('recent', undefined, () => assert.equal(manager.name, 'Saved name'));
  const explicit = f.request('explicit', 'A', () => assert.equal(manager.name, 'Saved name'));
  await new Promise(setImmediate);
  assert.equal(lookups, 1);
  assert.equal(f.sessions.status('A'), null);
  release.resolve();
  assert.deepEqual(await Promise.all([renamed, recent, explicit]), [true, true, true]);
  assert.equal(lookups, 2);
  assert.equal(f.sessions.currentSessionId('recent'), 'A');
  assert.equal(f.sessions.currentSessionId('explicit'), 'A');
  await f.registry.shutdown();
});

test('only the selected reply with the matching run id can be stopped', async () => {
  const f = fixture();
  await f.add('A');
  let runId;
  const done = Promise.withResolvers();
  const disconnect = f.sessions.subscribe({write(line) {
    const event = JSON.parse(line.slice(6));
    if (event.kind === 'streaming' && event.value) runId = event.runId;
    if (event.kind === 'done') done.resolve();
  }}, 'tab');
  await f.request('tab', 'A', () => f.sessions.promptRequest(async () => ({sessionId:'A', message:'question'}), () => {}), 'POST');
  await f.started.promise;
  const abort = id => f.request('tab', 'A', () => f.sessions.abortRequest(id), 'POST');
  assert.ok(runId);
  await assert.rejects(abort(null), {status:409});
  await assert.rejects(abort('an-older-reply'), {status:409});
  assert.deepEqual(f.aborts, []);
  assert.equal(await abort(runId), true);
  await done.promise;
  assert.deepEqual(f.aborts, ['A']);
  disconnect();
  await f.registry.shutdown();
});

test('slash and sidebar renames share validation and announce changes across the workspace', async () => {
  const f = fixture();
  const agent = await f.add('A');
  await f.add('B');
  await f.request('first', 'A');
  await f.request('second', 'B');
  const changes = [];
  const disconnect = f.sessions.subscribe({write(line) {
    changes.push(JSON.parse(line.slice(6)).kind);
  }}, 'second');

  await f.request('first', 'A', () => f.sessions.commandOperations().renameSession('  From slash  '), 'POST');
  assert.equal(agent.sessionManager.name, 'From slash');
  assert.equal(await f.sessions.renameSession('A', cwd, 'From sidebar'), true);
  assert.equal(agent.sessionManager.name, 'From sidebar');
  assert.deepEqual(changes, ['session', 'session']);

  const invalid = value => f.sessions.renameSession('A', cwd, value);
  await assert.rejects(invalid('  '), {status:400});
  await f.request('first', 'A', () => assert.rejects(
    f.sessions.commandOperations().renameSession('  '), {status:400},
  ));
  assert.deepEqual(changes, ['session', 'session']);
  disconnect();
  await f.registry.shutdown();
});
