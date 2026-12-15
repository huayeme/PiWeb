import { t as i18n } from '../shared/i18n.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {resolveInstancePaths} from '../core/instance-paths.mjs';
import {createBackups} from '../features/settings/backups.mjs';

test('backup stages, validates and restores chat data without touching accounts or workspace files', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'piweb-backup-test-')));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const before = resolveInstancePaths(join(directory, 'before'));
  const after = resolveInstancePaths(join(directory, 'after'));
  for (const paths of [before, after]) {
    for (const child of [paths.sessionsDir, paths.siteAuthDir, paths.workspaceDir, paths.agentDir]) await fs.mkdir(child, {recursive:true});
    await fs.writeFile(paths.siteAuthDb, 'original sign-in');
    await fs.writeFile(join(paths.workspaceDir, 'document.txt'), 'workspace file');
    await fs.writeFile(join(paths.agentDir, 'auth.json'), 'provider credential');
  }
  const workspaceId = 'd64a78e5-d3a9-43b2-a876-a00a2ceb679a';
  const externalId = 'ad4a78e5-d3a9-43b2-a876-a00a2ceb679a';
  const missing = join(directory, 'unavailable-project');
  const replacement = join(directory, 'new-project');
  await fs.mkdir(replacement);
  await fs.writeFile(join(replacement, 'readme.txt'), 'project contents');
  await fs.writeFile(before.directoriesFile, JSON.stringify({
    dirs:[before.workspaceDir, missing], ids:{[before.workspaceDir]:workspaceId, [missing]:externalId},
    labels:{[missing]:'Existing label'}, settings:{[missing]:{starred:true}},
  }));
  const providerId = 'piweb-custom-d64a78e5-d3a9-43b2-a876-a00a2ceb679a';
  const freshProvider = 'piweb-custom-ad4a78e5-d3a9-43b2-a876-a00a2ceb679a';
  const definition = {name:'Portable model', api:'openai-completions', baseUrl:'https://fixture.example/v1', models:[{id:'chat', contextWindow:4096}]};
  await fs.writeFile(before.modelsFile, JSON.stringify({providers:{
    [providerId]:{...definition, apiKey:'source-private-key', headers:{Authorization:'private custom header'}},
    [freshProvider]:{...definition, apiKey:'source-fresh-key'},
  }}));
  await fs.writeFile(after.modelsFile, JSON.stringify({providers:{
    [providerId]:{...definition, apiKey:'target-existing-key'}, native:{apiKey:'target-native-key'},
  }}));
  await fs.writeFile(before.settingsFile, JSON.stringify({retry:{enabled:true, maxRetries:5}, defaultModel:'chat', defaultProvider:providerId,
    shellCommandPrefix:'private shell configuration'}));
  await fs.writeFile(after.settingsFile, JSON.stringify({shellCommandPrefix:'local shell configuration'}));
  await fs.writeFile(join(before.configDir, 'voice-settings.json'), JSON.stringify({mode:'online', seconds:720, model:'asr',
    endpoint:'https://fixture.example/asr?token=source-query-secret', key:'source-voice-key'}));
  await fs.writeFile(join(before.configDir, 'prompts.json'), JSON.stringify({system:{content:'user instructions'}}));
  const header = JSON.stringify({type:'session', version:3, id:'original', cwd:before.workspaceDir});
  const conversation = JSON.stringify({type:'message', id:'first', parentId:null, message:{role:'user', content:'A'.repeat(160_000)}});
  await fs.writeFile(join(before.sessionsDir, 'original.jsonl'), header + '\n' + conversation + '\n');
  const externalHeader = JSON.stringify({type:'session', version:3, id:'external', cwd:missing});
  await fs.writeFile(join(before.sessionsDir, 'external.jsonl'), externalHeader + '\n' + conversation + '\n');
  await fs.writeFile(join(after.configDir, 'prompts.json'), JSON.stringify({system:{content:'before restore'}}));

  const source = createBackups({paths:before, version:'0.3.0'});
  const target = createBackups({paths:after, version:'0.3.0'});
  const pieces = [];
  for await (const chunk of source.export().stream) pieces.push(Buffer.from(chunk));
  const bundle = Buffer.concat(pieces);
  assert.doesNotMatch(bundle.toString(), /site-auth|auth\.json|document\.txt/);
  await assert.rejects(target.stage(Readable.from([bundle.subarray(0, -15)])), {status:400});
  const staged = await target.stage(Readable.from(pieces));
  const stagedRoot = join(after.tmpDir, 'backup-restore', staged.id);
  assert.doesNotMatch(await fs.readFile(join(stagedRoot, 'agent', 'models.json'), 'utf8'), /source-private-key|source-fresh-key|Authorization/);
  assert.doesNotMatch(await fs.readFile(join(stagedRoot, 'config', 'voice-settings.json'), 'utf8'), /source-voice-key|source-query-secret/);
  assert.ok(staged.files.find(file => file.name === 'config/prompts.json').conflict);
  assert.deepEqual(staged.missingDirectories, [missing]);
  assert.equal(JSON.parse(await fs.readFile(join(after.configDir, 'prompts.json'), 'utf8')).system.content, 'before restore');
  await assert.rejects(target.requestRestore(staged.id, {[missing]:after.workspaceDir}), {status:400});
  await target.requestRestore(staged.id, {[missing]:replacement});
  assert.equal(target.view().pending, true);
  await target.applyPending();
  assert.equal(target.view().pending, false);
  assert.equal(JSON.parse(await fs.readFile(join(after.configDir, 'prompts.json'), 'utf8')).system.content, 'user instructions');
  const registry = JSON.parse(await fs.readFile(after.directoriesFile, 'utf8'));
  assert.equal(registry.ids[after.workspaceDir], workspaceId);
  assert.equal(registry.ids[replacement], externalId);
  assert.equal(registry.labels[replacement], 'Existing label');
  assert.equal(registry.settings[replacement].starred, true);
  const restored = (await fs.readFile(join(after.sessionsDir, 'original.jsonl'), 'utf8')).split('\n');
  assert.equal(JSON.parse(restored[0]).cwd, after.workspaceDir);
  assert.equal(restored[1], conversation);
  const external = (await fs.readFile(join(after.sessionsDir, 'external.jsonl'), 'utf8')).split('\n');
  assert.equal(JSON.parse(external[0]).cwd, replacement);
  assert.equal(await fs.readFile(join(replacement, 'readme.txt'), 'utf8'), 'project contents');
  assert.equal(await fs.readFile(after.siteAuthDb, 'utf8'), 'original sign-in');
  assert.equal(await fs.readFile(join(after.workspaceDir, 'document.txt'), 'utf8'), 'workspace file');
  const restoredSettings = JSON.parse(await fs.readFile(after.settingsFile, 'utf8'));
  assert.equal(restoredSettings.defaultProvider, providerId);
  assert.equal(restoredSettings.retry.maxRetries, 5);
  assert.equal(restoredSettings.shellCommandPrefix, 'local shell configuration');
  const {providers} = JSON.parse(await fs.readFile(after.modelsFile, 'utf8'));
  assert.equal(providers[providerId].models[0].contextWindow, 4096);
  assert.equal(providers[providerId].apiKey, 'target-existing-key');
  assert.equal(providers[freshProvider].apiKey, 'piweb-local');
  assert.equal(providers.native.apiKey, 'target-native-key');
  const voice = JSON.parse(await fs.readFile(join(after.configDir, 'voice-settings.json'), 'utf8'));
  assert.deepEqual([voice.mode, voice.seconds, voice.endpoint, voice.model, voice.key, voice.requiresConfiguration],
    ['online', 720, 'https://fixture.example/asr', 'asr', '', true]);
});

