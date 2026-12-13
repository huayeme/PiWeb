import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { browseWorkspaceDirectories, expandWorkspacePath } from '../features/workspace/workspace-directories.mjs';
import { createWorkspaceService } from '../features/workspace/workspace-service.mjs';
import { createSessionIndex } from '../features/chat/session-index.mjs';
import { createSessionFiles } from '../features/chat/session-files.mjs';

test('browseWorkspaceDirectories lists subdirectories and filters by partial name', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-browse-'));
  try {
    fs.mkdirSync(path.join(root, 'alpha'));
    fs.mkdirSync(path.join(root, 'alpine'));
    fs.mkdirSync(path.join(root, 'beta'));
    fs.mkdirSync(path.join(root, '.hidden'));
    fs.writeFileSync(path.join(root, 'notes.txt'), 'hi');

    const all = browseWorkspaceDirectories('', root);
    assert.equal(all.base, root);
    assert.equal(all.exists, true);
    assert.deepEqual(all.entries.map(e => e.name), ['alpha', 'alpine', 'beta']);

    const filtered = browseWorkspaceDirectories(path.join(root, 'alp'), root);
    assert.equal(filtered.base, root);
    assert.equal(filtered.exists, false);
    assert.deepEqual(filtered.entries.map(e => e.name), ['alpha', 'alpine']);

    const hidden = browseWorkspaceDirectories(path.join(root, '.h'), root);
    assert.deepEqual(hidden.entries.map(e => e.name), ['.hidden']);

    const missing = browseWorkspaceDirectories(path.join(root, 'brand-new'), root);
    assert.equal(missing.exists, false);
    assert.equal(missing.resolved, path.join(root, 'brand-new'));
    assert.deepEqual(missing.entries, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('expandWorkspacePath expands leading tilde to home directory', () => {
  assert.equal(expandWorkspacePath('~'), path.resolve(os.homedir()));
  assert.equal(expandWorkspacePath('~/demo'), path.resolve(path.join(os.homedir(), 'demo')));
});

test('workspace aliases retain old links and session history after migration', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-workspace-alias-')));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const project = path.join(root, 'Project');
  const other = path.join(root, 'Other');
  const alias = path.join(root, 'Project link');
  const aliasOnly = path.join(root, 'Other link');
  fs.mkdirSync(project);
  fs.mkdirSync(other);
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(project, alias, linkType);
  fs.symlinkSync(other, aliasOnly, linkType);
  const file = path.join(root, 'directories.json');
  const projectId = randomUUID(), oldId = randomUUID(), otherId = randomUUID();
  fs.writeFileSync(file, JSON.stringify({
    dirs:[alias, project, aliasOnly],
    ids:{[project]:projectId, [alias]:oldId, [aliasOnly]:otherId},
    labels:{[project]:'Project label', [alias]:'Duplicate label', [aliasOnly]:'Other label'},
    settings:{[project]:{readParentAgents:false}, [alias]:{readParentAgents:true}},
  }));
  const start = () => createWorkspaceService({
    dirsFile:file, defaultWorkspace:project, getPanelCwd:()=>undefined,
    readJson:async body=>body, json:(res, data)=>Object.assign(res,data),
  });
  const current = start();
  assert.deepEqual(current.dirs(), [project, other]);
  assert.equal(current.workspaceIdFor(project), projectId);
  assert.equal(current.labels()[project], 'Project label');
  assert.equal(current.readParentAgentsOverride(project), false);
  assert.equal(current.workspaceIdFor(other), otherId);
  const alternateCase = path.join(root, 'project');
  const spellings = fs.existsSync(alternateCase) ? [alias, alternateCase] : [alias];
  for (const dir of spellings) {
    const added = {};
    await current.addDir({dir}, added);
    assert.deepEqual(added, {ok:true,workspaceId:projectId,dir:project});
  }
  if (!fs.existsSync(alternateCase)) {
    fs.mkdirSync(alternateCase);
    const distinct = {};
    await current.addDir({dir:alternateCase}, distinct);
    assert.notEqual(distinct.workspaceId, projectId);
  }

  const history = path.join(root, 'old-session.jsonl');
  const original = [
    {type:'session',id:'old-session',cwd:alias},
    {type:'message',message:{role:'user',content:'A message from the old entry'}},
  ].map(entry => JSON.stringify(entry)).join('\n') + '\n';
  fs.writeFileSync(history, original);
  fs.rmSync(alias, {force:true});
  const restarted = start();
  const workspaceUrl = workspace => {
    const url = new URL('http://localhost');
    url.searchParams.set('workspace', workspace);
    return url;
  };
  assert.equal(restarted.workspaceForRequest(workspaceUrl(oldId)), project);
  assert.equal(restarted.workspaceForRequest(workspaceUrl(alias)), project);
  const index = createSessionIndex(root, null, {defaultWorkspace:project, resolveWorkspace:restarted.resolveDirectory});
  t.after(() => index.close());
  const sessions = createSessionFiles({
    index, archive:{list:async()=>new Set()}, directory:root, defaultWorkspace:project, getAllowedDirs:restarted.dirs,
    managers:{open:(file, _dir, cwd)=>({file,cwd})},
  });
  assert.equal((await index.list())[0].cwd, project);
  assert.deepEqual(await sessions.recentUnarchived(project), {file:history,cwd:project});
  assert.equal((await sessions.load('old-session', project)).cwd, project);
  assert.equal(await sessions.load('old-session', other), null);
  assert.equal(fs.readFileSync(history, 'utf8'), original);
});
