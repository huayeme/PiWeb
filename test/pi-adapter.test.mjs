import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPiAdapter } from '../core/pi-adapter.mjs';
import { createSessionCommands } from '../features/chat/session-commands.mjs';

test('Pi adapter preserves custom session storage and resolves model references', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-adapter-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const pi = createPiAdapter();
  const sessions = join(dir, 'sessions');
  const manager = pi.SessionManager.create(dir, sessions);
  assert.equal(manager.getSessionDir(), sessions);
  assert.equal(manager.getCwd(), dir);
  const model = {provider:'test-provider', id:'test-model'};
  assert.equal(await pi.findExactModelReferenceMatch('test-provider/test-model', [model]), model);
  assert.equal(await pi.findExactModelReferenceMatch('missing', [model]), undefined);
});

test('Pi loads the bundled schedule extension through a deployment-style symlink', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-extension-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const extension = join(dir, 'schedule.js');
  await symlink(fileURLToPath(new URL('../agent/extensions/schedule/index.js', import.meta.url)), extension);
  const loader = createPiAdapter().createResourceLoader({cwd:dir, agentDir:dir, additionalExtensionPaths:[extension]});
  await loader.reload();
  const {extensions, errors} = loader.getExtensions();
  assert.deepEqual(errors, []);
  assert.equal(extensions.length, 1);
});

test('web command list includes web actions and omits terminal-only commands', () => {
  const commands = createSessionCommands({fallbackCwd:() => '/'}).commands(null);
  assert.equal(commands.find(command => command.name === 'model').argumentHint, '<provider/model>');
  assert.ok(commands.some(command => command.name === 'compact'));
  assert.ok(!commands.some(command => ['quit', 'hotkeys', 'scoped-models'].includes(command.name)));
});
