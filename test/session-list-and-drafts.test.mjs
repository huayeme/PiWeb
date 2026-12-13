import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createSessionApi } from '../features/chat/session-api.mjs';
import { createSessionDrafts } from '../features/chat/session-drafts.mjs';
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
  const api = createSessionApi({
    sessionRegistry:{currentSessionId:() => null, status:() => null},
    sessionIndex:{list:async () => rows},
    sessionStars:{list:async () => new Set(['old-star'])},
    sessionArchive:{list:async () => new Set(['old-archive'])},
    workspaces:{dirs:() => [cwd], workspaceIdFor:() => 'fixture', workspaceForRequest:() => cwd, labels:() => ({}), suggest:() => []},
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
  assert.equal(reopened.load(sessionId, '/other'), null);
  const loaded = reopened.load(sessionId, cwd);
  assert.equal(loaded.manager.getSessionId(), sessionId);
  assert.equal(loaded.manager.getSessionFile(), null);
  assert.deepEqual(restored, originalPreferences);
  allowed = [];
  assert.equal(reopened.load(sessionId, cwd), null);
});
