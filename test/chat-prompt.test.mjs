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

const text = text => ({type:'text', text});
const image = {type:'image', data:'fixture-image', mimeType:'image/png'};
const message = (role, ...content) => ({role, content, timestamp:Date.now()});
const archived = async () => false;

function fixture({previous = true} = {}) {
  const manager = SessionManager.inMemory();
  const tasks = createChatTasks();
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const done = Promise.withResolvers();
  const events = [];
  let runs = 0;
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
    tasks, archived, emit,
    host:{
      assertLive:record => assert.equal(record, selected),
      isSelected:record => record === selected,
    },
  });
  const readState = createStateQuery({archived, sessionEntryToContextMessages, promptSnapshot:routes.snapshot});
  return {tasks, events, started, finish, done, priorAnswer, selected, routes, readState, runs:() => runs,
    async send(input, acknowledge = () => {}, panel = 'test-panel') {
      const sessionId = selected.session.sessionId;
      let ack;
      await routes.send(selected, async () => ({sessionId, ...input}), panel, result => { acknowledge(result); ack = result; });
      assert.equal(ack.ok, true);
      return ack;
    },
  };
}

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
  const done = Promise.withResolvers();
  const prompt = createSessionRoutes({
    tasks:f.tasks, archived:async () => { entered.resolve(); return unblock.promise; },
    emit:(_record, event) => { if (event.kind === 'done') done.resolve(); },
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
  await done.promise;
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
      host:{assertLive:record => assert.equal(record, selected), isSelected:record => record === selected,
        publish:agent => { published = agent; }},
      managers:{
        create:() => ({newSession:() => { target = null; }}),
        open:() => ({createBranchedSession:id => { target = id; }}),
      },
      create:async () => ({sessionId:'new-session', setSessionName(name) { assert.ok(name); }}),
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
      host:{assertLive:() => {}, isSelected:() => true, isPublished:() => false, reserve() {
        reserved = true;
        return () => { reserved = false; };
      }},
      managers:{open:() => ({
        getSessionId:() => 'temporary-fork',
        getSessionFile:() => targetPath,
        createBranchedSession() { if (scenario !== 'pre-existing') writeFileSync(targetPath, 'fork'); },
      })},
      async create() {
        assert.equal(reserved, true);
        if (scenario === 'replaced') {
          const replacement = path.join(directory, 'replacement.jsonl');
          writeFileSync(replacement, 'replacement');
          rmSync(targetPath);
          renameSync(replacement, targetPath);
        }
        throw new Error('fixture create failed');
      },
    });
    await assert.rejects(fork(selected, async () => ({sessionId:selected.session.sessionId, entryId:entry.id})), /fixture create failed/);
    assert.equal(reserved, false);
    assert.equal(tasks.busy(selected), false);
    assert.equal(readFileSync(sourcePath, 'utf8'), 'source');
    if (scenario === 'created') assert.equal(existsSync(targetPath), false);
    else assert.equal(readFileSync(targetPath, 'utf8'), scenario === 'pre-existing' ? 'existing' : 'replacement');
  });
}
