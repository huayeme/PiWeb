import { createChatEvents } from '../public/chat/chat-events.js';
import { PiChatHistorySync } from '../public/core/chat-history-sync.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionManager, sessionEntryToContextMessages} from '@earendil-works/pi-coding-agent';
import {createSessionRegistry} from '../features/chat/session-registry.mjs';

const archived = async () => false;
const text = text => ({type:'text', text});
const message = (role, ...content) => ({role, content, timestamp:Date.now()});

function fixture() {
  const manager = SessionManager.inMemory();
  const sessionId = manager.getSessionId();
  const managers = new Map([[sessionId, manager]]);
  const agents = new Map();
  const registry = createSessionRegistry({
    getCurrentCwd:() => manager.getCwd(),
    files:{
      find:id => managers.has(id) ? {id, cwd:manager.getCwd()} : null,
      open:({id}) => managers.get(id),
    },
    managers:{create:() => SessionManager.inMemory()},
    archived, commandModels:{match:() => null},
    stateQuery:{archived, sessionEntryToContextMessages},
    async buildSession(sessionManager) {
      let listener;
      const agent = {
        sessionManager, sessionId:sessionManager.getSessionId(), model:{id:'fixture'}, dispose(){},
        setSessionName(name) { sessionManager.appendSessionInfo(name); },
        subscribe(fn) { listener = fn; return () => { listener = null; }; },
        emit(event) { listener(event); },
        async prompt(input, options) {
          options.preflightResult('started');
          const user = message('user', text(input));
          const entryId = sessionManager.appendMessage(user);
          listener({type:'web_user_persisted', entry:sessionManager.getEntry(entryId)});
          const reply = message('assistant', text('New answer'));
          listener({type:'message_end', message:reply});
          sessionManager.appendMessage(reply);
        },
      };
      agents.set(agent.sessionId, agent);
      return agent;
    },
  });
  const sessions = registry.application;
  async function inPanel(panel, requested, handler, method = 'GET') {
    const handled = await sessions.runRequest({method, panel, requested}, async () => {
      sessions.bindRequestPanel();
      await handler();
    });
    assert.equal(handled, true);
  }
  async function connect(panel, id = sessionId) {
    const events = [];
    const done = Promise.withResolvers();
    let initial;
    await inPanel(panel, id, async () => {
      sessions.subscribe({write(frame) {
        const event = JSON.parse(frame.slice('data: '.length));
        events.push(event);
        if (event.kind === 'done') done.resolve();
      }}, panel);
      initial = await sessions.readState({});
    });
    return {events, done:done.promise, initial};
  }
  function createUnrelated() {
    const manager = SessionManager.inMemory();
    const id = manager.getSessionId();
    managers.set(id, manager);
    return id;
  }
  return {manager, sessionId, sessions, agents, createUnrelated, inPanel, connect};
}

test('panels sharing a conversation receive the new turn and switch independently', async () => {
  const {manager, sessionId, sessions, createUnrelated, inPanel, connect} = fixture();
  manager.appendMessage(message('user', text('Question')));
  const oldAnswer = manager.appendMessage(message('assistant', text('Old answer')));
  const first = await connect('A');
  const second = await connect('B');
  const unrelated = createUnrelated();
  const third = await connect('C', unrelated);
  assert.equal(second.initial.messages.at(-1).entryId, oldAnswer);

  await inPanel('A', sessionId, () => sessions.promptRequest(async () => ({sessionId, message:'Follow-up'}), ack => {
    assert.equal(ack.status, 'received');
    assert.equal(ack.ok, true);
  }), 'POST');
  await second.done;
  for (const {events} of [first, second]) {
    assert.deepEqual(events.map(e => e.kind), ['streaming','user','event','streaming','done']);
  }
  assert.ok(!third.events.some(e => e.kind === 'reset' || e.kind === 'user'));
  await inPanel('B', sessionId, async () => {
    const {messages} = await sessions.readState({});
    assert.deepEqual(messages.map(m => m.content[0].text), ['Question','Old answer','Follow-up','New answer']);
  });

  for (const {events} of [first, second, third]) events.length = 0;
  await inPanel('A', sessionId, async () => assert.equal(await sessions.selectSession(unrelated, manager.getCwd()), true), 'POST');
  assert.equal(first.events[0].reason, 'panel-switch');
  assert.deepEqual(second.events, []);
  assert.deepEqual(third.events, []);
});

