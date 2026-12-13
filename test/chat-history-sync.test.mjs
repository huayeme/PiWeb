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
  const registry = createSessionRegistry({
    getCurrentCwd:() => manager.getCwd(), recentUnarchived:async() => manager,
    archived, archivedSessions:archived, commandModels:{match:() => null},
    stateQuery:{archived, sessionEntryToContextMessages},
    async buildSession(sessionManager) {
      let listener;
      return {
        sessionManager, sessionId:sessionManager.getSessionId(), model:{id:'fixture'}, dispose(){},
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
    },
  });
  async function inPanel(panel, requested, handler, method = 'GET') {
    const handled = await registry.runRequest({method, panel, requested}, async () => {
      registry.bindRequestPanel();
      await handler();
    });
    assert.equal(handled, true);
  }
  async function connect(panel, id = sessionId) {
    await registry.ensureDefaultSession();
    const events = [];
    const done = Promise.withResolvers();
    let initial;
    await inPanel(panel, id, async () => {
      registry.subscribe({write(frame) {
        const event = JSON.parse(frame.slice('data: '.length));
        events.push(event);
        if (event.kind === 'done') done.resolve();
      }}, panel);
      initial = await registry.readState({});
    });
    return {events, done:done.promise, initial};
  }
  return {manager, sessionId, registry, inPanel, connect};
}

test('panels sharing a conversation receive the new turn and switch independently', async () => {
  const {manager, sessionId, registry, inPanel, connect} = fixture();
  manager.appendMessage(message('user', text('Question')));
  const oldAnswer = manager.appendMessage(message('assistant', text('Old answer')));
  const first = await connect('A');
  const second = await connect('B');
  const unrelated = await registry.openLiveSession(SessionManager.inMemory(), manager.getCwd());
  const third = await connect('C', unrelated.sessionId);
  assert.equal(second.initial.messages.at(-1).entryId, oldAnswer);

  await inPanel('A', sessionId, () => registry.promptRequest(async () => ({sessionId, message:'Follow-up'}), ack => {
    assert.equal(ack.status, 'received');
    assert.equal(ack.ok, true);
  }), 'POST');
  await second.done;
  for (const {events} of [first, second]) {
    assert.deepEqual(events.map(e => e.kind), ['streaming','user','event','streaming','done']);
  }
  assert.ok(!third.events.some(e => e.kind === 'reset' || e.kind === 'user'));
  await inPanel('B', sessionId, async () => {
    const {messages} = await registry.readState({});
    assert.deepEqual(messages.map(m => m.content[0].text), ['Question','Old answer','Follow-up','New answer']);
  });

  for (const {events} of [first, second, third]) events.length = 0;
  await inPanel('A', sessionId, () => registry.switchSession(unrelated), 'POST');
  assert.equal(first.events[0].reason, 'panel-switch');
  assert.deepEqual(second.events, []);
  assert.deepEqual(third.events, []);
});

test('a reconnect snapshot includes completed tools even before their batch is saved', async () => {
  const {manager, sessionId, registry, inPanel, connect} = fixture();
  manager.appendMessage(message('user', text('Run two tools')));
  manager.appendMessage(message('assistant', ...['fast', 'slow'].map(id => ({type:'toolCall', id, name:'fixture', arguments:{}}))));
  const {events} = await connect('A');
  const agent = registry.selected.session;
  const content = [text('fast output'), {type:'image', data:'test', mimeType:'image/png'}];
  agent.emit({type:'agent_start'});
  agent.emit({type:'tool_execution_end', toolCallId:'fast', result:{content}, isError:true});
  const completion = events.at(-1);
  const sync = PiChatHistorySync.create();
  const version = sync.begin();
  assert.equal(sync.event(completion, {loading:true,currentSessionId:sessionId}), 'queued');
  await inPanel('A', sessionId, async () => {
    const snapshot = await registry.readState({rounds:10});
    assert.deepEqual(snapshot.toolResults, [{toolCallId:'fast', content, isError:true}]);
    sync.snapshot(version, snapshot, {});
    assert.equal(sync.event(sync.drain(version)[0], {loading:false,currentSessionId:sessionId}), 'duplicate');
  });

  const saved = manager.appendMessage({...message('toolResult', ...content), toolCallId:'fast', isError:true});
  const slow = manager.appendMessage({...message('toolResult', text('slow output')), toolCallId:'slow', isError:false});
  await inPanel('A', sessionId, async () => {
    const {toolResults} = await registry.readState({rounds:10});
    assert.deepEqual(toolResults.map(r => [r.toolCallId, r.entryId]), [['fast',saved], ['slow',slow]]);
  });
  agent.emit({type:'turn_end'});
  assert.equal(registry.selected.liveToolResults.size, 0);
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
