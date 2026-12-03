import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findMessageSnippet, searchText } from '../features/chat/session-search.mjs';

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
