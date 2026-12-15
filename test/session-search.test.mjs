import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSessionSearch, searchText } from '../features/chat/session-search.mjs';
import { createStateQuery } from '../features/chat/state-query.mjs';

const message = (id, parentId, role, content) => ({type:'message',id,parentId,message:{role,content}});

async function fixture(t, entries) {
  const cwd = await mkdtemp(join(tmpdir(), 'piweb-search-'));
  t.after(() => rm(cwd, {recursive:true, force:true}));
  const path = join(cwd, 'search.jsonl');
  const row = {cwd,path,id:'search'};
  const write = (body, version = 3) => writeFile(path, [{type:'session',id:row.id,cwd,version}, ...body]
    .map(value => JSON.stringify(value)).join('\n'));
  await write(entries);
  let live = null;
  const search = createSessionSearch({readHistory:() => live, resolveDirectory:dir => dir, defaultWorkspace:cwd});
  return {row, search, write, setLive:value => { live = value; }};
}

test('search reads every transcript branch with original visible message IDs', async t => {
  const root = message('root', null, 'user', 'First line\n another line');
  const old = message('old', 'root', 'assistant', [{type:'text',text:'abandoned branch'}]);
  const current = message('reply', 'root', 'assistant', [
    {type:'thinking',thinking:'hidden thought'},
    {type:'toolCall',arguments:{hidden:'internal tool call'}},
    {type:'text',text:`${'z'.repeat(90)} Work Bench ${'z'.repeat(90)}`},
  ]);
  const privateOutput = {id:'custom',parentId:'reply',type:'custom_message',display:false,content:'hidden output'};
  const {row, search, setLive} = await fixture(t, [
    root, old, current, privateOutput, message('result', 'custom', 'toolResult', 'internal tool result'),
  ]);
  assert.deepEqual((await search(row, searchText('First line  another line'))).match, {snippet:'First line another line',entryId:'root'});
  const hit = await search(row, searchText('WORK bench'));
  assert.equal(hit.match.entryId, 'reply');
  assert.match(hit.match.snippet, /^….*Work Bench.*…$/u);
  assert.deepEqual((await search(row, 'abandoned')).match, {snippet:'abandoned branch', entryId:'old'});
  for (const text of ['hidden thought','hidden output','internal tool result','internal tool call']) {
    assert.equal((await search(row, text)).match, null);
  }
  assert.equal(await search({...row,id:'different'}, 'work'), null);
  assert.equal(await search({...row,cwd:join(row.cwd,'other')}, 'work'), null);
  setLive({name:'Live branch',entries:[root,old,current,privateOutput], active:[root,current]});
  assert.deepEqual(await search(row, 'abandoned'), {
    name:'Live branch', firstText:'First line another line', match:{snippet:'abandoned branch',entryId:'old'},
  });
});

test('search keeps legacy linear sessions searchable without migrating files or inventing entry IDs', async t => {
  const {row, search, write} = await fixture(t, []);
  await write([message('pre-migration', null, 'user', 'First question'),
    message('old-tool', 'pre-migration', 'toolResult', 'tool output'),
    message('old-answer', 'old-tool', 'assistant', 'A searchable legacy message')], 1);
  const original = await readFile(row.path, 'utf8');
  const {match} = await search(row, 'searchable');
  assert.deepEqual(match, {snippet:'A searchable legacy message',entryId:null,messageOrdinal:1});
  const entries = [message('question', null, 'user', 'First question'),
    message('tool', 'question', 'toolResult', 'tool output'),
    message('answer', 'tool', 'assistant', 'A searchable legacy message')];
  const read = createStateQuery({archived:() => false, sessionEntryToContextMessages:entry => [entry.message]});
  const state = await read({session:{sessionId:row.id, sessionManager:{
    getCwd:() => row.cwd, getEntries:() => entries, getBranch:() => entries,
    getEntry:id => entries.find(entry => entry.id === id), getLeafId:() => 'answer',
  }}}, {messageOrdinal:match.messageOrdinal});
  assert.equal(state.previewAnchorId, 'answer');
  assert.equal(state.previewEntryId, 'answer');
  assert.equal(await readFile(row.path, 'utf8'), original);
  assert.equal(await search({...row,path:join(row.cwd,'missing.jsonl')}, 'searchable'), null);
  const abort = new AbortController();
  const found = search(row, 'searchable', abort.signal);
  abort.abort();
  await assert.rejects(found, {name:'AbortError'});
});
