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
