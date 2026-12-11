import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPiAdapter } from '../core/pi-adapter.mjs';
import { closeIdleSessionBrowsers, sessionBrowserBusy } from '../core/browser-lifecycle.mjs';
import { createSavedChat } from '../features/chat/new-chat.mjs';
import { createSessionCommands } from '../features/chat/session-commands.mjs';

test('Pi adapter preserves custom session storage and resolves model references', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-adapter-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const pi = createPiAdapter();
  const sessions = join(dir, 'sessions');
  const manager = pi.SessionManager.create(dir, sessions);
  assert.equal(manager.getSessionDir(), sessions);
  assert.equal(manager.getCwd(), dir);
  const saved = createSavedChat(pi.SessionManager, dir, sessions);
  const source = saved.getSessionFile();
  const timestamp = Date.now();
  const message = {type:'message', id:'fixture-entry', parentId:null, timestamp:new Date(timestamp).toISOString(), message:{role:'user', content:'saved prompt', timestamp}};
  await appendFile(source, JSON.stringify(message) + '\n');
  const reopened = pi.SessionManager.open(source, sessions);
  assert.equal(reopened.getSessionId(), saved.getSessionId());
  const entry = reopened.appendCustomEntry('test', {value:'persisted'});
  const fork = reopened.createBranchedSession(entry);
  assert.notEqual(fork, source);
  assert.equal(dirname(fork), sessions);
  assert.equal(pi.SessionManager.open(fork, sessions).getBranch().at(-1).data.value, 'persisted');
  const model = {provider:'test-provider', id:'test-model'};
  assert.equal(await pi.findExactModelReferenceMatch('test-provider/test-model', [model]), model);
  assert.equal(await pi.findExactModelReferenceMatch('missing', [model]), undefined);
});

test('session, storage and model runtime interoperate without exposing SDK instances', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-session-port-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const pi = createPiAdapter();
  const storage = pi.SessionManager.create(dir, join(dir, 'sessions'));
  const runtime = await pi.ModelRuntime.create({authPath:join(dir, 'auth.json'), modelsPath:join(dir, 'models.json')});
  const loader = pi.createResourceLoader({cwd:dir, agentDir:dir});
  await loader.reload();
  const {session} = await pi.createAgentSession({cwd:dir, agentDir:dir, sessionManager:storage, modelRuntime:runtime, resourceLoader:loader});
  try {
    assert.equal(session.sessionManager, storage);
    assert.equal(session.modelRuntime, runtime);
    assert.equal(session.sessionId, storage.getSessionId());
    assert.equal(session.isIdle, true);
    assert.equal(session.browserBusy, false);
    await session.closeIdleBrowser();
    const unsubscribe = session.subscribe(() => {});
    unsubscribe();
    session.setSessionName('adapter regression');
    assert.equal(storage.getSessionName(), 'adapter regression');
    assert.equal(session.extensionRunner, undefined);
    assert.equal(storage.buildSessionContext, undefined);
    assert.equal(runtime.hasConfiguredAuth, undefined);
  } finally { session.dispose(); }
});

async function linkExtension(target, dest, t) {
  try { await symlink(target, dest); }
  catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') {
      t.skip('Windows file symlinks require Developer Mode or elevated privileges');
      return false;
    }
    throw error;
  }
  return true;
}

test('Pi loads the bundled schedule extension through a deployment-style symlink', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-extension-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const extension = join(dir, 'schedule.js');
  if (!await linkExtension(fileURLToPath(new URL('../agent/extensions/schedule/index.js', import.meta.url)), extension, t)) return;
  const loader = createPiAdapter().createResourceLoader({cwd:dir, agentDir:dir, additionalExtensionPaths:[extension]});
  await loader.reload();
  const {extensions, errors} = loader.getExtensions();
  assert.deepEqual(errors, []);
  assert.equal(extensions.length, 1);
});

test('the deployed browser extension shares its resource registry with the web process', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-browser-extension-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const extension = join(dir, 'browser.js');
  if (!await linkExtension(fileURLToPath(new URL('../agent/extensions/browser/index.js', import.meta.url)), extension, t)) return;
  const loader = createPiAdapter().createResourceLoader({cwd:dir, agentDir:dir, additionalExtensionPaths:[extension]});
  await loader.reload();
  const {extensions, errors} = loader.getExtensions();
  assert.deepEqual(errors, []);
  const browser = extensions[0].tools.get('browser').definition;
  const manager = {};
  // The tabs action exercises the real extension loader without starting Chromium.
  const pending = browser.execute('fixture', {action:'tabs'}, undefined, undefined, {sessionManager:manager});
  assert.equal(sessionBrowserBusy(manager), true);
  await pending;
  assert.equal(sessionBrowserBusy(manager), false);
  await closeIdleSessionBrowsers(manager);
});

test('web command list includes web actions and omits terminal-only commands', () => {
  const commands = createSessionCommands({fallbackCwd:() => '/'}).commands(null);
  assert.equal(commands.find(command => command.name === 'model').argumentHint, '<provider/model>');
  assert.ok(commands.some(command => command.name === 'compact'));
  assert.ok(!commands.some(command => ['quit', 'hotkeys', 'scoped-models'].includes(command.name)));
});
