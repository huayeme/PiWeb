import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createSessionApi } from '../features/chat/session-api.mjs';
import { createSessionDrafts } from '../features/chat/session-drafts.mjs';
import { createSessionService } from '../features/chat/session-service.mjs';
import { PiChatRules } from '../shared/chat-rules.js';

test('older favourites stay reachable and title filtering searches beyond the initial conversation page', async () => {
  const cwd = '/fixture';
  const regularCount = PiChatRules.sessionListLimit + 5;
  const rows = Array.from({length:regularCount}, (_, index) => ({
    id:`saved-${index}`, cwd, name:`Chat ${index}`, modified:new Date(regularCount - index), messageCount:2,
  }));
  rows.push({id:'old-star', cwd, name:'Retained favourite', modified:new Date(0), messageCount:2});
  rows.push({id:'old-archive', cwd, name:'Archived needle', modified:new Date(0), messageCount:2});
  rows.push({id:'other-dir', cwd:'/outside', name:'Leaked needle', modified:new Date(0), messageCount:2});
  const service = createSessionService({
    runtime:{currentSessionId:() => null, status:() => null, runningSessions:() => [], drafts:() => [], isPreparing:() => false},
    sessionIndex:{list:async () => rows},
    sessionStars:{list:async () => new Set(['old-star'])},
    sessionArchive:{list:async () => new Set(['old-archive'])},
    workspaces:{dirs:() => [cwd], allows:dir => dir === cwd, workspaceIdFor:() => 'fixture',
      workspaceFor:() => cwd, labels:() => ({}), suggest:() => []},
  });
  assert.equal(Object.isFrozen(service), true);
  const api = createSessionApi({
    service,
    json:(res, body, status) => Object.assign(res, {body, status}),
  });
  async function list(query) {
    const res = {};
    await api.dirs({headers:{}}, res, new URL('http://fixture/api/dirs' + query));
    return res.body.dirs[0];
  }
  const first = await list('');
  assert.equal(first.sessions[0].id, 'old-star');
  assert.equal(first.nextOffset, PiChatRules.sessionListLimit);
  const extended = await list('?limit=' + (first.nextOffset + 4));
  assert.equal(extended.sessions.length, first.sessions.length + 4);
  const next = await list('?offset=' + first.nextOffset);
  assert.equal(next.nextOffset, null);
  assert.equal(next.sessions.length, 5);
  assert.ok(next.sessions.every(row => !first.sessions.some(other => other.id === row.id)));
  assert.deepEqual((await list('?q=' + encodeURIComponent(`Chat ${regularCount - 1}`))).sessions.map(row => row.id), [`saved-${regularCount - 1}`]);
  assert.deepEqual((await list('?archived=1&q=needle')).sessions.map(row => row.id), ['old-archive']);
  const localDrafts = '&draft=old-archive&draft=saved-' + (regularCount - 1) + '&draft=local-only';
  assert.deepEqual((await list('?q=none' + localDrafts)).localDraftIds, ['local-only']);
  const firstWithDrafts = await list('?' + localDrafts.slice(1));
  assert.ok(!firstWithDrafts.sessions.some(row => row.id === `saved-${regularCount - 1}`));
  assert.deepEqual(firstWithDrafts.localDraftIds, ['local-only']);
  assert.deepEqual((await list('?archived=1' + localDrafts)).localDraftIds, []);
});

