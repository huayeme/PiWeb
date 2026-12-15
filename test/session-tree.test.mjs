import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {createPiAdapter} from '../core/pi-adapter.mjs';
import {createChatTasks} from '../features/chat/chat-tasks.mjs';
import {createSessionTree, previewBranch, projectSessionTree} from '../features/chat/session-tree.mjs';
import {createSessionRoutes} from '../features/chat/session-routes.mjs';

const image = {type:'image', data:'ZmFrZQ==', mimeType:'image/png'};
const message = (role, text, images = []) => ({role, content:[{type:'text', text}, ...images], timestamp:Date.now()});
const append = (manager, role, text, images) => manager.appendMessage(message(role, text, images));
const status = value => error => error.status === value;

function fixture({material = 'Question', images = [image], rejectPrompt = false} = {}) {
  const manager = SessionManager.inMemory();
  append(manager, 'user', 'Before');
  const prior = append(manager, 'assistant', 'Shared answer');
  const user = append(manager, 'user', material, images);
  const answer = append(manager, 'assistant', 'Original answer');
  let archived = false, selected = true;
  const events = [], launched = [], navigated = [];
  const finish = Promise.withResolvers();
  const settled = Promise.withResolvers();
  const emit = (_record, event) => {
    events.push(event);
    if (event.kind === 'done') settled.resolve();
  };
  const tasks = createChatTasks({publish:emit});
  const record = tasks.attach({session:{sessionManager:manager, sessionId:manager.getSessionId(), model:{id:'fixture'},
    selectPromptBranch(id) {
      navigated.push(id);
      if (id === null) manager.resetLeaf();
      else manager.branch(id);
      manager.appendCustomEntry('fixture-navigation', {});
    },
    async navigateTree(id) {
      navigated.push(id);
      const entry = manager.getEntry(id);
      const leaf = entry.message?.role === 'user' ? entry.parentId : id;
      if (leaf === null) manager.resetLeaf();
      else manager.branch(leaf);
      manager.appendCustomEntry('fixture-navigation', {});
      return {cancelled:false};
    },
    async prompt(text, options) {
      launched.push({text, options});
      if (rejectPrompt) throw new Error('Rejected before accepting the edited message');
      options.preflightResult('started');
      const id = append(manager, 'user', text, options.images);
      routes.userPersisted(record, manager.getEntry(id));
      await finish.promise;
      append(manager, 'assistant', 'Fresh answer');
    },
  }});
  const host = {assertLive:value => assert.equal(value, record), isSelected:() => selected};
  const archive = async () => archived;
  const tree = createSessionTree({tasks, host, archived:archive, emit});
  const routes = createSessionRoutes({tasks, host, tree, archived:archive, emit});
  const body = (entryId = answer) => ({sessionId:record.session.sessionId, leafId:manager.getLeafId(), entryId, requestId:'retry-request-fixture'});
  const retry = (input = body(), ack = () => {}) => routes.send(record, async () => input, 'panel', ack, {retry:true});
  const prompt = (input, ack = () => {}) => routes.send(record, async () => ({sessionId:record.session.sessionId,
    serverEpoch:'fixture-epoch', requestId:'branch-prompt-fixture', ...input}), 'panel', ack);
  const navigate = (input = body()) => tree.navigate(record, async () => input);
  return {prior, answer, user, manager, tasks, tree, record, body, retry, prompt, navigate, launched, navigated,
    events, finish, settled, archive:() => { archived = true; }, unselect:() => { selected = false; }};
}

