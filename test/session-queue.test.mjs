import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {createChatTasks} from '../features/chat/chat-tasks.mjs';
import {createSessionQueue} from '../features/chat/session-queue.mjs';
import {createSessionRoutes} from '../features/chat/session-routes.mjs';
import {createSessionTree} from '../features/chat/session-tree.mjs';
import {PiChatOutbox} from '../public/core/chat-outbox.js';

function fixture() {
  const sessionId = randomUUID(), saved = [], submitted = [], errors = [], queueEvents = [];
  let routes, rejectPrompt = false, loseReceipt = false, openError = null, leafId = 'current-leaf';
  const queue = createSessionQueue({
    runInSession(_id, _cwd, use) {
      if (openError) throw openError;
      return use(record);
    },
    start:(...args) => routes.startQueued(...args),
    emit:(id, cwd, event) => queueEvents.push({id, cwd, event}), onError:error => errors.push(error),
  });
  const tasks = createChatTasks({onIdle:record => queue.idle(record)});
  const entries = [{id:'old-leaf', parentId:null}, {id:'current-leaf', parentId:'old-leaf'},
    {id:'preview-leaf', parentId:'old-leaf'}, {id:'other-leaf', parentId:'old-leaf'}];
  const getEntry = id => entries.find(entry => entry.id === id);
  function append(entry) {
    const next = {id:randomUUID(), parentId:leafId, ...entry};
    entries.push(next);
    leafId = next.id;
    return next;
  }
  const record = tasks.attach({session:{
    sessionId, model:{id:'fixture'}, sessionManager:{
      getSessionId:() => sessionId, getCwd:() => '/fixture',
      getEntries:() => entries, getEntry, getLeafId:() => leafId,
      getBranch(id) {
        const branch = [];
        for (let entry = getEntry(id); entry; entry = getEntry(entry.parentId)) branch.unshift(entry);
        return branch;
      },
      appendCustomEntry(customType, data) { append({type:'custom', customType, data}); },
    },
    selectPromptBranch(id) {
      leafId = id;
      append({type:'custom'});
    },
    async prompt(text, options) {
      if (rejectPrompt) throw Error('Input rejected before sending');
      submitted.push({text, images:options.images});
      options.preflightResult('started');
      if (loseReceipt) throw Error('Connection ended after starting');
      routes.userPersisted(record, append({type:'message', message:{role:'user', content:text}}));
      append({type:'message', message:{role:'assistant', content:'answer'}});
    },
  }});
  routes = createSessionRoutes({
    tasks, queue, tree:createSessionTree({emit() {}}), archived:() => false,
    host:{assertLive() {}, isSelected:() => true}, emit:(_record, event) => saved.push(event),
  });
  async function send(options) {
    let receipt;
    await routes.send(record, () => ({sessionId, queue:true, requestId:randomUUID(), ...options}), null, value => { receipt = value; });
    return receipt;
  }
  async function waitFor(predicate) {
    for (let i = 0; i < 30; i++) {
      if (predicate(queue.view(record))) return;
      await setImmediate();
    }
    assert.fail('Queue did not reach the expected state');
  }
  return {sessionId, queue, routes, record, tasks, saved, submitted, errors, queueEvents, send, waitFor,
    failOpen:error => { openError = error; },
    reject:value => { rejectPrompt = value; }, loseReceipt:value => { loseReceipt = value; }};
}

test('queued sends continue their own preview branch in order, including after manual retry', async t => {
  const f = fixture();
  t.after(() => f.queue.close());
  const from = {branchLeafId:'preview-leaf', serverEpoch:'current'};
  f.reject(true);
  const first = await f.send({...from, message:'first'});
  await f.send({branchLeafId:'other-leaf', serverEpoch:'current', message:'other branch'});
  await f.send({...from, message:'second'});
  await f.waitFor(state => state.blockedId === first.requestId);
  f.reject(false);
  f.queue.resume(f.sessionId);
  await f.waitFor(state => !state.count && !f.tasks.busy(f.record));
  assert.deepEqual(f.submitted.map(item => item.text), ['first', 'other branch', 'second']);
  const manager = f.record.session.sessionManager;
  const messages = branch => branch.filter(entry => entry.message?.role === 'user').map(entry => entry.message.content);
  assert.deepEqual(messages(manager.getBranch(manager.getLeafId())), ['first', 'second']);
  const other = manager.getEntries().find(entry => entry.message?.content === 'other branch');
  const branch = manager.getBranch(other.id);
  assert.equal(branch[1].id, 'other-leaf');
  assert.deepEqual(messages(branch), ['other branch']);
  assert.deepEqual(f.errors, []);
});

test('a failed session load publishes a blocked queue without replaying or losing the head', async t => {
  const f = fixture();
  t.after(() => f.queue.close());
  const openError = new Error('Unable to load session fixture');
  f.failOpen(openError);
  const first = await f.send({message:'first'});
  const second = await f.send({message:'second'});
  await f.waitFor(state => state.blockedId === first.requestId);
  const paused = f.queue.view(f.record);
  assert.equal(paused.count, 2);
  assert.equal(paused.paused, true);
  assert.ok(paused.error);
  assert.deepEqual(f.errors, [openError]);
  assert.deepEqual(f.queueEvents.at(-1), {
    id:f.sessionId, cwd:'/fixture', event:{kind:'queue', queue:paused},
  });
  assert.deepEqual(f.submitted, []);
  assert.deepEqual(f.routes.snapshot(f.record).deliveries, [first, second].map(({requestId}) => ({requestId, status:'queued'})));

  assert.deepEqual(f.routes.discardQueued(f.sessionId, first.requestId), {count:1, paused:true, error:null});
  assert.equal(f.queueEvents.at(-1).event.delivery.status, 'handled');
  f.queue.resume(f.sessionId);
  await f.waitFor(state => state.blockedId === second.requestId);
  f.failOpen(null);
  f.queue.resume(f.sessionId);
  await f.waitFor(state => !state.count && !f.tasks.busy(f.record));
  assert.deepEqual(f.submitted.map(item => item.text), ['second']);
});