test('global title search uses the same title as the sidebar after changing paths', async () => {
  const cwd = '/fixture';
  const row = {id:'branched', cwd, modified:new Date(), messageCount:3, firstMessage:'First question'};
  const empty = {list:async () => new Set()};
  const service = createSessionService({
    runtime:{currentSessionId:() => row.id, status:() => null, runningSessions:() => [], drafts:() => [], isPreparing:() => false},
    sessionIndex:{list:async () => [row]}, sessionStars:empty, sessionArchive:empty,
    workspaces:{dirs:() => [cwd], allows:dir => dir === cwd, workspaceIdFor:() => 'fixture',
      workspaceFor:() => cwd, labels:() => ({}), suggest:() => []},
    searchText:text => text.toLowerCase(),
    searchSession:async (_row, query) => ({firstText:'Revised question',
      match:{entryId:'branch', snippet:query === 'first question' ? 'First question' : 'Revised question'}}),
  });
  const signal = new AbortController().signal;
  const first = await service.searchSessions({}, 'First question', signal);
  assert.equal(first.titles[0].title, 'First question');
  assert.equal(first.messages[0].title, 'First question');
  const revised = await service.searchSessions({}, 'Revised question', signal);
  assert.deepEqual(revised.titles, []);
  assert.equal(revised.messages[0].title, 'First question');
  row.name = 'A'.repeat(70) + ' search the full title';
  const named = await service.searchSessions({}, 'search the full title', signal);
  assert.deepEqual(named.titles.map(({id, title}) => [id, title]), [[row.id, 'A'.repeat(60)]]);
});
test('draft model and thinking can be reloaded outside the history index within the owning workspace', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'piweb-draft-'));
  t.after(() => rmSync(directory, {recursive:true, force:true}));
  const sessionId = 'test-draft-session';
  const cwd = path.join(directory, 'workspace');
  const originalPreferences = {model:{provider:'demo', id:'model'}, thinking:'high'};
  const managers = {
    create(dir, _directory, {id, parentSession}) {
      const entries = [];
      return {
        getSessionId:() => id, getSessionFile:() => null, getCwd:() => dir, getHeader:() => ({parentSession}),
        getEntries:() => entries, getBranch:() => entries,
        appendCustomEntry(customType, data) { entries.push({type:'custom', customType, data}); },
      };
    },
  };
  let allowed = [cwd], restored;
  const options = {
    file:path.join(directory, 'drafts.json'), managers, directory, allowed:() => allowed,
    readPreferences:() => originalPreferences, restorePreferences:(_manager, preferences) => { restored = preferences; },
  };
  const manager = managers.create(cwd, directory, {id:sessionId});
  createSessionDrafts(options).save(manager);
  const reopened = createSessionDrafts(options);
  assert.deepEqual(reopened.list(cwd).map(row => row.id), [sessionId]);
  assert.deepEqual(reopened.list('/other'), []);
  assert.equal(reopened.load(sessionId, '/other'), null);
  const loaded = reopened.load(sessionId, cwd);
  assert.equal(loaded.manager.getSessionId(), sessionId);
  assert.equal(loaded.manager.getSessionFile(), null);
  assert.deepEqual(restored, originalPreferences);
  allowed = [];
  assert.equal(reopened.load(sessionId, cwd), null);
});

test('catalog merges saved, draft and running rows without leaking other workspaces', async () => {
  const cwd = '/A';
  const item = id => ({id, cwd, modified:new Date(1)});
  const empty = {list:async () => new Set()};
  const service = createSessionService({
    sessionArchive:empty, sessionStars:empty, workspaces:{
      dirs:() => [cwd, '/B'], allows:dir => [cwd, '/B'].includes(dir), workspaceFor:() => cwd,
      workspaceIdFor:dir => dir, labels:() => ({}), suggest:() => [],
    },
    sessionIndex:{list:async () => [{...item('saved'), messageCount:2}]},
    runtime:{
      currentSessionId:() => 'running', status:() => null,
      runningSessions:() => [item('running'), item('saved'), {...item('other'), cwd:'/B'}],
      drafts:() => [item('draft'), item('saved'), item('reserved'), {...item('other-draft'), cwd:'/B'}],
      isPreparing:id => id === 'reserved',
    },
  });
  const result = await service.listDirectories({panel:'panel'}, {offset:0, limit:20, query:'', paginate:true, archived:false});
  const rows = result.dirs[0].sessions;
  assert.deepEqual(rows.map(row => row.id).sort(), ['draft', 'running', 'saved']);
  assert.equal(rows.find(row => row.current).id, 'running');
  assert.equal(rows.find(row => row.id === 'saved').messageCount, 2);
  assert.equal(rows.find(row => row.id === 'saved').running, true);
});
