import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {createSessionImport} from '../features/chat/session-import.mjs';

test('Pi JSONL is imported with a new identity and a server-selected workspace', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'piweb-session-import-test-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const target = join(directory, 'actual-project');
  const make = rows => Object.assign(Readable.from([Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'))]), {headers:{}});
  const imported = createSessionImport({directory, markFile:() => {}});
  const header = {type:'session', version:3, id:'old', cwd:'/other', parentSession:'/unused.jsonl'};
  const entry = {type:'message', id:'abc', parentId:null, message:{role:'user', content:'Restored conversation'}};
  await assert.rejects(imported(make([header, {...entry, parentId:'missing'}]), target, () => {}), {status:400});
  const result = await imported(make([header, entry]), target, () => {});
  const rows = (await fs.readFile(join(directory, result.sessionId + '.jsonl'), 'utf8')).trimEnd().split('\n').map(JSON.parse);
  assert.equal(rows[0].id, result.sessionId);
  assert.equal(rows[0].cwd, target);
  assert.equal(rows[0].parentSession, undefined);
  assert.deepEqual(rows[1], entry);
});

test('a transcript written by Pi reopens with its context edits and original messages', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'piweb-session-native-import-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const source = SessionManager.create(directory, join(directory, 'source'));
  const first = source.appendMessage({role:'user', content:'original', timestamp:Date.now()});
  source.appendMessage({role:'assistant', content:[{type:'text', text:'answer'}], timestamp:Date.now()});
  source.appendContextEdit(first, {content:'updated context'});
  const contents = await fs.readFile(source.getSessionFile());
  const destination = join(directory, 'destination');
  const imported = createSessionImport({directory:destination, markFile:() => {}});
  const result = await imported(Object.assign(Readable.from([contents]), {headers:{}}), directory, () => {});
  const reopened = SessionManager.open(join(destination, result.sessionId + '.jsonl'), destination);
  assert.equal(reopened.getSessionId(), result.sessionId);
  assert.equal(reopened.getEntry(first).message.content, 'original');
  assert.equal(reopened.buildSessionContext().messages[0].content, 'updated context');
});

test('session imports can exceed the ordinary attachment limit', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'piweb-session-large-import-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const text = '字'.repeat(350_000);
  const source = Readable.from((function* () {
    yield Buffer.from('{"type":"session","version":3}\n');
    for (let index = 1; index <= 34; index++) {
      yield Buffer.from(JSON.stringify({type:'message', id:String(index), parentId:index === 1 ? null : String(index - 1),
        message:{role:index % 2 ? 'user' : 'assistant', content:text}}) + '\n');
    }
  })());
  const importSession = createSessionImport({directory, markFile:() => {}});
  const {sessionId} = await importSession(source, directory, () => {});
  assert.ok((await fs.stat(join(directory, sessionId + '.jsonl'))).size > 32 * 1024 * 1024);
  assert.deepEqual(await fs.readdir(directory), [sessionId + '.jsonl']);
});
