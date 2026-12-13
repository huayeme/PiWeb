import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPiResources } from '../features/workspace/pi-resources.mjs';

test('project package removal stays in the owning workspace and holds its maintenance lock', async ctx => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'piweb-resource-scope-'));
  ctx.after(() => rm(root, {recursive:true, force:true}));
  const calls = [];
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const resources = createPiResources({
    file:path.join(root,'policy.json'), agentDir:path.join(root,'agent'), workspaceId:cwd => cwd,
    changed:cwd => calls.push({changed:cwd}), busy:() => false,
    pi: {
      projectTrust:() => true, resourceReport:() => null,
      settingsLayers:() => ({effective:{}, project:{}, user:{}}),
      listResourceInventory:async () => ({
        resources:[], packages:[{source:'npm:shared',scope:'user'},{source:'npm:project',scope:'project'}],
      }),
      async removeConfiguredPackage(input) {
        calls.push(input);
        started.resolve();
        await release.promise;
      },
    },
  });
  await assert.rejects(resources.save('A', false, {action:'remove-package', source:'npm:shared'}), {status:409});
  const removing = resources.save('A', false, {action:'remove-package', source:'npm:project'});
  await started.promise;
  assert.equal(resources.blocks('A'), true);
  assert.equal(resources.blocks('B'), false);
  assert.equal(calls[0].global, false);
  assert.equal(calls[0].cwd, 'A');
  release.resolve();
  await removing;
  assert.equal(resources.blocks('A'), false);
  assert.deepEqual(calls[1], {changed:'A'});
});
