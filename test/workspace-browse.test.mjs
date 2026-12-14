import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { browseWorkspaceDirectories, expandWorkspacePath } from '../features/workspace/workspace-directories.mjs';
import { createWorkspaceService } from '../features/workspace/workspace-service.mjs';
import { createSessionIndex } from '../features/chat/session-index.mjs';
import { createSessionFiles } from '../features/chat/session-files.mjs';
import { createSessionRegistry } from '../features/chat/session-registry.mjs';
import { workspaceFiles } from '../features/workspace/workspace-files.mjs';

test('workspace mentions include local names starting with two dots and still reject parent navigation', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-mention-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(path.join(root, '..draft.txt'), 'draft');
  assert.deepEqual((await workspaceFiles(root, '..draft')).entries.map(entry => entry.name), ['..draft.txt']);
  await assert.rejects(workspaceFiles(root, '../'));
});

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

test('removing workspace history protects the selected and default directories and preserves files', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-forget-workspace-')));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace);
  const notes = path.join(workspace, 'notes.txt');
  fs.writeFileSync(notes, 'keep');
  let panelCwd = workspace;
  const start = () => createWorkspaceService({dirsFile:path.join(root, 'directories.json'), defaultWorkspace:root,
    getPanelCwd:() => panelCwd, readJson:async value => value, json:(_res, value) => value});
  const workspaces = start();
  const id = workspaces.registerDirectory(workspace);
  await workspaces.renameDir({workspaceId:id, name:'Kept label'}, {});
  await assert.rejects(workspaces.removeDir({workspaceId:id}, {}), {status:409});
  panelCwd = root;
  await assert.rejects(workspaces.removeDir({workspaceId:workspaces.workspaceIdFor(root)}, {}), {status:409});
  assert.deepEqual(await workspaces.removeDir({workspaceId:id}, {}), {ok:true});
  assert.equal(fs.readFileSync(notes, 'utf8'), 'keep');
  const restarted = start();
  assert.equal(restarted.directoryForId(id), undefined);
  assert.deepEqual(restarted.dirs(), [root]);
  assert.equal(restarted.registerDirectory(workspace), id);
  assert.equal(restarted.labels()[workspace], 'Kept label');
});

test('workspaces register one real directory and use one ID across restarts', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-workspace-')));
  const project = path.join(root, 'Project');
  const other = path.join(root, 'Other');
  const link = path.join(root, 'Project link');
  fs.mkdirSync(project);
  fs.mkdirSync(other);
  fs.symlinkSync(project, link, process.platform === 'win32' ? 'junction' : 'dir');
  const file = path.join(root, 'directories.json');
  const start = () => createWorkspaceService({
    dirsFile:file, defaultWorkspace:project, getPanelCwd:()=>undefined,
    readJson:async body=>body, json:(res, data)=>Object.assign(res,data),
  });
  const current = start();
  const projectId = current.workspaceIdFor(project);
  assert.ok(projectId);
  const added = {};
  await current.addDir({dir:link}, added);
  assert.deepEqual(added, {ok:true,workspaceId:projectId,dir:project});
  const addedOther = {};
  await current.addDir({dir:other}, addedOther);
  assert.notEqual(addedOther.workspaceId, projectId);
  assert.deepEqual(current.dirs(), [project, other]);
  await current.renameDir({workspaceId:projectId, name:'Project label'}, {});
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  legacy.settings = { [project]: {readParentAgents:false} };
  fs.writeFileSync(file, JSON.stringify(legacy));

  const history = path.join(root, 'session-a.jsonl');
  fs.writeFileSync(history, JSON.stringify({type:'session',id:'session-a',cwd:project}) + '\n');
  fs.rmSync(link, {force:true});
  const restarted = start();
  const url = value => new URL('/?workspace=' + encodeURIComponent(value),'http://localhost');
  assert.equal(restarted.workspaceForRequest(url(projectId)), project);
  assert.throws(() => restarted.workspaceForRequest(url(project)), {status:404});
  assert.equal(restarted.labels()[project], 'Project label');
  assert.equal(restarted.readParentAgentsOverride(project), false);

  const index = createSessionIndex(root, null, {defaultWorkspace:project, resolveWorkspace:restarted.resolveDirectory});
  t.after(async () => {
    await index.close();
    fs.rmSync(root, {recursive:true, force:true});
  });
  const files = createSessionFiles({
    index, archive:{list:async()=>new Set()}, directory:root,
    managers:{open:(file, _dir, cwd)=>({file,getCwd:() => cwd,getSessionId:() => 'session-a'})},
  });
  const {application, shutdown} = createSessionRegistry({
    files, getCurrentCwd:restarted.defaultCwd, allowsWorkspace:restarted.allows,
    archived:async () => false, commandModels:{match:() => null},
    async buildSession(sessionManager) {
      assert.equal(sessionManager.file, history);
      return {sessionManager, sessionId:sessionManager.getSessionId(), subscribe:() => () => {}};
    },
  });
  t.after(shutdown);
  assert.equal((await index.list())[0].cwd, project);
  const latest = await files.recent(project, []);
  assert.deepEqual({file:latest.path, cwd:latest.cwd, id:latest.id}, {file:history,cwd:project,id:'session-a'});
  const visit = cwd => application.runRequest({method:'GET', cwd, requested:'session-a'}, () => {
    assert.equal(application.readRequestContext().cwd, project);
  });
  assert.equal(await visit(other), false);
  assert.equal(await visit(project), true);
  assert.equal(await visit(other), false);
});