test('a reconnect snapshot includes completed tools even before their batch is saved', async () => {
  const {manager, sessionId, sessions, agents, inPanel, connect} = fixture();
  manager.appendMessage(message('user', text('Run two tools')));
  manager.appendMessage(message('assistant', ...['fast', 'slow'].map(id => ({type:'toolCall', id, name:'fixture', arguments:{}}))));
  const {events} = await connect('A');
  const agent = agents.get(sessionId);
  const content = [text('fast output'), {type:'image', data:'test', mimeType:'image/png'}];
  agent.emit({type:'agent_start'});
  agent.emit({type:'tool_execution_end', toolCallId:'fast', result:{content}, isError:true});
  const completion = events.at(-1);
  const sync = PiChatHistorySync.create();
  const version = sync.begin();
  assert.equal(sync.event(completion, {loading:true,currentSessionId:sessionId}), 'queued');
  await inPanel('A', sessionId, async () => {
    const snapshot = await sessions.readState({rounds:10});
    assert.deepEqual(snapshot.toolResults, [{toolCallId:'fast', content, isError:true}]);
    sync.snapshot(version, snapshot, {});
    assert.equal(sync.event(sync.drain(version)[0], {loading:false,currentSessionId:sessionId}), 'duplicate');
  });

  const saved = manager.appendMessage({...message('toolResult', ...content), toolCallId:'fast', isError:true});
  const slow = manager.appendMessage({...message('toolResult', text('slow output')), toolCallId:'slow', isError:false});
  await inPanel('A', sessionId, async () => {
    const {toolResults} = await sessions.readState({rounds:10});
    assert.deepEqual(toolResults.map(r => [r.toolCallId, r.entryId]), [['fast',saved], ['slow',slow]]);
  });
  agent.emit({type:'tool_execution_end', toolCallId:'unfinished', result:{content}});
  agent.emit({type:'turn_end'});
  await inPanel('A', sessionId, async () => {
    const {toolResults} = await sessions.readState({});
    assert.deepEqual(toolResults.map(result => result.toolCallId), ['fast', 'slow']);
  });
});

test('reading the panel selection waits for its pending change and leaves other panels alone', async () => {
  const {manager, sessionId, sessions, createUnrelated, inPanel} = fixture();
  const nextId = createUnrelated();
  await inPanel('A', sessionId, () => {});
  await inPanel('B', sessionId, () => {});
  const reached = Promise.withResolvers();
  const release = Promise.withResolvers();
  const change = sessions.runRequest({method:'POST', panel:'A', requested:sessionId, switchView:true}, async () => {
    reached.resolve();
    await release.promise;
    assert.equal(await sessions.selectSession(nextId, manager.getCwd()), true);
  });
  await reached.promise;
  const read = sessions.readPanelSelection('A');
  assert.equal((await sessions.readPanelSelection('B')).sessionId, sessionId);
  release.resolve();
  assert.equal((await read).sessionId, nextId);
  assert.equal(await change, true);
  assert.equal((await sessions.readPanelSelection('unused')).sessionId, null);
});

