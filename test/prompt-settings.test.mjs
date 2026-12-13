import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter } from '../core/pi-adapter.mjs';
import { createPromptLoader } from '../core/prompt-loader.mjs';
import { createPromptSettings } from '../features/settings/prompt-settings.mjs';

async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'piweb-prompt-settings-')));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const cwd = join(dir, 'project'), agentDir = join(dir, 'agent');
  await Promise.all([mkdir(cwd), mkdir(agentDir)]);
  const pi = createPiAdapter();
  const loader = createPromptLoader({...pi, getAgentDir:() => agentDir});
  return {
    cwd, agentDir, dir,
    settings:createPromptSettings({agentDir, context:cwd => loader.contextFiles(cwd)}),
  };
}

test('project editor follows Pi file priority, preserves file modes, and checks revisions', async t => {
  const {cwd, agentDir, dir, settings} = await fixture(t);
  const parent = join(dir, 'AGENTS.md'), global = join(agentDir, 'AGENTS.md');
  const claude = join(cwd, 'CLAUDE.md'), override = join(cwd, 'AGENTS.override.md');
  await Promise.all([
    writeFile(parent, 'parent'), writeFile(global, 'global'),
    writeFile(claude, 'existing', {mode:0o640}),
  ]);
  const original = settings.read(cwd);
  assert.equal(original.editPath, claude);
  assert.equal(original.content, 'existing');
  const sources = original.sources.filter(source => [parent, global, claude].includes(source.path));
  assert.deepEqual(sources, [
    {path:global, scope:'agent'}, {path:parent, scope:'parent'}, {path:claude, scope:'project'},
  ]);
  const mode = (await stat(claude)).mode;
  const result = settings.save(cwd, {action:'save', content:'updated', revision:original.revision});
  assert.equal(result.ok, true);
  assert.equal(await readFile(claude, 'utf8'), 'updated');
  if (process.platform !== 'win32') assert.equal((await stat(claude)).mode, mode);
  assert.throws(() => settings.save(cwd, {action:'save', content:'stale', revision:original.revision}), {status:409});
  await writeFile(override, 'Pi selects this first');
  assert.equal(settings.read(cwd).editPath, override);
  assert.throws(() => settings.save(cwd, {action:'save', content:'stale', revision:result.revision}), {status:409});
  assert.equal(await readFile(override, 'utf8'), 'Pi selects this first');
  assert.throws(() => settings.save(cwd, {action:'save', content:'outside', revision:result.revision, path:parent}), {status:400});
  assert.throws(() => settings.save(cwd, {action:'reset', revision:result.revision}), {status:400});
  assert.equal(await readFile(parent, 'utf8'), 'parent');
});

test('project editor creates AGENTS.md only when Pi has no local file', async t => {
  const {cwd, settings} = await fixture(t);
  const empty = settings.read(cwd);
  assert.equal(empty.editPath, join(cwd, 'AGENTS.md'));
  assert.equal(empty.exists, false);
  const created = settings.save(cwd, {action:'save', content:'new project instruction', revision:empty.revision});
  assert.equal(created.exists, true);
  assert.deepEqual(created.sources.at(-1), {path:empty.editPath, scope:'project'});
  assert.equal(await readFile(empty.editPath, 'utf8'), 'new project instruction');
});

test('project editor rejects an indirect file or directory', async t => {
  const {cwd, dir, settings} = await fixture(t);
  const initial = settings.read(cwd);
  const outside = join(dir, 'outside'), linkedProject = join(dir, 'linked');
  await mkdir(outside);
  await writeFile(join(outside, 'AGENTS.md'), 'outside content');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  await symlink(outside, linkedProject, type);
  assert.throws(() => settings.read(linkedProject), {status:404});
  await symlink(outside, initial.editPath, type);
  assert.throws(() => settings.read(cwd), {status:400});
  assert.throws(() => settings.save(cwd, {action:'save', content:'outside', revision:initial.revision}), {status:400});
  assert.equal(await readFile(join(outside, 'AGENTS.md'), 'utf8'), 'outside content');
});
