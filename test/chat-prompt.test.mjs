import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {SessionManager, sessionEntryToContextMessages} from '@earendil-works/pi-coding-agent';
import {createChatTasks} from '../features/chat/chat-tasks.mjs';
import {createSessionFork} from '../features/chat/session-fork.mjs';
import {createSessionRoutes} from '../features/chat/session-routes.mjs';
import {createStateQuery} from '../features/chat/state-query.mjs';
import {removeSteering} from '../core/pi-steering.mjs';

const text = text => ({type:'text', text});
const image = {type:'image', data:'fixture-image', mimeType:'image/png'};
const message = (role, ...content) => ({role, content, timestamp:Date.now()});
const archived = async () => false;

function fixture({previous = true, checkArchived = archived} = {}) {
  const manager = SessionManager.inMemory();
  const tasks = createChatTasks({publish:emit});
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const done = Promise.withResolvers();
  const events = [];
  let runs = 0;
  let selectedInPanel = true;
  let priorAnswer;
  if (previous) {
    manager.appendMessage(message('user', text('Earlier question')));
    priorAnswer = manager.appendMessage(message('assistant', text('Earlier answer')));
  }
  const session = {
    sessionManager:manager, sessionId:manager.getSessionId(), model:{id:'fixture'},
    async prompt(input, options) {
      runs++;
      started.resolve({input, options});
      await finish.promise;
    },
  };
  const selected = tasks.attach({session, sequence:0});
  function emit(record, payload) {
    events.push({...payload, sequence:++record.sequence});
    if (payload.kind === 'done') done.resolve();
  }
  const routes = createSessionRoutes({
    tasks, archived:checkArchived, emit,
    host:{
      assertLive:record => assert.equal(record, selected),
      isSelected:record => selectedInPanel && record === selected,
    },
  });
  const readState = createStateQuery({archived, sessionEntryToContextMessages, promptSnapshot:routes.snapshot});
  return {tasks, events, started, finish, done, priorAnswer, selected, routes, readState, runs:() => runs,
    selectInPanel: selected => { selectedInPanel = selected; },
    async send(input, acknowledge = () => {}, panel = 'test-panel') {
      const sessionId = selected.session.sessionId;
      let ack;
      await routes.send(selected, async () => ({sessionId, ...input}), panel, result => { acknowledge(result); ack = result; });
      assert.equal(ack.ok, true);
      return ack;
    },
  };
}

function steeringFixture(options = {}) {
  const f = fixture(options);
  const {session} = f.selected;
  const queue = [];
  let steerCalls = 0;
  let abortCalls = 0;
  Object.assign(session, {
    canSteer:true,
    async steer(input, {validate, onQueued}) {
      steerCalls++;
      if (await options.beforeQueue?.(input) === 'handled') return 'handled';
      validate();
      const user = message('user', text(input));
      onQueued(user);
      queue.push(user);
      return 'queued';
    },
    removeSteering(owned) {
      const removed = queue.filter(user => owned.has(user));
      queue.splice(0, queue.length, ...queue.filter(user => !owned.has(user)));
      return removed;
    },
    async abort() { abortCalls++; },
  });
  return Object.assign(f, {
    queue, steerCalls:() => steerCalls, abortCalls:() => abortCalls,
    steerBody: (requestId, input = 'The same user text') => ({steer:true, runId:f.selected.runId, requestId, message:input}),
    agentEvent: type => f.tasks.agentEvent(f.selected, {type}),
    persist(user) {
      const entryId = session.sessionManager.appendMessage(user);
      f.routes.userPersisted(f.selected, session.sessionManager.getBranch().at(-1));
      return entryId;
    },
  });
}

