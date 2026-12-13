import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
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
  const source = manager.getSessionFile();
  await mkdir(sessions, {recursive:true});
  await writeFile(source, JSON.stringify(manager.getHeader()) + '\n', {flag:'wx', mode:0o600});
  const timestamp = Date.now();
  const message = {type:'message', id:'fixture-entry', parentId:null, timestamp:new Date(timestamp).toISOString(), message:{role:'user', content:'saved prompt', timestamp}};
  await appendFile(source, JSON.stringify(message) + '\n');
  const reopened = pi.SessionManager.open(source, sessions);
  assert.equal(reopened.getSessionId(), manager.getSessionId());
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
    await session.shutdownExtensions();
    const unsubscribe = session.subscribe(() => {});
    unsubscribe();
    session.setSessionName('adapter regression');
    assert.equal(storage.getSessionName(), 'adapter regression');
    assert.equal(session.extensionRunner, undefined);
    assert.equal(storage.buildSessionContext, undefined);
    assert.equal(runtime.hasConfiguredAuth, undefined);
  } finally { session.dispose(); }
});

test('Pi loads a user-supplied extension from agentDir without host coupling', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-extension-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extension = join(dir, 'demo.js');
  await writeFile(extension, `export default function (pi) {
    pi.registerTool({
      name: 'demo_ping',
      label: 'Demo Ping',
      description: 'Fixture extension tool',
      parameters: { type: 'object', properties: {} },
      async execute() { return { content: [{ type: 'text', text: 'pong' }] }; },
    });
  }\n`);
  const loader = createPiAdapter().createResourceLoader({ cwd: dir, agentDir: dir, additionalExtensionPaths: [extension] });
  await loader.reload();
  const { extensions, errors } = loader.getExtensions();
  assert.deepEqual(errors, []);
  assert.equal(extensions.length, 1);
  const tool = extensions[0].tools.get('demo_ping').definition;
  const result = await tool.execute('fixture', {}, undefined, undefined, {});
  assert.equal(result.content[0].text, 'pong');
});

test('model changes made by a Pi extension reach the Web session subscriber', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-extension-model-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const modelsPath = join(dir, 'models.json');
  const extension = join(dir, 'select.js');
  await writeFile(modelsPath, JSON.stringify({providers:{fixture:{
    api:'openai-completions', baseUrl:'http://127.0.0.1:5599/v1', apiKey:'fixture-key',
    models:[{id:'first'}, {id:'second'}],
  }}}));
  await writeFile(extension, `export default function (pi) {
    pi.registerCommand('select-fixture', {
      async handler(id, context) {
        await pi.setModel(context.modelRegistry.find('fixture', id))
      },
    })
  }`);
  const pi = createPiAdapter();
  const runtime = await pi.ModelRuntime.create({authPath:join(dir, 'auth.json'), modelsPath});
  const loader = pi.createResourceLoader({
    cwd:dir, agentDir:dir, resourcePolicy:{trust:true}, additionalExtensionPaths:[extension],
    beforeAgentStart:() => ({contextFiles:[]}),
  });
  await loader.reload();
  const {session} = await pi.createAgentSession({
    cwd:dir, modelRuntime:runtime, resourceLoader:loader, model:runtime.getModel('fixture', 'first'),
    sessionManager:pi.SessionManager.create(dir, join(dir, 'sessions')),
  });
  try {
    const changes = [];
    const unsubscribe = session.subscribe(event => {
      if (event.type === 'web_model_changed') changes.push(session.model.id);
    });
    assert.equal(await session.executeExtensionCommand('select-fixture', 'second'), true);
    assert.equal(session.model.id, 'second');
    assert.deepEqual(changes, ['second']);
    unsubscribe();
    await session.executeExtensionCommand('select-fixture', 'first');
    assert.equal(session.model.id, 'first');
    assert.deepEqual(changes, ['second']);
  } finally { session.dispose(); }
});