test('the current panel binding restores only its committed fork operation', async () => {
  const {manager, sessionId, sessions, inPanel} = fixture();
  const image = {type:'image', data:'fixture', mimeType:'image/png'};
  const entryId = manager.appendMessage(message('user', text('Edit this'), image));
  const operationId = 'fixture-operation-id';
  const reached = Promise.withResolvers(), release = Promise.withResolvers();
  let fork;
  await inPanel('A', sessionId, () => {});
  const change = sessions.runRequest({method:'POST', panel:'A', requested:sessionId, switchView:true}, async () => {
    fork = await sessions.forkRequest(async () => {
      reached.resolve();
      await release.promise;
      return {sessionId, entryId};
    }, operationId);
  });
  await reached.promise;
  const recovery = sessions.readPanelSelection('A', operationId);
  release.resolve();
  await change;
  assert.equal((await recovery).sessionId, fork.sessionId);
  assert.deepEqual((await recovery).forkDraft, {
    operationId, sourceSessionId:sessionId, text:'Edit this', images:[{data:image.data, mimeType:image.mimeType}],
  });
  assert.equal((await sessions.readPanelSelection('A', 'different-operation')).forkDraft, undefined);
  await inPanel('B', fork.sessionId, () => {});
  assert.equal((await sessions.readPanelSelection('B', operationId)).sessionId, fork.sessionId);
  assert.equal((await sessions.readPanelSelection('B', operationId)).forkDraft, undefined);
  await inPanel('A', fork.sessionId, () => sessions.selectSession(fork.sessionId, manager.getCwd()), 'POST');
  assert.equal((await sessions.readPanelSelection('A', operationId)).forkDraft, undefined);
});


test('reconnect reconciles changed metadata at the same sequence and fences off the previous server', () => {
  const sync = PiChatHistorySync.create();
  const first = {serverEpoch:'first', sessionId:'fixture', sequence:12, streaming:false};
  assert.equal(sync.snapshot(sync.begin(), first, {fingerprint:'active'}).unchanged, false);
  assert.equal(sync.snapshot(sync.begin(), {...first, archived:true}, {
    reason:'sse-reconnect', currentSessionId:'fixture', streaming:false, fingerprint:'archived',
  }).unchanged, false);
  assert.equal(sync.snapshot(sync.begin(), {...first, archived:true}, {
    reason:'sse-reconnect', currentSessionId:'fixture', streaming:false, fingerprint:'archived',
  }).unchanged, true);
  assert.equal(sync.snapshot(sync.begin(), {...first, sequence:11}, {}).stale, true);
  assert.equal(sync.connection('second'), true);
  const version = sync.begin();
  assert.equal(sync.event({...first, kind:'streaming', sequence:13}, {loading:true}), 'foreign');
  assert.equal(sync.snapshot(version, first, {}).retry, true);
  const second = {...first, serverEpoch:'second', sequence:1};
  assert.equal(sync.snapshot(version, second, {}).unchanged, false);
  assert.equal(sync.event({...second, sequence:2}, {currentSessionId:'fixture'}), 'accepted');
});


test('an unchanged reconnect still invalidates and refreshes recent and archived lists', async () => {
  const source = {};
  const work = [];
  const events = createChatEvents({
    transport:{events:() => source}, appData:{invalidate:names => work.push(names)},
    historyView:{load:async () => ({unchanged:true}), failed:assert.fail},
    refreshSessions:() => work.push('recent'), refreshHistory:() => work.push('archive'),
  }).connect();
  source.onopen();
  await events.ready;
  assert.deepEqual(work, []);
  events.startSnapshot();
  source.onopen();
  await new Promise(setImmediate);
  assert.deepEqual(work, [['state', 'dirs'], 'recent', 'archive']);
  events.dispose();
});

test('only explicitly public extension content appears in live and restored transcripts', async () => {
  const {manager, sessions, agents, connect, sessionId, inPanel} = fixture();
  manager.appendMessage(message('user', text('Question')));
  const {events} = await connect('A');
  const emit = agents.get(sessionId).emit;
  for (const display of [false, true]) {
    const content = [text(display ? 'public result' : 'private result')];
    manager.appendCustomMessageEntry('demo', content, display, {private:'details'});
    emit({type:'message_end', message:{role:'custom', content, display, details:{private:'details'}}});
  }
  const visible = events.filter(e => e.event?.message?.role === 'custom');
  assert.equal(visible.length, 1);
  assert.deepEqual(visible[0].event.message.content, [text('public result')]);
  assert.equal(visible[0].event.message.details, undefined);
  await inPanel('A', sessionId, async () => {
    const {messages} = await sessions.readState({rounds:1});
    assert.deepEqual(messages.map(m => m.role), ['user', 'custom']);
    assert.deepEqual(messages[1].content, visible[0].event.message.content);
    assert.equal(messages[1].details, undefined);
  });
});