test('a run started during extension initialization has a stop target and keeps its identity at agent_start', async () => {
  const {tasks, selected, events} = fixture();
  const idle = Promise.withResolvers();
  let aborted = false;
  Object.assign(selected.session, {
    runActive:true, canSteer:false, waitForIdle:() => idle.promise,
    liveAssistant:message('assistant', text('Startup output')),
    async abort() { aborted = true; },
  });
  tasks.resume(selected);
  const {runId} = selected;
  assert.ok(runId);
  assert.equal(tasks.busy(selected), true);
  assert.equal(selected.canSteer, false);
  assert.equal(selected.liveMessage.content[0].text, 'Startup output');
  selected.session.canSteer = true;
  tasks.agentEvent(selected, {type:'agent_start'});
  assert.equal(selected.runId, runId);
  assert.equal(selected.canSteer, true);
  await tasks.stop(selected);
  assert.equal(aborted, true);
  assert.equal(selected.canSteer, false);

  tasks.agentEvent(selected, {type:'agent_settled'});
  tasks.agentEvent(selected, {type:'agent_start'});
  const next = selected.runId;
  assert.notEqual(next, runId);
  selected.session.runActive = false;
  idle.resolve();
  await idle.promise;
  assert.equal(selected.runId, next);
  assert.deepEqual(events.filter(event => event.kind === 'streaming').map(event => event.runId), [runId, null, next]);
});

test('a recovered startup run clears when native preparation never emits agent_settled', async () => {
  const {tasks, selected, done} = fixture();
  const idle = Promise.withResolvers();
  Object.assign(selected.session, {runActive:true, waitForIdle:() => idle.promise});
  tasks.resume(selected);
  assert.equal(selected.streaming, true);
  selected.session.runActive = false;
  idle.resolve();
  await done.promise;
  assert.equal(selected.runId, null);
  assert.equal(tasks.busy(selected), false);
});

test('duplicates of one steering request share the native admission and correlate the saved object', async () => {
  const f = steeringFixture();
  const original = {requestId:'original-prompt-fixture', message:'The same user text'};
  await f.send(original);
  (await f.started.promise).options.preflightResult('started');
  f.agentEvent('agent_start');
  const first = f.steerBody('first-steering-fixture');
  const second = f.steerBody('second-steering-fixture');
  assert.equal(f.events.find(event => event.kind === 'streaming').runId, first.runId);

  const [one, duplicate, two] = await Promise.all([f.send(first), f.send(first), f.send(second)]);
  assert.deepEqual([one.status, duplicate.status, two.status], ['received', 'received', 'received']);
  assert.equal(f.steerCalls(), 2);
  assert.equal(f.runs(), 1);
  assert.equal(f.events.some(event => event.kind === 'user'), false);

  const firstId = f.persist(message('user', text(original.message)));
  const steerIds = f.queue.splice(0).map(user => f.persist(user));
  assert.deepEqual(f.events.filter(event => event.kind === 'user').map(event => event.message.requestId),
    [original.requestId, first.requestId, second.requestId]);
  const state = await f.readState(f.selected);
  assert.deepEqual(state.messages.slice(-3).map(user => [user.entryId, user.requestId]),
    [[firstId, original.requestId], [steerIds[0], first.requestId], [steerIds[1], second.requestId]]);
  assert.equal((await f.send(first)).status, 'accepted');

  f.agentEvent('agent_end');
  f.agentEvent('agent_settled');
  f.finish.resolve();
  await f.done.promise;
  assert.deepEqual(f.events.filter(event => event.kind === 'streaming').map(event => event.value), [true, false]);
  assert.equal(f.events.filter(event => event.kind === 'done').length, 1);
});

test('an idle, ended, archived, or switched session rejects steering without a new prompt', async () => {
  let locked = false;
  const f = steeringFixture({checkArchived:async () => locked});
  const requestId = 'disallowed-steering-fixture';
  const runId = '11111111-1111-4111-a111-111111111111';
  await assert.rejects(f.send({...f.steerBody(requestId), runId}), {status:409});
  f.agentEvent('agent_start');
  const input = f.steerBody(requestId);
  for (const change of [{requestId:undefined}, {runId:undefined}, {message:' /demo'}, {images:[image]},
    {extension:true}, {message:123}, {steer:'true'}]) {
    await assert.rejects(f.send({...input, ...change}), {status:400});
  }
  locked = true;
  await assert.rejects(f.send(input), {status:403});
  locked = false;
  f.selectInPanel(false);
  await assert.rejects(f.send(input), {status:409});
  f.selectInPanel(true);
  f.agentEvent('agent_end');
  await assert.rejects(f.send(input), {status:409});
  f.agentEvent('agent_settled');
  f.agentEvent('agent_start');
  await assert.rejects(f.send(input), {status:409});
  assert.equal(f.steerCalls(), 0);
  assert.equal(f.runs(), 0);
});

