import assert from 'node:assert/strict';
import test from 'node:test';
import {createStateQuery} from '../features/chat/state-query.mjs';
import {PiChatRules} from '../shared/chat-rules.js';
import {SessionManager} from '@earendil-works/pi-coding-agent';

const message = (id, role, extra = {}) => ({type:'message', id,
  message:{role, content:[{type:'text', text:id}], ...extra}});
const tool = id => ({type:'toolCall', id});

function fixture(entries) {
  const projected = [];
  const read = createStateQuery({archived:async () => false, sessionEntryToContextMessages:entry => {
    projected.push(entry.id);
    return [entry.message];
  }});
  const manager = {getBranch:() => entries, getEntries:() => entries, getCwd:() => '/fixture'};
  const record = {session:{sessionId:'thread', sessionManager:manager}};
  return {record, projected, read:input => { projected.length = 0; return read(record, input); }};
}

test('latest and older pages project only the requested conversation turns', async () => {
  const entries = Array.from({length:200}, (_, i) => [message(`u${i}`, 'user'), message(`a${i}`, 'assistant', {usage:{totalTokens:i+1}})]).flat();
  const f = fixture(entries);
  const latest = await f.read({rounds:'8'});
  assert.deepEqual(f.projected, entries.slice(-16).map(entry => entry.id));
  assert.deepEqual(latest.history, {hasMore:true,before:'u192',rounds:8});
  assert.deepEqual(latest.historyUsage, {
    input:0, output:0, cacheRead:0, cacheWrite:0, total:20100, cost:0, calls:200, priced:0,
  });
  const older = await f.read({rounds:'4', before:latest.history.before});
  assert.deepEqual(f.projected, entries.slice(-24,-16).map(entry => entry.id));
  assert.equal(older.historyUsage, undefined);
  assert.deepEqual(older.messages.map(row => row.entryId), f.projected);
});

test('restoring an early reading position loads one page and can move in both directions', async () => {
  const entries = Array.from({length:500}, (_, i) => [
    message(`u${i}`, 'user'),
    message(`a${i}`, 'assistant', {usage:{input:4, output:2, cost:{total:0.01}}}),
  ]).flat();
  const f = fixture(entries);
  const ids = page => page.messages.map(row => row.entryId);
  const expected = (start, end) => entries.slice(start * 2, end * 2).map(entry => entry.id);
  const first = await f.read({rounds:'8', from:'u0'});
  assert.deepEqual(ids(first), expected(0, 8));
  assert.deepEqual(f.projected, expected(0, 8));
  assert.deepEqual(first.history, {hasMore:false, before:'u0', after:'u8', rounds:8});
  assert.equal(first.historyUsage.calls, 500);
  assert.equal(first.historyUsage.priced, 500);
  assert.equal(first.historyUsage.total, 3000);
  const middle = await f.read({rounds:'8', from:'a20'});
  assert.deepEqual(ids(middle), expected(16, 24));
  assert.deepEqual(ids(await f.read({rounds:'8', before:middle.history.before})), expected(8, 16));
  assert.deepEqual(ids(await f.read({rounds:'8', after:middle.history.after})), expected(24, 32));
  for (const from of ['a499', 'missing-entry']) {
    const latest = await f.read({rounds:'8', from});
    assert.deepEqual(ids(latest), expected(492, 500));
    assert.equal(latest.history.after, undefined);
  }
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

test('a long alternate transcript can be paged in both directions without moving the active branch', async () => {
  const manager = SessionManager.inMemory();
  const add = (role, content) => manager.appendMessage({role, content, timestamp:Date.now()});
  const root = add('user', 'Shared question');
  const index = Array.from({length:90}, (_, i) => [add('user', `Old question ${i}`), add('assistant', `Old answer ${i}`)]);
  manager.branch(root);
  const active = add('assistant', 'Current answer');
  const read = createStateQuery({archived:async () => true, sessionEntryToContextMessages:entry => [entry.message]});
  const record = {session:{sessionId:manager.getSessionId(), sessionManager:manager}, liveMessage:{role:'assistant',content:'Current stream'}};
  const entryId = index[30][1];
  const first = await read(record, {entryId, rounds:4});
  assert.equal(first.archived, true);
  assert.equal(first.treeLeafId, active);
  assert.equal(first.viewLeafId, index.at(-1)[1]);
  assert.equal(first.messages.length, 8);
  assert.ok(first.messages.some(message => message.entryId === entryId));
  assert.ok(first.history.before && first.history.after);
  const earlier = await read(record, {entryId, viewLeafId:first.viewLeafId, before:first.history.before, rounds:4});
  const later = await read(record, {entryId, viewLeafId:first.viewLeafId, after:first.history.after, rounds:4});
  assert.equal(earlier.messages.length, 8);
  assert.equal(later.messages.length, 8);
  const ids = [...earlier.messages, ...first.messages, ...later.messages].map(message => message.entryId);
  assert.equal(new Set(ids).size, 24);
  assert.ok(!ids.includes(active));
  assert.equal(manager.getLeafId(), active);
});