test('extension thinking changes are observed at startup and in an active Web subscription', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-extension-thinking-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const modelsPath = join(dir, 'models.json');
  await writeFile(modelsPath, JSON.stringify({providers:{fixture:{
    api:'openai-completions', baseUrl:'http://127.0.0.1:5599/v1', apiKey:'fixture-key',
    models:[{id:'think', reasoning:true}],
  }}}));
  const pi = createPiAdapter();
  const runtime = await pi.ModelRuntime.create({authPath:join(dir, 'auth.json'), modelsPath});
  const loader = pi.createResourceLoader({
    cwd:dir, agentDir:dir,
    extensionFactories:[extension => {
      extension.on('session_start', () => extension.setThinkingLevel('high'));
      extension.registerCommand('thinking-fixture', {
        description:'Set thinking level',
        handler:level => extension.setThinkingLevel(level),
      });
    }],
  });
  await loader.reload();
  const manager = pi.SessionManager.create(dir, join(dir, 'sessions'));
  const model = runtime.getModel('fixture', 'think');
  const {session} = await pi.createAgentSession({
    cwd:dir, modelRuntime:runtime, resourceLoader:loader, model, thinkingLevel:'off', sessionManager:manager,
  });
  try {
    assert.equal(session.thinkingLevel, 'high');
    assert.equal(pi.readDraftPreferences(manager).thinking, 'high');
    const changes = [];
    const unsubscribe = session.subscribe(event => {
      if (event.type === 'web_thinking_changed') changes.push(session.thinkingLevel);
    });
    session.setThinkingLevel('medium', {persist:false});
    assert.deepEqual(changes, []);
    assert.equal(await session.executeExtensionCommand('thinking-fixture', 'low'), true);
    assert.deepEqual(changes, ['low']);
    const preferences = pi.readDraftPreferences(manager);
    assert.equal(preferences.thinking, 'low');
    unsubscribe();

    const draft = pi.SessionManager.create(dir, join(dir, 'sessions'));
    pi.restoreDraftPreferences(draft, preferences);
    const restored = await pi.createAgentSession({cwd:dir, agentDir:dir, modelRuntime:runtime, model, sessionManager:draft});
    try { assert.equal(restored.session.thinkingLevel, 'low'); }
    finally { restored.session.dispose(); }
  } finally { session.dispose(); }
});

test('web command list includes web actions and omits terminal-only commands', () => {
  const commands = createSessionCommands({fallbackCwd:() => '/'}).commands(null);
  assert.equal(commands.find(command => command.name === 'model').argumentHint, '<provider/model>');
  assert.ok(commands.some(command => command.name === 'thinking'));
  assert.ok(!commands.some(command => ['quit', 'hotkeys', 'scoped-models', 'tree', 'compact', 'export'].includes(command.name)));
});

test('PiWeb shares Pi headless project trust and settings between resources and sessions', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-agent-config-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const agentDir = join(dir, 'agent');
  const agentSettingsFile = join(agentDir, 'settings.json');
  const project = join(dir, '.pi');
  await mkdir(agentDir);
  await mkdir(project);
  await writeFile(agentSettingsFile, JSON.stringify({ enableSkillCommands: false }));
  await writeFile(join(project, 'settings.json'), JSON.stringify({ enableSkillCommands: true }));

  const pi = createPiAdapter();
  const runtime = await pi.ModelRuntime.create({ authPath: join(agentDir, 'auth.json'), modelsPath: join(agentDir, 'models.json') });
  async function skillCommandsEnabled() {
    const loader = pi.createResourceLoader({ cwd: dir, agentDir });
    await loader.reload();
    const { session } = await pi.createAgentSession({
      cwd: dir, agentDir, modelRuntime: runtime, resourceLoader: loader,
      sessionManager: pi.SessionManager.create(dir, join(dir, 'sessions')),
    });
    try { return session.skillCommandsEnabled(); }
    finally { session.dispose(); }
  }
  assert.equal(await skillCommandsEnabled(), false);

  await writeFile(agentSettingsFile, JSON.stringify({ enableSkillCommands: false, defaultProjectTrust: 'always' }));
  assert.equal(await skillCommandsEnabled(), true);

  await writeFile(join(agentDir, 'trust.json'), JSON.stringify({ [dir]: false }));
  assert.equal(await skillCommandsEnabled(), false);
});

test('Pi credentials use auth.json before the key in models.json', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-credential-precedence-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const authPath = join(dir, 'auth.json');
  const modelsPath = join(dir, 'models.json');
  const modelConfig = { providers: { fixture: {
    api: 'openai-completions',
    baseUrl: 'http://127.0.0.1:5599/v1',
    apiKey: 'fixture-model-key',
    models: [{ id: 'fixture-model' }],
  } } };
  const pi = createPiAdapter();
  await writeFile(authPath, JSON.stringify({ fixture: { type:'api_key', key:'fixture-stored-key' } }));
  await writeFile(modelsPath, JSON.stringify(modelConfig));
  const runtime = await pi.ModelRuntime.create({ authPath, modelsPath });
  assert.equal(runtime.getProviderAuthStatus('fixture').source, 'stored');
  assert.equal((await runtime.listCredentials()).some(entry => entry.providerId === 'fixture'), true);

  await runtime.logout('fixture');
  assert.equal(runtime.getProviderAuthStatus('fixture').source, 'models_json_key');
  assert.equal((await runtime.listCredentials()).some(entry => entry.providerId === 'fixture'), false);
});
