import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatTasks } from '../features/chat/chat-tasks.mjs';
import { createPromptReceipts, promptReceiptType } from '../features/chat/prompt-receipts.mjs';
import { createSessionFork } from '../features/chat/session-fork.mjs';

test('regenerating an answer forks before the last question and only resends verified unchanged text', async () => {
  const image = {type:'image', data:'original', mimeType:'image/png'};
  const entries = [
    {id:'first-answer', type:'message', message:{role:'assistant'}},
    {id:'question', parentId:'first-answer', type:'message', message:{role:'user', content:[{type:'text',text:'Ask again'}, image]}},
    {id:'tool', type:'message', message:{role:'toolResult'}},
    {id:'answer', type:'message', message:{role:'assistant'}},
  ];
  const saved = [];
  const source = {
    getCwd:() => '/workspace', getSessionId:() => 'source', getSessionFile:() => '/session.jsonl', getBranch:() => entries,
    getEntries:() => saved,
    appendCustomEntry(customType, data) { saved.push({type:'custom', customType, data}); },
  };
  const tasks = createChatTasks(), receipts = createPromptReceipts({emit:() => {}, onChanged:() => {}});
  const record = tasks.attach({session:{sessionId:'source', sessionManager:source}});
  let target, published;
  const {fork} = createSessionFork({
    tasks, archived:async () => false,
    canAutoRegenerate:receipts.canAutoRegenerate,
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
    ok:true, sessionId:'branch', text:'Ask again', images:[{data:image.data, mimeType:image.mimeType}], autoRegenerate:false,
  });
  assert.equal(target, 'first-answer');
  assert.equal(tasks.busy(record), false);

  function recordInput(text, content, {plainText = true, result = 'started'} = {}) {
    entries[1].message.content = content;
    const delivery = receipts.begin(record, 'web-request', {text, images:[], extension:false, plainText});
    receipts.preflight(record, delivery, result);
    receipts.userPersisted(record, entries[1]);
    receipts.settle(record, delivery);
  }
  saved.length = 0;
  recordInput('/summarize docs', [{type:'text', text:'Expanded summarize prompt'}]);
  assert.equal((await regenerate('answer')).autoRegenerate, false);
  saved.length = 0;
  recordInput('Ask again', [{type:'text', text:'Edited by an extension'}]);
  assert.equal((await regenerate('answer')).autoRegenerate, false);
  saved.length = 0;
  recordInput('Ask again', [{type:'text', text:'Ask again'}], {result:'queued'});
  assert.equal((await regenerate('answer')).autoRegenerate, false);
  saved.length = 0;
  const withFile = 'Read the sheet\n/uploads/table.xlsx';
  recordInput(withFile, [{type:'text', text:withFile}], {plainText:false});
  assert.equal((await regenerate('answer')).autoRegenerate, false);
  saved.at(-1).data.inputUnchanged = true;
  assert.equal((await regenerate('answer')).autoRegenerate, false);
  saved.length = 0;
  recordInput('Ask again', [{type:'text', text:'Ask again'}]);
  assert.equal((await regenerate('answer')).autoRegenerate, true);
  assert.equal(saved.at(-1).customType, promptReceiptType);
  assert.equal(saved.at(-1).data.plainTextUnchanged, true);
  assert.equal(JSON.stringify(saved).includes('Ask again'), false);
  saved.at(-1).data.sessionId = 'a-different-session';
  assert.equal((await regenerate('answer')).autoRegenerate, false);
});