test('one request regenerates on a new path with an ordinary run and preserves the original reply', async () => {
  const f = fixture();
  const input = f.body();
  let admission;
  await f.retry(input, ack => { admission = ack; });
  await f.retry(input); // The same receipt wins even after this request moved the leaf.
  assert.equal(admission.status, 'received');
  assert.deepEqual(f.navigated, [f.prior]);
  assert.equal(f.launched.length, 1);
  assert.equal(f.launched[0].text, 'Question');
  assert.deepEqual(f.launched[0].options.images, [image]);
  assert.equal(f.launched[0].options.expandPromptTemplates, undefined);
  assert.ok(f.record.runId);
  assert.ok(f.events.findIndex(event => event.kind === 'reset') < f.events.findIndex(event => event.kind === 'user'));
  const tree = await f.tree.read(f.record, f.record.session.sessionId);
  assert.equal(tree.busy, true);
  assert.equal(previewBranch(f.manager, f.answer).at(-1).message.content[0].text, 'Original answer');
  assert.ok(!f.manager.getBranch().some(entry => entry.id === f.answer));
  await assert.rejects(f.navigate(f.body(f.answer)), status(409));
  f.finish.resolve();
  await f.settled.promise;
  assert.equal(f.manager.getBranch().at(-1).message.content[0].text, 'Fresh answer');
  await f.navigate(f.body(f.answer));
  assert.equal(projectSessionTree(f.manager).currentId, f.answer);
  assert.ok(projectSessionTree(f.manager).nodes.some(node => node.text === 'Fresh answer' && !node.active));
});

test('tree previews are read-only, with archived, stale and cross-selection writes rejected', async () => {
  const f = fixture();
  const initial = f.body();
  const read = await f.tree.read(f.record, initial.sessionId);
  assert.equal(read.currentId, f.answer);
  assert.ok(read.nodes.every(node => node.active && node.role !== 'custom'));
  assert.equal(read.nodes.find(node => node.id === f.answer).parent, f.user);
  const selected = await f.navigate(f.body(f.user));
  assert.deepEqual(selected.draft, {text:'Question', images:[image]});
  assert.equal(projectSessionTree(f.manager).currentId, f.prior);
  await assert.rejects(f.navigate(initial), status(409));
  f.archive();
  assert.equal((await f.tree.read(f.record, initial.sessionId)).archived, true);
  assert.equal(previewBranch(f.manager, f.answer).at(-1).message.content[0].text, 'Original answer');
  await assert.rejects(f.navigate(f.body()), status(403));
  await assert.rejects(f.retry(f.body()), status(403));
  f.unselect();
  await assert.rejects(f.navigate(f.body()), status(409));
  await assert.rejects(f.tree.read(f.record, 'wrong-session'), status(409));
  assert.equal(f.launched.length, 0);
});

test('regeneration directly submits saved file references and images from a transcript without receipts', async () => {
  const material = 'Review this\nC:\\PiWeb\\file.txt';
  const f = fixture({material});
  await f.retry();
  assert.equal(f.launched[0].text, material);
  assert.deepEqual(f.launched[0].options.images, [image]);
  f.finish.resolve();
  await f.settled.promise;
});

test('sending from a read-only preview targets its exact leaf and rejects a stale path', async () => {
  const f = fixture();
  f.manager.branch(f.prior);
  const other = append(f.manager, 'assistant', 'Other answer');
  assert.equal(previewBranch(f.manager, f.user).at(-1).id, f.answer);
  assert.equal(f.manager.getLeafId(), other);
  await assert.rejects(f.prompt({branchLeafId:f.user, message:'Do not send'}), status(409));
  assert.equal(f.manager.getLeafId(), other);
  await f.prompt({branchLeafId:f.answer, message:'Continue the old answer'});
  assert.deepEqual(f.navigated, [f.answer]);
  assert.ok(f.manager.getBranch().some(entry => entry.id === f.answer));
  assert.ok(!f.manager.getBranch().some(entry => entry.id === other));
  f.finish.resolve();
  await f.settled.promise;
});

