import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPiResources } from '../features/workspace/pi-resources.mjs';

test('workspace trust changes preserve existing resource choices and cannot edit packages', async ctx => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'piweb-resource-scope-'));
  ctx.after(() => rm(root, {recursive:true, force:true}));
  const file = path.join(root, 'policy.json');
  const initial = {
    global: {extensions: {demo:false}},
    workspaces: {A: {skills: {one:false}}, B: {trust:true}},
  };
  await writeFile(file, JSON.stringify(initial));
  const changes = [];
  const resources = createPiResources({
    file, workspaceId:cwd => cwd,
    changed:cwd => changes.push(cwd), busy:cwd => cwd === 'B',
    settings:null,
    pi:{projectTrust:() => false, resourceReport:() => null},
  });
  assert.equal(resources.trust('A').trusted, false);
  assert.throws(() => resources.saveTrust('B', {action:'trust', value:false}), {status:409});
  for (const action of ['remove-package', 'enable', 'delete']) {
    assert.throws(() => resources.saveTrust('A', {action, value:true}), {status:400});
  }
  resources.saveTrust('A', {action:'trust', value:true});
  assert.deepEqual(resources.policy('A'), {trust:true, extensions:{demo:false}, skills:{one:false}});
  resources.saveTrust('A', {action:'trust', value:null});
  assert.deepEqual(changes, ['A','A']);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), initial);
});

test('agent resource settings match inventory and update the existing owner only', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'piweb-agent-settings-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const file = path.join(root, 'policy.json');
  const extension = path.join(root, 'user.ts');
  const skill = path.join(root, 'user-skill');
  const project = path.join(root, 'project.ts');
  const records = [
    {kind:'extensions',path:extension,name:'User extension',scope:'user',enabled:true},
    {kind:'skills',path:skill,name:'User skill',scope:'user',enabled:true},
    {kind:'extensions',path:project,name:'Project extension',scope:'project',enabled:true},
  ];
  const initial = {
    global:{extensions:{[extension]:true}},
    workspaces:{A:{trust:true, extensions:{[extension]:false}}, B:{trust:false}},
  };
  await writeFile(file, JSON.stringify(initial));
  const changes = [], scans = [];
  const report = {trusted:true, resources:[
    {kind:'skills',path:path.join(skill,'SKILL.md'),filePath:path.join(skill,'SKILL.md')},
    {kind:'skills',path:project,filePath:project},
  ]};
  const reports = new Map([['A',report],['B',report]]);
  const resources = createPiResources({
    file, workspaceId:cwd => cwd === 'A' || cwd === 'B' ? cwd : undefined,
    settings:{viewTools:() => []},
    changed:cwd => {
      changes.push(cwd);
      if (cwd === undefined) reports.clear();
      else reports.delete(cwd);
    },
    busy:cwd => cwd === 'B',
    pi:{
      projectTrust:() => false,
      resourceReport:cwd => reports.get(cwd),
      async listResourceInventory({cwd,trusted}) { scans.push({cwd,trusted}); return {resources:records}; },
    },
  });
  const a = await resources.listAgent('A');
  const b = await resources.listAgent('B');
  assert.deepEqual(scans, [{cwd:'A',trusted:true}, {cwd:'B',trusted:false}]);
  assert.deepEqual(a.extensions.map(row => [row.enabled,row.loaded,row.overrideScope]), [[false,false,'project'],[true,false,undefined]]);
  assert.equal(a.skills[0].loaded, true);
  assert.equal(b.extensions.length, 1);
  assert.equal(b.extensions[0].enabled, true);
  assert.equal(b.skills[0].loaded, null);
  const projectToggle = {kind:'extensions',path:project,scope:'project',enabled:false};
  await assert.rejects(resources.saveAgent('B', projectToggle), {status:404});
  await assert.rejects(resources.saveAgent('A', {...projectToggle,scope:'user'}), {status:404});
  await assert.rejects(resources.saveAgent('A', {...projectToggle,path:path.join(root, 'outside.ts')}), {status:404});
  const [updated] = await Promise.all([
    resources.saveAgent('A', {kind:'extensions',path:extension,scope:'user',enabled:true}),
    resources.saveAgent('A', projectToggle),
    resources.saveAgent('A', {kind:'skills',path:skill,scope:'user',enabled:false}),
  ]);
  assert.equal(updated.extensions[0].overrideScope, 'project');
  assert.equal(updated.skills[0].loaded, null);
  assert.deepEqual(changes, ['A','A',undefined]);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
    global:{extensions:{[extension]:true}, skills:{[skill]:false}},
    workspaces:{A:{trust:true, extensions:{[extension]:true,[project]:false}}, B:{trust:false}},
  });
});

test('agent settings recheck trust, tab scope, and busy state after inventory reads', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'piweb-agent-race-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const file = path.join(root, 'policy.json');
  const project = path.join(root, 'extension.ts');
  let trusted = true, blocked = false, bound = true;
  let gate = Promise.withResolvers();
  const resources = createPiResources({
    file, workspaceId:cwd => cwd, changed:() => {}, busy:() => blocked,
    settings:{viewTools:() => []},
    pi:{
      projectTrust:() => trusted,
      resourceReport:() => null,
      async listResourceInventory() {
        await gate.promise;
        return {resources:[{kind:'extensions',path:project,scope:'project',enabled:true}]};
      },
    },
  });
  const toggle = {kind:'extensions',path:project,scope:'project',enabled:false};
  const reading = resources.listAgent('A');
  trusted = false;
  gate.resolve();
  assert.deepEqual((await reading).extensions, []);
  trusted = true;
  gate = Promise.withResolvers();
  const writing = resources.saveAgent('A', toggle);
  blocked = true;
  gate.resolve();
  await assert.rejects(writing, {status:409});
  blocked = false;
  gate = Promise.withResolvers();
  const switching = resources.saveAgent('A', toggle, () => {
    if (!bound) throw Object.assign(new Error('tab moved'), {status:409});
  });
  bound = false;
  gate.resolve();
  await assert.rejects(switching, /tab moved/);
  await assert.rejects(readFile(file), {code:'ENOENT'});
});
