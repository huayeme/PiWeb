import assert from 'node:assert/strict';
import test from 'node:test';
import {createStateQuery} from '../features/chat/state-query.mjs';
import {PiChatRules} from '../shared/chat-rules.js';

const message = (id, role, extra = {}) => ({type:'message', id,
  message:{role, content:[{type:'text', text:id}], ...extra}});
const tool = id => ({type:'toolCall', id});

function fixture(entries) {
  const projected = [];
  const read = createStateQuery({archived:async () => false, sessionEntryToContextMessages:entry => {
    projected.push(entry.id);
    return [entry.message];
  }});
  const manager = {getBranch:() => entries, getEntries:() => entries,
    getEntry:id => entries.find(entry => entry.id === id), getLeafId:() => entries.at(-1).id, getCwd:() => '/fixture'};
  const record = {session:{sessionId:'thread', sessionManager:manager, getActiveToolNames:() => []}};
  return {record, projected, read:input => { projected.length = 0; return read(record, input); }};
}

test('latest and older pages project only the requested conversation turns', async () => {
  const entries = Array.from({length:200}, (_, i) => [message(`u${i}`, 'user'), message(`a${i}`, 'assistant', {usage:{totalTokens:i+1}})]).flat();
  const f = fixture(entries);
  const latest = await f.read({rounds:'8'});
  assert.deepEqual(f.projected, entries.slice(-16).map(entry => entry.id));
  assert.deepEqual(latest.history, {hasMore:true,before:'u192',rounds:8});
  assert.equal(latest.historyUsage.length, 200);
  const older = await f.read({rounds:'4', before:latest.history.before});
  assert.deepEqual(f.projected, entries.slice(-24,-16).map(entry => entry.id));
  assert.equal(older.historyUsage, undefined);
  assert.deepEqual(older.messages.map(row => row.entryId), f.projected);
  const restored = await f.read({rounds:'8', from:'a185'});
  assert.deepEqual(restored.messages.map(row => row.entryId), entries.slice(-30).map(entry => entry.id));
  const preview = await f.read({rounds:'8', entryId:'u0', sessionId:'thread'});
  assert.equal(preview.preview, true);
  assert.equal(preview.history, undefined);
});

test('paged rows still match tool results by call ID and exclude off-page bodies', async () => {
  const f = fixture([
    message('u0','user'), message('a0','assistant',{content:[tool('old')]}),
    message('u1','user'), message('a1','assistant',{content:[tool('new'),tool('pending')]}),
    message('r0','toolResult',{toolCallId:'old'}), message('r1','toolResult',{toolCallId:'new'}),
    message('r2','toolResult',{toolCallId:'unrelated'}),
  ]);
  f.record.liveToolResults = new Map([['pending',{toolCallId:'pending',content:[]}]]);
  const latest = await f.read({rounds:1});
  assert.deepEqual(f.projected, ['u1','a1','r1']);
  assert.deepEqual(latest.toolResults.map(tool => tool.toolCallId), ['new','pending']);
  const older = await f.read({rounds:1, before:'u1'});
  assert.deepEqual(f.projected, ['u0','a0','r0']);
  assert.deepEqual(older.toolResults.map(tool => tool.toolCallId), ['old']);
});

test('non-integer, boolean, or non-positive rounds fall back to the default page size', async () => {
  const defaultRounds = PiChatRules.history.rounds;
  const entries = Array.from({length:defaultRounds + 10}, (_, i) => [message(`u${i}`, 'user'), message(`a${i}`, 'assistant')]).flat();
  const f = fixture(entries);
  for (const invalid of ['2.5', 2.5, '0', 0, -3, '-3', true, false, '', '   ', [], {}]) {
    const page = await f.read({rounds:invalid});
    assert.equal(page.history.rounds, defaultRounds, `expected default rounds for ${JSON.stringify(invalid)}`);
    assert.equal(page.history.hasMore, true);
    assert.equal(page.history.before, 'u10');
  }
});
