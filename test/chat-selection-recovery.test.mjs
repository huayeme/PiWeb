import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatRequests } from '../public/chat/chat-requests.js';

test('an interrupted new conversation aligns with the server without retrying the write', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  globalThis.location = {origin:'http://fixture'};
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  });
  const calls = [];
  const before = {sessionId:'old', workspaceId:'project'};
  const after = {sessionId:'new', workspaceId:'project'};
  let actual = before, selected = before, pending = null;
  const view = {
    scope:'chat:0',
    get pending() { return pending; },
    requestScope:() => before,
    awaitServerSelection() { pending = {sessionId:null}; },
  };
  const operations = createChatRequests({
    view,
    transport:{
      async request(url, options) {
        calls.push([options.method ?? 'GET', url]);
        if (url === '/api/new') {
          actual = after;
          throw new Error('response disconnected');
        }
        return Response.json(actual);
      },
    },
    getData:() => ({invalidate() {}}),
    seedDraft:assert.fail,
    stateLoadFailed:assert.fail,
    async loadState({reason}) {
      assert.equal(reason, 'view-mutation');
      assert.equal(pending.sessionId, null);
      selected = await operations.readPanelSelection();
      pending = null;
    },
  });
  await assert.rejects(operations.request('/api/new', {method:'POST'}), /response disconnected/);
  assert.deepEqual(selected, after);
  assert.deepEqual(calls, [['POST', '/api/new'], ['GET', '/api/panel-selection']]);
  assert.equal(operations.switching, false);
});

for (const scenario of ['question', 'answer', 'interrupted']) {
  test('branch selection for ' + scenario, async t => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
    globalThis.location = {origin:'http://fixture'};
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'location', previous);
      else delete globalThis.location;
    });
    const calls = [], seeded = [];
    const before = {sessionId:'old', workspaceId:'project'};
    const after = {sessionId:'fork', workspaceId:'project'};
    const draft = scenario === 'question'
      ? {text:'Edit this', images:[{data:'fixture', mimeType:'image/png'}]}
      : {text:'', images:[]};
    let pending = null, selected = before;
    const view = {
      scope:'chat:0', ...before,
      get pending() { return pending; },
      requestScope:() => before,
      awaitServerSelection() { pending = {sessionId:null}; },
      acknowledge(selection) { pending = selection; },
    };
    const operations = createChatRequests({
      view,
      transport:{
        async request(url, options) {
          calls.push([options.method ?? 'GET', url]);
          if (url === '/api/fork') {
            if (scenario === 'interrupted') throw new Error('response disconnected');
            return Response.json({ok:true, ...after, ...draft});
          }
          return Response.json(after);
        },
      },
      seedDraft:(target, content) => seeded.push([target, content]),
      getData:() => ({invalidate() {}}),
      async loadState() {
        assert.deepEqual(seeded, scenario === 'question' ? [[after, draft]] : []);
        selected = pending.sessionId ? pending : await operations.readPanelSelection();
        pending = null;
      },
      stateLoadFailed:assert.fail,
    });
    const request = operations.request('/api/fork', {method:'POST'});
    if (scenario === 'interrupted') {
      await assert.rejects(request, /response disconnected/);
      assert.deepEqual(seeded, []);
      assert.deepEqual(calls, [['POST', '/api/fork'], ['GET', '/api/panel-selection']]);
    } else {
      assert.deepEqual(await (await request).json(), {ok:true, ...after, ...draft});
      assert.deepEqual(calls, [['POST', '/api/fork']]);
    }
    assert.deepEqual(selected, after);
    assert.equal(operations.switching, false);
  });
}
