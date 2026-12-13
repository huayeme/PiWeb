import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionManager, sessionEntryToContextMessages} from '@earendil-works/pi-coding-agent';
import {createChatTasks} from '../features/chat/chat-tasks.mjs';
import {createSessionRoutes} from '../features/chat/session-routes.mjs';
import {createStateQuery} from '../features/chat/state-query.mjs';

const text = text => ({type:'text', text});
const image = {type:'image', data:'fixture-image', mimeType:'image/png'};
const message = (role, ...content) => ({role, content, timestamp:Date.now()});
const archived = async () => false;
const readState = createStateQuery({archived, sessionEntryToContextMessages});

function fixture({previous = true} = {}) {
  const manager = SessionManager.inMemory();
  const tasks = createChatTasks();
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const done = Promise.withResolvers();
  const events = [];
  const rebuilds = [];
  let priorAnswer;
  if (previous) {
    manager.appendMessage(message('user', text('Earlier question')));
    priorAnswer = manager.appendMessage(message('assistant', text('Earlier answer')));
  }
  const original = manager.appendMessage(message('user', text('Question to retry'), image));
  const answer = manager.appendMessage(message('assistant', text('Answer to replace')));
  const agent = sessionManager => ({
    sessionManager, sessionId:sessionManager.getSessionId(), model:{id:'fixture'},
    getActiveToolNames:() => [],
    async prompt(input, options) {
      started.resolve({input, options});
      await finish.promise;
    },
  });
  let selected = tasks.attach({session:agent(manager), sequence:0});
  function emit(record, payload) {
    events.push({...payload, sequence:++record.sequence});
    if (payload.kind === 'done') done.resolve();
  }
  const routes = createSessionRoutes({
    tasks, archived, emit,
    create(manager, cwd, previousSession, options) {
      rebuilds.push({cwd, previousSession, options});
      return agent(manager);
    },
    managers:{open:() => SessionManager.inMemory(manager.getCwd(), undefined, [manager.getHeader(), ...manager.getEntries()])},
    host:{
      assertLive:record => assert.equal(record, selected),
      isSelected:record => record === selected,
      selected:() => selected,
      publish(session) {
        selected = tasks.attach({session, sequence:selected.sequence});
        emit(selected, {kind:'reset'});
      },
    },
  });
  return {tasks, events, rebuilds, started, finish, done, original, answer, priorAnswer, selected:() => selected,
    async send(input, acknowledge = () => {}) {
      const sessionId = selected.session.sessionId;
      let ack;
      await routes.send(selected, async () => ({sessionId, ...input}), 'test-panel', result => { acknowledge(result); ack = result; });
      assert.deepEqual(ack, {ok:true});
      return selected;
    },
  };
}

for (const previous of [true, false]) {
  test(`retry includes the user in a live snapshot ${previous ? 'after an earlier turn' : 'on an empty branch'}`, async () => {
    const f = fixture({previous});
    const session = f.selected().session;
    const selected = await f.send({retryEntryId:f.answer});
    assert.deepEqual(f.rebuilds, [{cwd:session.sessionManager.getCwd(), previousSession:session, options:{retry:true}}]);
    assert.deepEqual(await f.started.promise, {input:'Question to retry', options:{images:[image]}});
    const pending = await readState(selected, {rounds:10});
    const userEvent = f.events.find(event => event.kind === 'user');
    assert.ok(userEvent.sequence <= pending.sequence, 'the client will discard the already covered user event');
    assert.equal(pending.streaming, true);
    assert.deepEqual(pending.messages.map(m => m.role), previous ? ['user', 'assistant', 'user'] : ['user']);
    if (previous) assert.equal(pending.messages.at(-2).entryId, f.priorAnswer);
    assert.deepEqual(pending.messages.at(-1).content, [text('Question to retry'), image]);
    assert.equal(pending.messages.at(-1).timestamp, userEvent.message.timestamp);
    assert.equal(pending.messages.at(-1).entryId, undefined);

    const preview = await readState(selected, {entryId:f.answer, sessionId:selected.session.sessionId});
    assert.equal(preview.messages.at(-2).entryId, f.original);
    assert.equal(preview.messages.at(-1).entryId, f.answer);

    const manager = selected.session.sessionManager;
    manager.appendModelChange('fixture', 'fixture');
    // The kernel can rewrite the text, so replacement cannot rely on text equality.
    const savedId = manager.appendMessage(message('user', text('Normalized question'), image));
    f.tasks.live(selected, message('assistant', text('New reply')));
    const live = await readState(selected);
    assert.equal(live.messages.length, pending.messages.length + 1);
    assert.equal(live.messages.at(-2).entryId, savedId);
    assert.deepEqual(live.messages.at(-2).content, [text('Normalized question'), image]);
    assert.deepEqual(live.messages.at(-1).content, [text('New reply')]);

    manager.appendMessage(message('assistant', text('New reply')));
    f.tasks.live(selected, null);
    f.finish.resolve();
    await f.done.promise;
    const settled = await readState(selected);
    assert.equal(settled.streaming, false);
    assert.equal(settled.messages.length, live.messages.length);
    assert.equal(settled.messages.at(-2).entryId, savedId);
  });
}

test('sending from a different leaf includes the new user in the replacement snapshot', async () => {
  const f = fixture();
  const manager = f.selected().session.sessionManager;
  manager.branch(f.priorAnswer);
  manager.appendMessage(message('user', text('Other branch')));
  const branchLeafId = manager.appendMessage(message('assistant', text('Other answer')));
  manager.branch(f.answer);

  const selected = await f.send({branchLeafId, message:'Continue this branch'});
  await f.started.promise;
  const snapshot = await readState(selected, {rounds:10});
  assert.equal(snapshot.messages.at(-2).entryId, branchLeafId);
  assert.deepEqual(snapshot.messages.at(-1).content, [text('Continue this branch')]);
  assert.ok(!snapshot.messages.some(m => m.entryId === f.answer));
  f.finish.resolve();
  await f.done.promise;
});

test('an unsaved prompt is no longer projected after a preflight failure', async () => {
  const f = fixture();
  const selected = await f.send({message:'Fails before saving'});
  await f.started.promise;
  assert.equal((await readState(selected)).messages.at(-1).role, 'user');
  f.finish.reject(new Error('fixture preflight error'));
  await f.done.promise;
  assert.equal((await readState(selected)).messages.at(-1).entryId, f.answer);
  assert.equal(f.events.find(event => event.kind === 'error').message, 'fixture preflight error');
});


test('a duplicate request is acknowledged while the original prompt owns the session', async () => {
  const f = fixture();
  const body = {message:'Send once', requestId:'deduplication-fixture'};
  const selected = await f.send(body);
  await f.started.promise;
  await f.send(body);
  assert.equal(f.events.filter(event => event.kind === 'user').length, 1);
  assert.equal(f.tasks.busy(selected), true);
  f.finish.resolve();
  await f.done.promise;
  assert.equal(f.tasks.busy(selected), false);
});

test('a failed acknowledgement releases the prompt and permits resending its request ID', async () => {
  const f = fixture();
  const body = {message:'Resend after failed acknowledgement', requestId:'failed-acknowledgement'};
  const failure = new Error('failed to acknowledge');
  await assert.rejects(f.send(body, () => { throw failure; }), error => error === failure);
  assert.equal(f.tasks.busy(f.selected()), false);
  const selected = await f.send(body);
  assert.equal((await f.started.promise).input, body.message);
  assert.equal(f.tasks.busy(selected), true);
  f.finish.resolve();
  await f.done.promise;
  assert.equal(f.tasks.busy(selected), false);
});
