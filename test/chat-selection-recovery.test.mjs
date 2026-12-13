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