test('stopping removes pending steering and still accepts a message Pi already took for persistence', async () => {
  const f = steeringFixture();
  f.agentEvent('agent_start');
  const consumed = f.steerBody('already-consumed-fixture');
  const remaining = f.steerBody('still-in-queue-fixture');
  await f.send(consumed);
  await f.send(remaining);
  const inFlight = f.queue.shift();
  await f.tasks.stop(f.selected);
  assert.equal(f.abortCalls(), 1);
  assert.deepEqual(f.queue, []);
  f.persist(inFlight);
  f.agentEvent('agent_settled');

  assert.deepEqual(f.events.filter(event => event.kind === 'prompt-delivery').map(({delivery}) => [delivery.requestId, delivery.status]),
    [[remaining.requestId, 'failed'], [consumed.requestId, 'accepted']]);
  f.agentEvent('agent_start');
  assert.equal((await f.send(remaining)).status, 'failed');
  await assert.rejects(f.send({message:remaining.message, requestId:remaining.requestId}), {status:409});
  assert.equal(f.steerCalls(), 2);
  assert.equal(f.runs(), 0);
});

test('settlement expires the native queue and invalidates an input hook from the previous run', async () => {
  const inputEntered = Promise.withResolvers();
  const finishInput = Promise.withResolvers();
  const delayed = 'Wait in Pi input';
  const f = steeringFixture({async beforeQueue(value) {
    if (value === delayed) {
      inputEntered.resolve();
      await finishInput.promise;
    }
  }});
  f.agentEvent('agent_start');
  const queued = f.steerBody('never-persisted-fixture');
  await f.send(queued);
  const delayedResponse = f.send(f.steerBody('pending-input-hook-fixture', delayed));
  await inputEntered.promise;
  f.agentEvent('agent_end');
  f.agentEvent('agent_settled');
  f.agentEvent('agent_start');
  finishInput.resolve();
  await assert.rejects(delayedResponse, {status:409});
  assert.deepEqual(f.queue, []);
  assert.equal((await f.send(queued)).status, 'failed');
  assert.equal(f.events.some(event => event.kind === 'user'), false);
  assert.equal(f.events.filter(event => event.kind === 'done').length, 1);
});

test('an extension command can finish while the Pi run it started is still streaming', async () => {
  const f = steeringFixture();
  const {selected} = f;
  selected.session.hasExtensionCommand = value => value === '/demo';
  await f.send({message:'/demo', extension:true, requestId:'run-extension-fixture'});
  const {options} = await f.started.promise;
  assert.equal(selected.streaming, false);

  f.agentEvent('agent_start');
  const runId = selected.runId;
  assert.ok(runId);
  assert.equal((await f.readState(selected)).canSteer, true);
  options.preflightResult('handled');
  f.finish.resolve();
  await new Promise(setImmediate);
  assert.equal(f.routes.snapshot(selected).deliveries.at(-1).status, 'handled');
  assert.equal(selected.streaming, true);
  assert.equal(f.tasks.steerRun(selected), runId);
  assert.equal(f.events.some(event => event.kind === 'done'), false);

  await f.tasks.stop(selected);
  assert.equal(f.tasks.steerRun(selected), null);
  assert.equal((await f.readState(selected)).canSteer, false);
  assert.deepEqual(f.events.filter(event => event.kind === 'steering').map(({runId, canSteer}) => ({runId, canSteer})),
    [{runId, canSteer:false}]);
  f.agentEvent('agent_end');
  f.agentEvent('agent_settled');
  assert.equal(selected.runId, null);
  assert.deepEqual(f.events.filter(event => event.kind === 'streaming').map(({value, runId}) => ({value, runId})),
    [{value:true, runId}, {value:false, runId:null}]);
  assert.equal(f.events.filter(event => event.kind === 'done').length, 1);
});

