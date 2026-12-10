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
  assert.throws(() => store.save({...provider, models:[{id:'replacement'}]}), {field:'models'});
  assert.equal(readFileSync(file, 'utf8'), original);
  writeFileSync(file, '{broken');
  assert.throws(() => store.save(input), {status:409});
  assert.equal(readFileSync(file, 'utf8'), '{broken');
});
