import { apiAcknowledged, expectApiJson } from '../public/core/api-json.js';
import { PiChatHistorySync } from '../public/core/chat-history-sync.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {SessionManager, sessionEntryToContextMessages} from '@earendil-works/pi-coding-agent';
import {createSessionRegistry} from '../features/chat/session-registry.mjs';

const archived = async () => false;
const text = text => ({type:'text', text});
const message = (role, ...content) => ({role, content, timestamp:Date.now()});
const readSource = path => readFileSync(new URL(path, import.meta.url), 'utf8');

function fixture() {
  const manager = SessionManager.inMemory();
  const sessionId = manager.getSessionId();
  const registry = createSessionRegistry({
    getCurrentCwd:() => manager.getCwd(), recentUnarchived:async() => manager,
    archived, archivedSessions:archived, commandModels:{match:() => null},
    stateQuery:{archived, sessionEntryToContextMessages},
    managers:{open:() => SessionManager.inMemory(manager.getCwd(), undefined, [manager.getHeader(), ...manager.getEntries()])},
    async buildSession(sessionManager) {
      let listener;
      return {
        sessionManager, sessionId:sessionManager.getSessionId(), model:{id:'fixture'}, getActiveToolNames:() => [], dispose(){},
        subscribe(fn) { listener = fn; return () => { listener = null; }; },
        emit(event) { listener(event); },
        async prompt(input) {
          sessionManager.appendMessage(message('user', text(input)));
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

test('retry resets all panels on the replaced branch before sending the new turn', async () => {
  const {manager, sessionId, registry, inPanel, connect} = fixture();
  manager.appendMessage(message('user', text('Question')));
  const oldAnswer = manager.appendMessage(message('assistant', text('Old answer')));
  const first = await connect('A');
  const second = await connect('B');
  const unrelated = await registry.openLiveSession(SessionManager.inMemory(), manager.getCwd());
  const third = await connect('C', unrelated.sessionId);
  assert.equal(second.initial.messages.at(-1).entryId, oldAnswer);

  await inPanel('A', sessionId, () => registry.promptRequest(async () => ({sessionId, retryEntryId:oldAnswer}), ack => {
    assert.deepEqual(ack, {ok:true});
  }), 'POST');
  await second.done;
  for (const {events} of [first, second]) {
    assert.deepEqual(events.map(e => e.kind), ['reset','user','streaming','event','streaming','done']);
    assert.equal(events[0].reason, 'branch-changed');
    assert.equal(events[0].sourcePanelId, 'A');
  }
  assert.ok(!third.events.some(e => e.kind === 'reset' || e.kind === 'user'));
  await inPanel('B', sessionId, async () => {
    const {messages} = await registry.readState({});
    assert.deepEqual(messages.map(m => m.content[0].text), ['Question','New answer']);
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
  const assistant = manager.appendMessage(message('assistant', ...['fast', 'slow'].map(id => ({type:'toolCall', id, name:'fixture', arguments:{}}))));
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
    assert.deepEqual((await registry.readState({entryId:assistant, sessionId})).toolResults, []);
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

function treeNavigationFixture() {
  const tree = readSource('../public/chat/session-tree.js');
  const app = readSource('../public/chat/app.js');
  const slice = (source, from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
    assert.ok(start >= 0 && end > start);
    return source.slice(start, end);
  };
  // Run the registered click, close and SSE callbacks with a paused POST response.
  const click = slice(tree, "  panel.querySelector('.tree-continue').addEventListener('click'", '  const list =');
  const open = slice(tree, '  let treeWidthInitialized', '  const refresh =');
  const receive = slice(app, 'function receiveSessionEvent(', 'function connectEvents(');
  const response = Promise.withResolvers();
  const snapshots = [];
  const listeners = {};
  const button = {addEventListener(name, fn) { listeners[name] = fn; }};
  const fixture = {
    panel:{hidden:false,querySelector:() => button}, backdrop:{}, trigger:{setAttribute(){},focus(){}},
    document:{body:{classList:{toggle(){}}}}, panelBridge:{state:{restoring:false}},
    treeSessionId:'S',selected:'old-leaf',navigating:false,browseVersion:0,chatPanelId:'A',historyView:{started:true},
    forkBusy:false,treeMutationBusy:false,pendingViewMutations:0,currentSessionId:'S',
    input:{value:''}, resizeInput(){}, chatFetch:() => response.promise, expectApiJson, apiAcknowledged, appData:{invalidate(){}},
    async loadState(view) { snapshots.push(view.reason); return {sessionId:fixture.currentSessionId}; },
    stateLoadFailed(error) { throw error; }, refreshTree(){}, select(){},
  };
  fixture.session = {id:() => fixture.currentSessionId, archived:() => false, browsing:() => false, setBranchMutation:value => { fixture.treeMutationBusy = value; }};
  runInNewContext(`${receive}\n${click}\n${open}\nthis.close = () => open(false);\nthis.reset = (details = {}) => receiveSessionEvent({kind:'reset',sessionId:'S',...details});`, fixture);
  return {fixture, listeners, response, snapshots};
}

for (const switchSession of [false, true]) {
  test(`closing the tree during navigation ${switchSession ? 'does not reload a different session' : 'still reloads the committed branch'}`, async () => {
    const {fixture, listeners, response, snapshots} = treeNavigationFixture();
    const pending = listeners.click();
    fixture.close();
    fixture.reset();
    assert.deepEqual(snapshots, []);
    if (switchSession) fixture.currentSessionId = 'another session';
    response.resolve(Response.json({ok:true, editorText:'Restored prompt'}));
    await pending;
    assert.equal(fixture.treeMutationBusy, false);
    assert.deepEqual(snapshots, switchSession ? [] : ['tree-continue']);
    assert.equal(fixture.input.value, switchSession ? '' : 'Restored prompt');
  });
}

test('a pending local retry does not suppress a branch change from another panel', () => {
  const {fixture, snapshots} = treeNavigationFixture();
  fixture.forkBusy = true;
  fixture.reset({reason:'branch-changed', sourcePanelId:'A'});
  assert.deepEqual(snapshots, []);
  fixture.reset({reason:'branch-changed', sourcePanelId:'B'});
  assert.deepEqual(snapshots, ['server-reset']);
});