test('Pi may handle steering in an input hook without adding a user row', async () => {
  const f = steeringFixture({beforeQueue:() => 'handled'});
  f.agentEvent('agent_start');
  const body = f.steerBody('handled-steering-fixture');
  assert.equal((await f.send(body)).status, 'handled');
  assert.equal((await f.send(body)).status, 'handled');
  assert.equal(f.steerCalls(), 1);
  assert.deepEqual(f.queue, []);
  assert.equal(f.events.some(event => event.kind === 'user'), false);
});

test('Pi queue cleanup preserves unrelated steering order, mode and follow-ups', () => {
  const first = {}, web = {}, second = {}, followUp = {};
  const steering = [first, web, second];
  const followUps = [followUp];
  const agent = {
    steeringMode:'one-at-a-time',
    peekQueuedMessages() {
      const queue = steering.length ? steering : followUps;
      return queue.slice(0, this.steeringMode === 'all' ? queue.length : 1);
    },
    clearSteeringQueue:() => { steering.length = 0; },
    steer:user => steering.push(user),
  };
  assert.deepEqual(removeSteering({agent}, new Set([web])), [web]);
  assert.equal(agent.steeringMode, 'one-at-a-time');
  assert.equal(steering[0], first);
  assert.equal(steering[1], second);
  assert.deepEqual(followUps, [followUp]);
});

for (const previous of [true, false]) {
  test(`HTTP receipt and Pi persistence remain distinct ${previous ? 'after an earlier turn' : 'in a new conversation'}`, async () => {
    const f = fixture({previous});
    const {selected} = f;
    const requestId = 'fixture-request-id';
    const ack = await f.send({message:'New question', images:[image], requestId});
    assert.deepEqual(ack, {ok:true, requestId, status:'received'});
    const {input, options} = await f.started.promise;
    assert.equal(input, 'New question');
    assert.deepEqual(options.images, [image]);
    const pending = await f.readState(selected, {rounds:10});
    assert.equal(f.events.some(event => event.kind === 'user'), false);
    assert.equal(pending.streaming, true);
    assert.deepEqual(pending.messages.map(m => m.role), previous ? ['user', 'assistant'] : []);
    assert.deepEqual(pending.promptDeliveries, [{requestId, status:'received', entryId:undefined, error:undefined}]);

    const manager = selected.session.sessionManager;
    options.preflightResult('started');
    const normalized = message('user', text('Normalized question'), image);
    const savedId = manager.appendMessage(normalized);
    f.routes.userPersisted(selected, manager.getBranch().at(-1));
    f.tasks.live(selected, message('assistant', text('New reply')));
    const live = await f.readState(selected);
    assert.equal(live.messages.length, pending.messages.length + 2);
    assert.equal(live.messages.at(-2).entryId, savedId);
    assert.equal(live.messages.at(-2).requestId, requestId);
    assert.deepEqual(live.messages.at(-2).content, [text('Normalized question'), image]);
    assert.deepEqual(live.messages.at(-1).content, [text('New reply')]);
    const userEvent = f.events.find(event => event.kind === 'user');
    assert.equal(userEvent.message.entryId, savedId);
    assert.equal(userEvent.message.requestId, requestId);
    assert.ok(userEvent.sequence <= live.sequence);

    manager.appendMessage(message('assistant', text('New reply')));
    f.tasks.live(selected, null);
    f.finish.reject(new Error('model ran but the reply failed'));
    await f.done.promise;
    const settled = await f.readState(selected);
    assert.equal(settled.streaming, false);
    assert.equal(settled.messages.length, live.messages.length);
    assert.equal(settled.messages.at(-2).entryId, savedId);
    assert.equal(settled.promptDeliveries.at(-1).status, 'accepted');
    assert.equal((await f.send({requestId, message:'New question'}, undefined, 'different-panel')).status, 'accepted');
    assert.equal(f.runs(), 1);
  });
}