test('editing a historical question keeps its original path within the same session', async () => {
  const f = fixture();
  const sessionId = f.manager.getSessionId();
  await assert.rejects(f.prompt({editEntryId:f.answer, message:'This targets an answer'}), status(404));
  await f.prompt({editEntryId:f.user, message:'Revised question', images:[image]});
  assert.deepEqual(f.navigated, [f.prior]);
  assert.equal(f.launched[0].text, 'Revised question');
  assert.deepEqual(f.launched[0].options.images, [image]);
  f.finish.resolve();
  await f.settled.promise;
  assert.equal(f.manager.getSessionId(), sessionId);
  assert.equal(previewBranch(f.manager, f.answer).at(-2).message.content[0].text, 'Question');
  assert.equal(f.manager.getBranch().findLast(entry => entry.message?.role === 'user').message.content[0].text, 'Revised question');
});

test('a rejected edit keeps the original path active and leaves the edited question unsent', async () => {
  const f = fixture({rejectPrompt:true});
  await f.prompt({editEntryId:f.user, message:'Rejected edit'});
  await new Promise(setImmediate);
  assert.equal(projectSessionTree(f.manager).currentId, f.answer);
  assert.equal(f.manager.getEntries().filter(entry => entry.message?.role === 'user').length, 2);
  assert.equal(f.events.some(event => event.kind === 'error' && event.message.includes('Rejected before')), true);
});

test('native navigation persists the selected leaf and keeps the model and thinking level on reopen', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-session-tree-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const directory = join(dir, 'sessions');
  const native = SessionManager.create(dir, directory);
  native.appendModelChange('fixture', 'first');
  native.appendThinkingLevelChange('low');
  const question = append(native, 'user', 'Original question');
  const first = append(native, 'assistant', 'Original answer');
  append(native, 'user', 'Later question');
  const later = append(native, 'assistant', 'Later answer');
  const file = native.getSessionFile();
  const pi = createPiAdapter();
  const modelsPath = join(dir, 'models.json');
  await writeFile(modelsPath, JSON.stringify({providers:{fixture:{api:'openai-completions', baseUrl:'http://127.0.0.1:5599/v1',
    apiKey:'fixture-key', models:[{id:'first', reasoning:true}, {id:'second', reasoning:true}]}}}));
  const modelRuntime = await pi.ModelRuntime.create({authPath:join(dir, 'auth.json'), modelsPath});
  const resourceLoader = pi.createResourceLoader({cwd:dir, agentDir:dir, extensionFactories:[extension => {
    extension.on('session_before_tree', () => ({label:'Navigation fixture'}));
  }]});
  await resourceLoader.reload();
  const open = () => pi.createAgentSession({cwd:dir, agentDir:dir, modelRuntime, resourceLoader,
    sessionManager:pi.SessionManager.open(file, directory)});

  const {session} = await open();
  try {
    await session.setModel(modelRuntime.getModel('fixture', 'second'));
    session.setThinkingLevel('high');
    assert.equal((await session.navigateTree(first)).cancelled, false);
    const branch = session.sessionManager.getBranch();
    assert.equal(branch.findLast(entry => entry.type === 'label')?.label, 'Navigation fixture');
    assert.equal(projectSessionTree(session.sessionManager).currentId, first);
    assert.equal(session.model.id, 'second');
    assert.equal(session.thinkingLevel, 'high');
    const tools = session.getEffectiveToolNames();
    session.selectPromptBranch(question);
    assert.equal(projectSessionTree(session.sessionManager).currentId, question);
    assert.equal(session.model.id, 'second');
    assert.equal(session.thinkingLevel, 'high');
    assert.deepEqual(session.getEffectiveToolNames(), tools);
    assert.equal((await session.navigateTree(first)).cancelled, false);
  } finally { session.dispose(); }
  const {session:reopened} = await open();
  try {
    assert.equal(projectSessionTree(reopened.sessionManager).currentId, first);
    assert.equal(reopened.model.id, 'second');
    assert.equal(reopened.thinkingLevel, 'high');
    assert.equal((await reopened.navigateTree(later)).cancelled, false);
    assert.equal(projectSessionTree(reopened.sessionManager).currentId, later);
    assert.equal(reopened.sessionManager.getBranch().filter(entry => entry.type === 'message').at(-1).id, later);
  } finally { reopened.dispose(); }
});
