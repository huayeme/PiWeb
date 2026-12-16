import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPiAdapter} from '../core/pi-adapter.mjs';
import {createPromptLoader} from '../core/prompt-loader.mjs';
import {createPromptSettings} from '../features/settings/prompt-settings.mjs';

async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'piweb-prompt-settings-')));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const cwd = join(dir, 'project'), other = join(dir, 'other'), agentDir = join(dir, 'agent');
  await Promise.all([mkdir(join(cwd, '.pi'), {recursive:true}), mkdir(other), mkdir(agentDir)]);
  const pi = createPiAdapter();
  const loader = createPromptLoader({...pi, getAgentDir:() => agentDir});
  let trusted = true;
  const settings = createPromptSettings({
    file:join(dir, 'config', 'prompts.json'), agentDir,
    workspaceId:workspace => new Map([[cwd, 'project'], [other, 'other']]).get(workspace),
    nativeSources:workspace => ({global:pi.promptSources(workspace, agentDir, false),
      effective:pi.promptSources(workspace, agentDir, trusted), context:loader.contextFiles(workspace), readParentAgents:false}),
    renderSystemPreview:(workspace, prompt) => pi.renderSystemPrompt(workspace, agentDir, trusted, prompt),
  });
  return {cwd, other, agentDir, dir, settings, setTrusted:value => { trusted = value; }};
}

test('system and project prompts preserve native files and compose enabled sources in Pi order', async t => {
  const {cwd, agentDir, other, dir, settings, setTrusted} = await fixture(t);
  const global = join(agentDir, 'SYSTEM.md');
  const nativeProject = join(cwd, '.pi', 'SYSTEM.md');
  const parent = join(dir, 'AGENTS.md');
  const local = join(cwd, 'AGENTS.override.md');
  await Promise.all([
    writeFile(global, 'global base'), writeFile(nativeProject, 'trusted project base'),
    writeFile(parent, 'parent instructions'), writeFile(local, 'project instructions'),
    writeFile(join(cwd, 'CLAUDE.md'), 'unused local candidate'),
  ]);
  const system = settings.system.read(cwd);
  assert.equal(system.exists, false);
  assert.equal(system.sources.find(source => source.path === global).enabled, false);
  const project = settings.project.read(cwd);
  assert.equal(project.sources.find(source => source.path === parent).enabled, false);
  assert.ok(project.sources.some(source => source.path === local));
  assert.ok(!project.sources.some(source => source.path.endsWith('CLAUDE.md')));
  const savedSystem = settings.system.save(cwd, {action:'save', revision:system.revision,
    content:'PiWeb global', selections:[{path:global, enabled:true}]});
  settings.project.save(cwd, {action:'save', revision:project.revision, content:'PiWeb project', enabled:false,
    append:'project addition', selections:[{path:parent, enabled:true}, {path:local, enabled:false}]});
  const run = settings.resolve(cwd, 'role addition');
  assert.equal(run.customPrompt, 'trusted project base');
  assert.equal(run.appendSystemPrompt, 'global base\n\nPiWeb global\n\nproject addition\n\nrole addition');
  assert.ok(run.contextFiles.some(source => source.path === parent));
  assert.ok(!run.contextFiles.some(source => source.path === local));
  assert.equal(settings.resolve(other).appendSystemPrompt, 'PiWeb global');
  setTrusted(false);
  assert.equal(settings.resolve(cwd).customPrompt, 'global base');
  assert.ok(!settings.project.read(cwd).sources.some(source => source.path === nativeProject));
  assert.equal(settings.system.save(cwd, {action:'reset', revision:savedSystem.revision}).exists, false);
  assert.equal(await readFile(global, 'utf8'), 'global base');
  assert.equal(await readFile(nativeProject, 'utf8'), 'trusted project base');
});

test('preview is read-only, project writes are scoped, and reset leaves the native files alone', async t => {
  const {cwd, other, settings} = await fixture(t);
  const original = settings.project.read(cwd);
  const preview = settings.project.save(cwd, {action:'preview', revision:original.revision, content:'draft'}, 'role');
  assert.deepEqual(preview.preview.append.map(part => part.content), ['draft', 'role']);
  assert.equal(settings.project.read(cwd).revision, original.revision);
  const system = settings.system.read(cwd);
  const systemPreview = settings.system.save(cwd, {action:'preview', revision:system.revision, content:'System draft'});
  assert.match(systemPreview.preview.text, /You are a coding assistant running inside pi/);
  assert.match(systemPreview.preview.text, /<addendum>\nSystem draft\n<\/addendum>/);
  assert.equal(settings.system.read(cwd).revision, system.revision);
  assert.throws(() => settings.project.save(cwd, {action:'save', revision:original.revision, content:'other',
    selections:[{path:join(other, 'AGENTS.md'), enabled:true}]}), {status:400});
  const saved = settings.project.save(cwd, {action:'save', revision:original.revision, content:'saved'});
  assert.equal(saved.content, 'saved');
  await assert.rejects(readFile(join(cwd, 'AGENTS.md'), 'utf8'), {code:'ENOENT'});
  assert.throws(() => settings.project.save(cwd, {action:'reset', revision:original.revision}), {status:409});
  assert.throws(() => settings.project.read(join(cwd, 'unregistered')), {status:404});
  assert.equal(settings.project.save(cwd, {action:'reset', revision:saved.revision}).exists, false);
  assert.equal(settings.project.read(other).content, '');
});