test('legacy branch sends and retries leave the conversation untouched', async () => {
  const f = fixture();
  const snapshot = await f.readState(f.selected);
  await assert.rejects(f.send({branchLeafId:f.priorAnswer, message:'Continue this branch'}), {status:400});
  await assert.rejects(f.send({retryEntryId:f.priorAnswer}), {status:400});
  assert.deepEqual(await f.readState(f.selected), snapshot);
  assert.deepEqual(f.events, []);
  assert.equal(f.tasks.busy(f.selected), false);

  await f.send({branchLeafId:null, message:'Continue this conversation'});
  assert.equal((await f.started.promise).input, 'Continue this conversation');
  f.finish.resolve();
  await f.done.promise;
});

test('preflight failure publishes a retryable delivery without a phantom user entry', async () => {
  const f = fixture();
  const requestId = 'fails-before-saving';
  await f.send({message:'Fails before saving', requestId});
  await f.started.promise;
  assert.equal((await f.readState(f.selected)).messages.at(-1).entryId, f.priorAnswer);
  f.finish.reject(new Error('fixture preflight error'));
  await f.done.promise;
  const state = await f.readState(f.selected);
  assert.equal(state.messages.at(-1).entryId, f.priorAnswer);
  assert.equal(state.promptDeliveries.at(-1).status, 'failed');
  assert.equal(f.events.find(event => event.kind === 'error').message, 'fixture preflight error');
});

test('duplicates from another panel receive the pending receipt, and a failed HTTP acknowledgement does not release the task', async () => {
  const f = fixture();
  const body = {message:'Send once', requestId:'deduplication-fixture'};
  const failure = new Error('failed to acknowledge');
  await assert.rejects(f.send(body, () => { throw failure; }), error => error === failure);
  const {options} = await f.started.promise;
  assert.equal((await f.send(body, undefined, 'second-panel')).status, 'received');
  assert.equal(f.tasks.busy(f.selected), true);
  options.preflightResult('handled');
  f.finish.resolve();
  await f.done.promise;
  assert.equal((await f.send(body)).status, 'handled');
  assert.equal(f.events.some(event => event.kind === 'user'), false);
  assert.equal(f.tasks.busy(f.selected), false);
  assert.equal(f.runs(), 1);
});

test('a same-ID request arriving during archive preflight joins the reservation', async () => {
  const f = fixture();
  const entered = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  const prompt = createSessionRoutes({
    tasks:f.tasks, archived:async () => { entered.resolve(); return unblock.promise; },
    emit:() => {},
    host:{assertLive:() => {}, isSelected:() => true},
  });
  const ack = [];
  const input = async () => ({requestId:'preflight-joins-fixture', message:'Reserve once'});
  const first = prompt.send(f.selected, input, 'first-panel', data => ack.push(data));
  await entered.promise;
  const second = prompt.send(f.selected, input, 'second-panel', data => ack.push(data));
  unblock.resolve(false);
  await Promise.all([first, second]);
  assert.deepEqual(ack.map(data => data.status), ['received', 'received']);
  assert.equal(f.runs(), 1);
  f.finish.resolve();
  await f.done.promise;
});

test('an inherited prompt receipt cannot deduplicate a different conversation', async () => {
  const f = fixture();
  const body = {message:'Use the same opaque ID', requestId:'scoped-receipt-fixture'};
  await f.send(body);
  (await f.started.promise).options.preflightResult('handled');
  f.finish.resolve();
  await f.done.promise;
  const first = f.selected.session.sessionManager;
  const fork = SessionManager.inMemory(first.getCwd());
  for (const entry of first.getEntries()) if (entry.type === 'custom') fork.appendCustomEntry(entry.customType, entry.data);
  const tasks = createChatTasks();
  const record = tasks.attach({session:{sessionId:fork.getSessionId(), sessionManager:fork, model:{id:'fixture'}, async prompt() {}}});
  const routes = createSessionRoutes({tasks, archived, emit:() => {}, host:{assertLive:() => {}, isSelected:() => true}});
  assert.deepEqual(routes.snapshot(record).deliveries, []);
  await routes.send(record, async () => body, 'another-panel', ack => assert.equal(ack.status, 'received'));
});

