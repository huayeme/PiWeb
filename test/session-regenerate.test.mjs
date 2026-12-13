import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatTasks } from '../features/chat/chat-tasks.mjs';
import { createSessionFork } from '../features/chat/session-fork.mjs';

test('regenerating an answer forks before its latest user message and returns the original input', async () => {
  const image = {type:'image', data:'original', mimeType:'image/png'};
  const entries = [
    {id:'first-answer', type:'message', message:{role:'assistant'}},
    {id:'question', parentId:'first-answer', type:'message', message:{role:'user', content:[{type:'text',text:'Ask again'}, image]}},
    {id:'tool', type:'message', message:{role:'toolResult'}},
    {id:'answer', type:'message', message:{role:'assistant'}},
  ];
  const source = {
    getCwd:() => '/workspace', getSessionId:() => 'source', getSessionFile:() => '/session.jsonl', getBranch:() => entries,
  };
  const tasks = createChatTasks();
  const record = tasks.attach({session:{sessionId:'source', sessionManager:source}});
  let target, published;
  const {fork} = createSessionFork({
    tasks, archived:async () => false,
    managers:{open:() => ({getSessionId:() => 'branch', createBranchedSession(id) { target = id; }})},
    host:{
      assertLive:() => {}, isSelected:() => true,
      isPublished:() => published, reserve:() => () => {},
      async publishBranch(_manager, _cwd, _reservation, prepare) {
        prepare({setSessionName() {}});
        published = true;
        return true;
      },
    },
  });
  const regenerate = entryId => fork(record, async () => ({sessionId:'source', entryId, regenerate:true}));
  await assert.rejects(regenerate('question'), {status:400});
  await assert.rejects(regenerate('first-answer'), {status:400});
  assert.equal(published, undefined);
  assert.deepEqual(await regenerate('answer'), {
    ok:true, sessionId:'branch', text:'Ask again', images:[{data:image.data, mimeType:image.mimeType}],
  });
  assert.equal(target, 'first-answer');
  assert.equal(tasks.busy(record), false);
});
