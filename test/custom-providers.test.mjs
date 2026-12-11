import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCustomProviders } from '../features/settings/custom-providers.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-custom-models-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = join(dir, 'models.json');
  return {file, store:createCustomProviders(file)};
}
const input = {name:'Local models', api:'openai-completions', baseUrl:'http://127.0.0.1:1234/v1/',
  apiKey:'!literal$secret', models:[{id:'org/model',name:'Local model'}]};

test('custom provider saves preserve existing entries and do not return keys', t => {
  const {file, store} = fixture(t);
  const existing = {providers:{manual:{apiKey:'from-config', models:[{id:'manual-model'}]}}};
  writeFileSync(file, JSON.stringify(existing));
  const {id, providers:[provider]} = store.save(input);
  assert.equal(provider.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(provider.hasKey, true);
  assert.equal('apiKey' in provider, false);
  assert.equal(JSON.stringify(store.list()).includes('secret'), false);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const add = {...provider, models:[...provider.models, {id:'second'}]};
  assert.equal(store.save(add).id, id);
  assert.throws(() => store.save(add), {status:409});
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.providers.manual, existing.providers.manual);
  assert.equal(saved.providers[id].apiKey, '$!literal$$secret');
  assert.deepEqual(saved.providers[id].models, [{id:'org/model',name:'Local model'},{id:'second'}]);
});

test('custom provider validation leaves existing configuration untouched', t => {
  const {file, store} = fixture(t);
  const {providers:[provider]} = store.save(input);
  const original = readFileSync(file, 'utf8');
  assert.throws(() => store.save({...provider, baseUrl:'https://another.example/v1'}), {field:'apiKey'});
  assert.throws(() => store.save({...input, baseUrl:'file:///tmp/example'}), {field:'baseUrl'});
  assert.throws(() => store.save({...input, baseUrl:'https://user:pass@example.com/v1'}), {field:'baseUrl'});
  assert.throws(() => store.save({...input, models:[input.models[0], input.models[0]]}), {field:'modelId-1'});
  assert.throws(() => store.save({...provider, models:[]}), {field:'models'});
  assert.equal(readFileSync(file, 'utf8'), original);
  writeFileSync(file, '{broken');
  assert.throws(() => store.save(input), {status:409});
  assert.equal(readFileSync(file, 'utf8'), '{broken');
});

test('custom provider model capabilities persist, clear, validate, and match Pi schema', async t => {
  const {file, store} = fixture(t);
  const {id, providers:[provider]} = store.save({
    ...input,
    models: [{
      id: 'vision-reasoner',
      name: 'Vision Reasoner',
      input: ['text', 'image'],
      reasoning: true,
      contextWindow: 200000,
      maxTokens: 32768,
    }],
  });
  assert.deepEqual(provider.models, [{
    id: 'vision-reasoner',
    name: 'Vision Reasoner',
    input: ['text', 'image'],
    reasoning: true,
    contextWindow: 200000,
    maxTokens: 32768,
  }]);

  // Verify the written models.json loads cleanly through Pi's ModelRuntime with full capabilities.
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const rt = await ModelRuntime.create({ modelsPath: file, authPath: join(file, '..', 'auth.json') });
  const piModel = rt.getModel(id, 'vision-reasoner');
  assert.ok(piModel);
  assert.deepEqual(piModel.input, ['text', 'image']);
  assert.equal(piModel.reasoning, true);
  assert.equal(piModel.contextWindow, 200000);
  assert.equal(piModel.maxTokens, 32768);

  // Validation rejects unsupported modalities, non-boolean reasoning, and non-positive token limits.
  assert.throws(() => store.save({...provider, models:[{id:'vision-reasoner', input:['text', 'pdf']}]}), {field:'modelInput-0'});
  assert.throws(() => store.save({...provider, models:[{id:'vision-reasoner', input:['image']}]}), {field:'modelInput-0'});
  assert.throws(() => store.save({...provider, models:[{id:'vision-reasoner', reasoning:'yes'}]}), {field:'modelReasoning-0'});
  assert.throws(() => store.save({...provider, models:[{id:'vision-reasoner', contextWindow:0}]}), {field:'modelContextWindow-0'});
  assert.throws(() => store.save({...provider, models:[{id:'vision-reasoner', maxTokens:-10}]}), {field:'modelMaxTokens-0'});
  assert.throws(() => store.save({...provider, models:[{id:'vision-reasoner', maxTokens:'abc'}]}), {field:'modelMaxTokens-0'});

  // Toggling capabilities off and clearing limits removes them from models.json cleanly.
  const {providers:[updated]} = store.save({
    ...provider,
    models: [{
      id: 'vision-reasoner',
      name: 'Vision Reasoner',
      input: ['text'],
      reasoning: false,
      contextWindow: null,
      maxTokens: '',
    }],
  });
  assert.deepEqual(updated.models, [{
    id: 'vision-reasoner',
    name: 'Vision Reasoner',
    input: ['text'],
    reasoning: false,
  }]);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.providers[id].models, [{id:'vision-reasoner', name:'Vision Reasoner'}]);
});

test('custom provider models and providers can be removed safely with revision checks', t => {
  const {file, store} = fixture(t);
  const manual = {apiKey:'from-config', models:[{id:'manual-model'}]};
  writeFileSync(file, JSON.stringify({providers:{manual}}));
  const created = store.save({...input, models:[{id:'first'}, {id:'second'}]});
  const provider = created.providers[0];

  // Removing a saved model leaves the remaining model intact.
  const trimmed = store.save({...provider, models:[{id:'second'}]});
  assert.deepEqual(trimmed.providers[0].models.map(m => m.id), ['second']);

  // Deleting with a stale revision or non-managed id is rejected.
  assert.throws(() => store.remove({id:provider.id, revision:provider.revision}), {status:409});
  assert.throws(() => store.remove({id:'manual', revision:'any'}), {status:404});

  // Deleting with the current revision removes only the managed provider.
  const latest = trimmed.providers[0];
  const removed = store.remove({id:latest.id, revision:latest.revision});
  assert.deepEqual(removed.providers, []);
  assert.equal(removed.deleted, latest.id);
  const onDisk = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(onDisk.providers, {manual});
  assert.throws(() => store.remove({id:latest.id, revision:latest.revision}), {status:404});
});
