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

for (const mismatch of [null, 'operationId', 'sourceSessionId', 'workspaceId']) {
  test(mismatch ? 'fork recovery rejects a different ' + mismatch : 'an interrupted fork restores its draft once for manual sending', async t => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
    globalThis.location = {origin:'http://fixture'};
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'location', previous);
      else delete globalThis.location;
    });
    const calls = [], seeded = [];
    const operationId = 'fixture-operation-id';
    const before = {sessionId:'old', workspaceId:'project'};
    const after = {sessionId:'fork', workspaceId:'project'};
    const draft = {text:'Edit this', images:[{data:'fixture', mimeType:'image/png'}]};
    let pending = null;
    const view = {
      scope:'chat:0', ...before, id:before.sessionId,
      get pending() { return pending; },
      requestScope:() => before,
      awaitServerSelection() { pending = {sessionId:null}; },
    };
    const operations = createChatRequests({
      view,
      randomId:() => operationId,
      transport:{
        async request(url, options) {
          calls.push([options.method ?? 'GET', url]);
          if (url === '/api/fork') {
            assert.equal(options.headers.get('x-fork-operation-id'), operationId);
            throw new Error('response disconnected');
          }
          const receipt = {...after, forkDraft:{operationId, sourceSessionId:before.sessionId, ...draft}};
          if (mismatch === 'workspaceId') receipt.workspaceId = 'different';
          else if (mismatch) receipt.forkDraft[mismatch] = 'different';
          return Response.json(receipt);
        },
      },
      seedDraft:(target, content) => seeded.push([target, content]),
      getData:() => ({invalidate() {}}),
      async loadState() {
        await operations.readPanelSelection();
        pending = null;
      },
      stateLoadFailed:assert.fail,
    });
    const request = operations.request('/api/fork', {method:'POST'});
    if (mismatch) {
      await assert.rejects(request, /response disconnected/);
      assert.deepEqual(seeded, []);
    } else {
      const recovered = await request;
      assert.deepEqual(await recovered.json(), {ok:true, ...after, autoRegenerate:false});
      assert.deepEqual(seeded, [[after, draft]]);
    }
    assert.deepEqual(calls, [['POST', '/api/fork'], ['GET', '/api/panel-selection?fork=' + operationId]]);
    if (!mismatch) {
      await operations.readPanelSelection();
      assert.deepEqual(seeded, [[after, draft]]);
    }
  });
}
