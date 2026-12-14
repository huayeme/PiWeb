import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSessionArchive } from '../features/chat/session-archive.mjs';
import { createSessionService } from '../features/chat/session-service.mjs';
import { fileStatSignature } from '../core/instance-paths.mjs';

test('batch archive preserves the latest and starred sessions and only adds confirmed, idle sessions', async t => {
  const base = await mkdtemp(join(tmpdir(), 'piweb-batch-'));
  t.after(() => rm(base, {recursive:true, force:true}));
  const cwd = join(base, 'active'), other = join(base, 'other');
  const detached = {panel:'left', workspaceId:'active', sessionId:'latest'};
  const session = (id, time, dir = cwd) => ({id,cwd:dir,modified:new Date(time),messageCount:1});
  const rows = [
    session('latest', 10), session('bookmarked', 8), session('old', 6), session('busy', 5),
    session('concurrent', 4), session('existing', 3), session('excluded', 2, other),
  ];
  const file = join(base, 'archive.json');
  const archives = createSessionArchive(file);
  const stars = createSessionArchive(join(base, 'stars.json'));
  await archives.set('existing', true);
  await stars.set('bookmarked', true);
  let selected = 'latest', busy = new Set(['busy']);
  const events = [];
  const service = createSessionService({
    sessionIndex:{list:async () => rows, find:async id => rows.find(row => row.id === id)},
    sessionArchive:archives, sessionStars:stars,
    workspaces:{
      dirs:() => [cwd, other], allows:dir => [cwd, other].includes(dir),
      workspaceFor:scope => scope.workspaceId === 'active' ? cwd : other,
      workspaceIdFor:dir => dir === cwd ? 'active' : 'other',
    },
    runtime:{
      currentSessionId:() => selected, status:id => ({busy:busy.has(id)}), isPreparing:() => false,
      drafts:() => [session('draft', 11)], runningSessions:() => [],
      broadcastWorkspace:(dir, event) => events.push({dir,event}),
    },
  });
  const preview = () => service.archiveBatch(detached, {keep:1}, false);
  const apply = revision => service.archiveBatch(detached, {keep:1,revision}, true);
  assert.throws(() => service.archiveBatch(detached, {keep:' '}, false), {status:400});
  const initial = await preview();
  assert.deepEqual([initial.total,initial.skipped], [2,1]);
  const concurrentStar = service.starSession(detached, 'concurrent', true);
  const confirm = apply(initial.revision);
  await concurrentStar;
  await assert.rejects(confirm, {status:409});
  const changed = await preview();
  selected = 'old';
  assert.throws(() => apply(changed.revision), {status:409});
  selected = 'latest';
  busy = new Set(['busy','old']);
  await assert.rejects(apply(changed.revision), {status:409});
  busy.delete('old');
  const final = await preview();
  await assert.rejects(service.archiveBatch({...detached,panel:'right'}, {keep:1,revision:final.revision}, true), {status:409});
  assert.deepEqual(await apply(final.revision), {ok:true, archived:1, skipped:1});
  assert.deepEqual(await createSessionArchive(file).list(), new Set(['existing','old']));
  await assert.rejects(apply(final.revision), {status:409});
  assert.deepEqual(events.slice(-2), [
    {dir:cwd,event:{kind:'archive',archiveSessionId:'old',archived:true}},
    {dir:cwd,event:{kind:'session'}},
  ]);
  await service.archiveSession(detached, 'old', false);
  assert.deepEqual(await archives.list(), new Set(['existing']));
});

test('history retention uses the conversation date and protects starred, busy and unarchived sessions', async t => {
  const base = await mkdtemp(join(tmpdir(), 'piweb-history-retention-'));
  t.after(() => rm(base, {recursive:true, force:true}));
  const cwd = join(base, 'work');
  await mkdir(cwd);
  const projectFile = join(cwd, 'project.txt');
  await writeFile(projectFile, 'file made during a conversation');
  const now = Date.now(), old = now - 8 * 86_400_000;
  const archive = createSessionArchive(join(base, 'archive.json'));
  const stars = createSessionArchive(join(base, 'stars.json'));
  const rows = [];
  for (const id of ['expired', 'starred', 'busy', 'active', 'recent']) {
    const path = join(base, id + '.jsonl');
    await writeFile(path, id);
    const info = await stat(path);
    rows.push({id, path, cwd, lastConversationAt:id === 'recent' ? now : old, modified:info.mtime, signature:fileStatSignature(info)});
    if (id !== 'active') await archive.set(id, true);
  }
  await stars.set('starred', true);
  const policy = {policy:'keep', days:7, protectStarred:true, archivedOnly:true};
  const service = createSessionService({
    sessionIndex:{list:async () => rows}, sessionArchive:archive, sessionStars:stars, historyPolicy:() => ({...policy}),
    workspaces:{allows:dir => dir === cwd},
    runtime:{maintainHistory:async (id, _cwd, _remove, apply) => id !== 'busy' && apply(), broadcastWorkspace() {}},
  });
  await service.sweepHistory(now);
  assert.equal(await readFile(rows[0].path, 'utf8'), 'expired');
  policy.policy = 'delete';
  await service.sweepHistory(now);
  await assert.rejects(readFile(rows[0].path), {code:'ENOENT'});
  assert.equal((await archive.list()).has('expired'), false);
  for (const row of rows.slice(1)) assert.equal(await readFile(row.path, 'utf8'), row.id);
  assert.equal(await readFile(projectFile, 'utf8'), 'file made during a conversation');
});
