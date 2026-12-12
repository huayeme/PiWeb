import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findMessageSnippet, searchText } from '../features/chat/session-search.mjs';
import { createSessionApi } from '../features/chat/session-api.mjs';
import { PiChatRules } from '../shared/chat-rules.js';

test('searches visible user and assistant text, excluding tools and thinking', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'piweb-search-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const file = join(directory, 'chat.jsonl');
  const message = (role, content) => ({type:'message', message:{role, content}});
  await writeFile(file, [
    {type:'session'},
    message('toolResult', 'private tool result'),
    message('user', '多行\n 内容'),
    message('assistant', [{type:'thinking', thinking:'hidden thought'}, {type:'text', text:`${'z'.repeat(90)} Work Bench ${'z'.repeat(90)}`}]),
  ].map(value => JSON.stringify(value)).join('\n'));
  assert.equal(await findMessageSnippet(file, searchText('多行  内容')), '多行 内容');
  assert.match(await findMessageSnippet(file, searchText('WORK bench')), /^….*Work Bench.*…$/u);
  assert.equal(await findMessageSnippet(file, 'private tool result'), null);
  assert.equal(await findMessageSnippet(file, 'hidden thought'), null);
  assert.equal(await findMessageSnippet(join(directory, 'missing.jsonl'), 'anything'), null);
  await assert.rejects(findMessageSnippet(file, 'z', AbortSignal.abort(new Error('cancelled'))), /cancelled/);
});

test('an archive limit is applied inside the current workspace', async () => {
  const a = resolve('workspace-a'), b = resolve('workspace-b');
  const files = Array.from({length:PiChatRules.sessionListLimit + 1}, (_, i) =>
    ({id:`a${i}`, cwd:a, modified:i+2, messageCount:1}));
  files.push({id:'b1', cwd:b, modified:1, messageCount:1});
  const idFor = cwd => cwd === a ? 'a' : 'b';
  const api = createSessionApi({
    defaultWorkspace:a,
    sessionRegistry:{currentSessionId:()=>null, status:()=>null},
    sessionIndex:{list:async()=>files},
    sessionArchive:{list:async()=>new Set(files.map(file=>file.id))},
    sessionStars:{list:async()=>new Set()},
    workspaces:{
      dirs:()=>[a,b], labels:()=>({}), workspaceIdFor:idFor, suggest:()=>[],
      workspaceForRequest:url=>url.searchParams.get('workspace')==='a' ? a : b,
    },
    json:(res, data)=>Object.assign(res, data),
  });
  const read = async workspace => {
    const response = {};
    await api.dirs({headers:{}}, response, new URL(`http://localhost/api/dirs?archived=1&workspace=${workspace}`));
    return response;
  };
  const archiveB = await read('b');
  assert.deepEqual(archiveB.dirs.map(dir=>[dir.id, dir.sessions.map(session=>session.id)]), [['b',['b1']]]);
  const archiveA = await read('a');
  assert.equal(archiveA.dirs[0].sessions.length, PiChatRules.sessionListLimit);
  assert.equal(archiveA.dirs[0].sessions.some(session=>session.id==='b1'), false);
});