test('a file-only Unix message stays in the queue on a definite failure and can be retried', async t => {
  const f = fixture();
  t.after(() => f.queue.close());
  const requestId = randomUUID(), file = '/srv/piweb/uploads/1760000000000-abcdef-report.pdf';
  await assert.rejects(f.send({message:'/tree'}), {status:400});
  f.reject(true);
  assert.equal((await f.send({requestId, message:file, files:[file]})).status, 'queued');
  await f.waitFor(state => state.paused);
  assert.equal(f.queue.view(f.record).blockedId, requestId);
  assert.equal(f.queue.protects(file), true);
  assert.deepEqual(f.routes.snapshot(f.record).deliveries, [{requestId, status:'queued'}]);
  assert.deepEqual(f.submitted, []);
  f.reject(false);
  f.queue.resume(f.sessionId);
  await f.waitFor(state => !state.count && f.saved.some(event => event.delivery?.status === 'accepted'));
  assert.deepEqual(f.submitted, [{text:file, images:undefined}]);
  assert.deepEqual(f.errors, []);
});

test('discarding the matching blocked head leaves the next message paused and preserves order', async t => {
  const f = fixture();
  t.after(() => f.queue.close());
  const blocked = await f.send({message:'stale target', branchLeafId:'old-leaf', serverEpoch:'current'});
  await f.waitFor(state => state.paused);
  await f.send({message:'next item', branchLeafId:'current-leaf', serverEpoch:'current'});
  assert.throws(() => f.routes.discardQueued(f.sessionId, randomUUID()), {status:409});
  assert.deepEqual(f.routes.discardQueued(f.sessionId, blocked.requestId), {count:1, paused:true, error:null});
  assert.deepEqual(f.submitted, []);
  assert.equal(f.routes.snapshot(f.record).deliveries.find(receipt => receipt.requestId === blocked.requestId).status, 'handled');
  f.queue.resume(f.sessionId);
  await f.waitFor(() => f.submitted.length === 1);
  assert.equal(f.submitted[0].text, 'next item');
  assert.deepEqual(f.errors, []);
});

test('the outbox can retain a queued send across a reload and mark a missing receipt uncertain', () => {
  const values = new Map();
  const storage = {setItem:(key, value) => values.set(key, value), getItem:key => values.get(key), removeItem:key => values.delete(key)};
  const options = {storage, storageKey:'test', request:() => assert.fail('unexpected resend')};
  const scope = {sessionId:randomUUID(), workspaceId:randomUUID()}, id = randomUUID();
  const before = PiChatOutbox.create(options);
  before.track({id, ...scope, images:[], text:'queued text', state:'sending'});
  before.receive({requestId:id, status:'queued'}, scope.sessionId, scope.workspaceId);
  const after = PiChatOutbox.create(options);
  const item = after.get(id, scope.sessionId, scope.workspaceId);
  assert.equal(item.state, 'queued');
  after.unknown(item);
  assert.equal(after.recoverable(scope)[0].text, 'queued text');
  assert.equal(item.state, 'unknown');
});

test('a queued send that started without a final receipt stays uncertain and is never replayed', async t => {
  const f = fixture();
  t.after(() => f.queue.close());
  f.loseReceipt(true);
  const sending = await f.send({message:'possibly sent'});
  await f.waitFor(state => !f.tasks.busy(f.record) &&
    f.routes.snapshot(f.record).deliveries.some(receipt => receipt.requestId === sending.requestId && receipt.status === 'unknown') &&
    state.count === 0);
  f.loseReceipt(false);
  assert.equal((await f.send({requestId:sending.requestId, message:'possibly sent'})).status, 'unknown');
  await f.send({message:'a separate request'});
  await f.waitFor(() => f.submitted.length === 2);
  assert.deepEqual(f.submitted.map(item => item.text), ['possibly sent', 'a separate request']);
  assert.equal(f.queue.view(f.record).paused, false);
});

test('a late enqueue acknowledgement does not hide a newer uncertain delivery', async () => {
  const reply = Promise.withResolvers();
  const outbox = PiChatOutbox.create({request:() => reply.promise});
  const scope = {sessionId:randomUUID(), workspaceId:randomUUID()}, id = randomUUID();
  const item = {id, ...scope, images:[], text:'queued text', state:'sending', queue:true};
  outbox.track(item);
  const sending = outbox.deliver(item);
  outbox.receive({requestId:id, status:'unknown'}, scope.sessionId, scope.workspaceId);
  reply.resolve(Response.json({ok:true, requestId:id, status:'queued'}));
  await sending;
  assert.equal(item.state, 'unknown');
  assert.equal(outbox.recoverable(scope)[0].text, 'queued text');
});