for (const fromUser of [true, false]) {
  test('new conversation from ' + (fromUser ? 'a question restores the draft' : 'an answer includes that answer'), async () => {
    const {tasks, selected} = fixture({previous:false});
    const source = selected.session.sessionManager;
    const question = source.appendMessage(message('user', text('Question'), image));
    const answer = source.appendMessage(message('assistant', text('Answer')));
    const original = structuredClone(source.getBranch());
    let target, published;
    const {fork} = createSessionFork({
      tasks, archived,
      host:{
        assertLive:record => assert.equal(record, selected), isSelected:record => record === selected,
        reserve:id => { assert.equal(id, 'new-session'); return () => {}; },
        isPublished:() => !!published,
        async publishBranch(_manager, _cwd, _reservation, prepare) {
          const agent = {sessionId:'new-session', setSessionName(name) { assert.ok(name); }};
          prepare(agent);
          published = agent;
          return true;
        },
      },
      managers:{
        create:() => ({getSessionId:() => 'new-session', newSession:() => { target = null; }}),
        open:() => ({getSessionId:() => 'new-session', createBranchedSession:id => { target = id; }}),
      },
    });
    const result = await fork(selected, async () => ({
      sessionId:selected.session.sessionId, entryId:fromUser ? question : answer,
    }));
    assert.equal(target, fromUser ? null : answer);
    assert.equal(published.sessionId, 'new-session');
    assert.deepEqual(result, {ok:true, sessionId:published.sessionId,
      text:fromUser ? 'Question' : '', images:fromUser ? [{data:image.data, mimeType:image.mimeType}] : []});
    assert.deepEqual(source.getBranch(), original);
    assert.equal(tasks.busy(selected), false);
  });
}


for (const scenario of ['created', 'pre-existing', 'replaced']) {
  test(`failed fork removes only its own unpublished file (${scenario})`, async t => {
    const directory = mkdtempSync(path.join(tmpdir(), 'piweb-fork-cleanup-'));
    t.after(() => rmSync(directory, {recursive:true, force:true}));
    const sourcePath = path.join(directory, 'source.jsonl');
    const targetPath = path.join(directory, 'target.jsonl');
    writeFileSync(sourcePath, 'source');
    if (scenario === 'pre-existing') writeFileSync(targetPath, 'existing');
    const {tasks, selected} = fixture();
    const source = selected.session.sessionManager;
    source.getSessionFile = () => sourcePath;
    const entry = source.getBranch().at(-1);
    let reserved = false;
    const {fork} = createSessionFork({
      tasks, directory, archived,
      host:{
        assertLive:() => {}, isSelected:() => true, isPublished:() => false,
        reserve() {
          reserved = true;
          return () => { reserved = false; };
        },
        async publishBranch() {
          assert.equal(reserved, true);
          if (scenario === 'replaced') {
            const replacement = path.join(directory, 'replacement.jsonl');
            writeFileSync(replacement, 'replacement');
            rmSync(targetPath);
            renameSync(replacement, targetPath);
          }
          throw new Error('fixture create failed');
        },
      },
      managers:{open:() => ({
        getSessionId:() => 'temporary-fork',
        getSessionFile:() => targetPath,
        createBranchedSession() { if (scenario !== 'pre-existing') writeFileSync(targetPath, 'fork'); },
      })},
    });
    await assert.rejects(fork(selected, async () => ({sessionId:selected.session.sessionId, entryId:entry.id})), /fixture create failed/);
    assert.equal(reserved, false);
    assert.equal(tasks.busy(selected), false);
    assert.equal(readFileSync(sourcePath, 'utf8'), 'source');
    if (scenario === 'created') assert.equal(existsSync(targetPath), false);
    else assert.equal(readFileSync(targetPath, 'utf8'), scenario === 'pre-existing' ? 'existing' : 'replacement');
  });
}

test('removed Web commands and extension commands with images never become prompts', async () => {
  const f = fixture();
  f.selected.session.hasExtensionCommand = value => value.startsWith('/demo');
  for (const name of ['compact', 'tree', 'export']) {
    await assert.rejects(f.send({message:'/' + name}), {status:400});
  }
  for (const extension of [true, false]) {
    await assert.rejects(f.send({message:'/demo redraw', images:[image], extension}), {status:400});
  }
  assert.equal(f.runs(), 0);
  assert.equal(f.tasks.busy(f.selected), false);
});