test('scheduled backups in a shared custom directory retain only their own copies', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'piweb-backup-scheduled-')));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const paths = resolveInstancePaths(join(directory, 'instance'));
  const shared = join(directory, 'shared');
  await fs.mkdir(shared);
  const unrelated = 'piweb-2026-12-12T00-00-00-000Z-d64a78e5-d3a9-43b2-a876-a00a2ceb679a-9922669933552266.piweb-backup';
  await fs.writeFile(join(shared, unrelated), 'another instance');
  const store = createBackups({paths, version:'0.3.0'});
  store.save({enabled:true, days:7, keep:1, directory:shared});
  await store.sweep();
  const first = store.view().lastFile;
  await fs.writeFile(join(paths.configDir, 'backup-status.json'), JSON.stringify({lastBackup:0, lastDirectory:shared}));
  await store.sweep();
  const newest = store.view().lastFile;
  assert.notEqual(newest, first);
  assert.deepEqual((await fs.readdir(shared)).sort(), [unrelated, newest].sort());
});

test('an interrupted restore rolls back its known files before startup', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'piweb-backup-interrupted-')));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const paths = resolveInstancePaths(directory);
  const id = 'd64a78e5-d3a9-43b2-a876-a00a2ceb679a';
  const stage = join(paths.tmpDir, 'backup-restore', id);
  const original = join(stage, 'original', 'config');
  await fs.mkdir(original, {recursive:true});
  await fs.mkdir(paths.configDir, {recursive:true});
  const name = 'config/prompts.json';
  await fs.writeFile(join(stage, 'manifest.json'), JSON.stringify({id, version:'0.3.0', files:[{name}]}));
  await fs.writeFile(join(original, 'prompts.json'), 'original');
  await fs.writeFile(join(paths.configDir, 'prompts.json'), 'partly applied');
  await fs.writeFile(join(paths.configDir, 'backup-restore-pending.json'), JSON.stringify({
    id, phase:'applying', targets:[{name, existed:true}],
  }));
  const store = createBackups({paths, version:'0.3.0'});
  await store.applyPending();
  assert.equal(store.view().pending, false);
  assert.equal(store.view().restoreError, i18n('backup.interrupted'));
  assert.equal(await fs.readFile(join(paths.configDir, 'prompts.json'), 'utf8'), 'original');
});

test('a staged backup missing before application leaves the original instance bootable', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'piweb-backup-missing-')));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const paths = resolveInstancePaths(directory);
  await fs.mkdir(paths.configDir, {recursive:true});
  const journal = join(paths.configDir, 'backup-restore-pending.json');
  const original = join(paths.configDir, 'prompts.json');
  await fs.writeFile(original, 'original');
  await fs.writeFile(journal, JSON.stringify({id:'d64a78e5-d3a9-43b2-a876-a00a2ceb679a', phase:'pending'}));
  const store = createBackups({paths, version:'0.3.0'});
  await store.applyPending();
  assert.equal(store.view().pending, false);
  assert.equal(typeof store.view().restoreError, 'string');
  assert.equal(await fs.readFile(original, 'utf8'), 'original');
});
