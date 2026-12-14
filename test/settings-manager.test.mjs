import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSettingsManager } from '../features/settings/settings-manager.mjs';
import { createPiAdapter } from '../core/pi-adapter.mjs';

test('chat preferences are scoped and initial model setup preserves native Pi settings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const pi = {skills:['./skills'], defaultThinkingLevel:'high', retry:{enabled:false}};
  const local = {showThinking:false, defaultModel:'ignored', readParentAgents:false};
  writeFileSync(piFile, JSON.stringify(pi));
  writeFileSync(localFile, JSON.stringify(local));
  const settings = createSettingsManager({piFile, localFile, pi:createPiAdapter()});
  assert.deepEqual(settings.viewPreferences(), {
    showThinking:false, toolPanelDefault:'collapsed', detectInputDevice:true,
    readParentAgents:false, defaultThinkingLevel:'high', imageAutoResize:true, runningSendMode:'queue', completionSound:false,
    expandThinking:false, showMessageTiming:false,
  });
  const model = {defaultProvider:'fixture', defaultModel:'chosen'};
  assert.equal(settings.defaultModel(), null);
  assert.throws(() => settings.saveDefault({defaultModel:'incomplete'}), {status:400});
  settings.saveDefault(model);
  assert.deepEqual(settings.defaultModel(), {provider:'fixture', id:'chosen'});
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), {...pi, ...model});
  assert.deepEqual(JSON.parse(readFileSync(localFile, 'utf8')), local);
});

test('advanced changes validate native values and compare each saved value to its editing baseline', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-advanced-settings-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const original = {
    defaultProvider:'fixture', defaultModel:'chosen', defaultThinkingLevel:'low', defaultTools:['-read'],
    retry:{maxRetries:1, provider:{maxRetries:4, unrelated:true}},
    extensions:42, images:{autoResize:false, unrelated:true}, notices:{cacheWarming:true},
  };
  const user = {unrelated:'keep', showThinking:false};
  writeFileSync(piFile, JSON.stringify(original));
  writeFileSync(localFile, JSON.stringify(user));
  const settings = createSettingsManager({piFile, localFile, pi:createPiAdapter()});
  const seen = settings.viewAdvanced();
  assert.equal(seen.values.extensions, 42);
  assert.equal(seen.fields.find(field => field.key === 'cacheWarming').default, 'idle');
  const save = (patch, base = seen.values, guard = undefined) => settings.saveAdvanced({patch, base}, guard);
  for (const patch of [
    {modelThinkingLevels:{'fixture/chosen':'invalid'}},
    {thinkingBudgets:{low:-1}},
    {packages:[{source:'npm:fixture', skills:[28]}]},
    {'compaction.modelOverrides':{'fixture/chosen':{reserveTokens:'2048'}}},
    {skills:[true]},
  ]) assert.throws(() => save(patch), {status:400});
  assert.throws(() => save({cacheWarming:'off'}, undefined, () => {
    throw Object.assign(new Error('busy'), {status:409});
  }), {status:409});
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), original);

  const patch = {modelThinkingLevels:{'fixture/chosen':'high'}, thinkingBudgets:{low:1024},
    'retry.provider.maxRetries':2, httpIdleTimeoutMs:'disabled', 'codemode.mode':'only',
    extensions:['extra/fixture.js'], skills:['extra/skill'], 'images.blockImages':true};
  assert.equal(save(patch).reloadPi, true);
  assert.deepEqual(JSON.parse(readFileSync(piFile + '.bak-PiWeb', 'utf8')), original);
  const saved = JSON.parse(readFileSync(piFile, 'utf8'));
  assert.deepEqual(saved.retry, {maxRetries:1, provider:{maxRetries:2, unrelated:true}});
  assert.deepEqual(saved.images, {autoResize:false, blockImages:true, unrelated:true});
  assert.deepEqual(saved.notices, original.notices);
  assert.throws(() => save({'retry.provider.maxRetries':9}), {status:409});
  assert.equal(save({'retry.maxRetries':3}).values['retry.provider.maxRetries'], 2);
  assert.throws(() => settings.saveAdvanced({reset:'all', base:seen.resetValues}), {status:409});
  assert.equal(settings.saveAdvanced({reset:'all', base:settings.viewAdvanced().resetValues}).reloadPi, true);
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), {
    retry:{provider:{unrelated:true}}, images:{unrelated:true}, notices:original.notices,
  });
  assert.deepEqual(JSON.parse(readFileSync(localFile, 'utf8')), {unrelated:'keep'});
  writeFileSync(piFile, JSON.stringify({retry:42, notices:original.notices}));
  const broken = settings.viewAdvanced();
  assert.deepEqual(broken.values['retry.enabled'], {invalidParent:'retry', original:42});
  assert.throws(() => save({'retry.enabled':false}), {status:409});
  assert.equal(save({'retry.enabled':false}, broken.values).values['retry.enabled'], false);
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), {retry:{enabled:false}, notices:original.notices});
});

test('system preferences write to their original owners and reset only the requested native key', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-view-settings-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json'), localFile = join(dir, 'PiWeb.json');
  const native = {defaultModel:'fixture', images:{blockImages:true}, enableSkillCommands:false};
  const local = {legacyChoice:42, showThinking:false, readParentAgents:false};
  writeFileSync(piFile, JSON.stringify(native));
  writeFileSync(localFile, JSON.stringify(local));
  const settings = createSettingsManager({piFile, localFile, pi:createPiAdapter()});
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  for (const patch of [
    {}, {showThinking:true, detectInputDevice:true}, {showThinking:'true'}, {toolPanelDefault:'unknown'},
    {defaultThinkingLevel:'unknown'}, {imageAutoResize:1}, {defaultModel:'another'},
  ]) assert.throws(() => settings.savePreferences(patch), {status:400});
  assert.deepEqual(read(piFile), native);
  assert.deepEqual(read(localFile), local);
  settings.savePreferences({showThinking:true});
  settings.savePreferences({toolPanelDefault:'expanded'});
  settings.savePreferences({detectInputDevice:false});
  settings.savePreferences({readParentAgents:true});
  assert.deepEqual(read(localFile), {...local, showThinking:true,toolPanelDefault:'expanded',detectInputDevice:false,readParentAgents:true});
  assert.deepEqual(read(piFile), native);
  assert.equal(settings.savePreferences({defaultThinkingLevel:'low'}), false);
  assert.equal(settings.savePreferences({imageAutoResize:false}), true);
  assert.equal(settings.savePreferences({imageAutoResize:false}), false);
  assert.deepEqual(read(piFile), {...native, defaultThinkingLevel:'low', images:{blockImages:true,autoResize:false}});
  settings.savePreferences({defaultThinkingLevel:null});
  assert.deepEqual(read(piFile), {...native, images:{blockImages:true,autoResize:false}});
});

test('built-in tool switches preserve native selections and represent empty tool lists', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-tool-settings-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const settings = createSettingsManager({piFile, localFile:join(dir, 'PiWeb.json'), pi:createPiAdapter()});
  const read = () => JSON.parse(readFileSync(piFile, 'utf8'));
  const enabled = () => settings.viewTools().filter(tool => tool.enabled).map(tool => tool.name);
  assert.deepEqual(enabled(), ['read', 'bash', 'edit', 'write']);
  for (const name of enabled()) assert.equal(settings.saveTool(name, false), true);
  assert.deepEqual(enabled(), []);
  assert.deepEqual(read().defaultTools, ['-read','-bash','-edit','-write']);
  assert.throws(() => settings.saveTool('not-installed', true), {status:400});
});

test('tool selections retain unrelated modifiers and can start from an explicit empty list', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-native-tools-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const settings = createSettingsManager({piFile, localFile:join(dir, 'PiWeb.json'), pi:createPiAdapter()});
  const read = () => JSON.parse(readFileSync(piFile, 'utf8'));
  const native = {defaultModel:'fixture', retry:{enabled:false}};
  writeFileSync(piFile, JSON.stringify({...native, defaultTools:['read','extension-tool','+grep','-edit','+read']}));
  assert.equal(settings.saveTool('read', false), true);
  assert.deepEqual(read(), {...native, defaultTools:['read','extension-tool','+grep','-edit','-read']});
  assert.deepEqual(settings.viewTools().filter(tool => tool.enabled).map(tool => tool.name), ['grep']);
  assert.equal(settings.saveTool('read', false), false);
  assert.throws(() => settings.saveTool('extension-tool', false), {status:400});
  assert.throws(() => settings.saveTool('read', 'true'), {status:400});
  writeFileSync(piFile, JSON.stringify({...native, defaultTools:[]}));
  settings.saveTool('grep', true);
  assert.deepEqual(read(), {...native, defaultTools:['grep','+grep']});
  assert.deepEqual(settings.viewTools().filter(tool => tool.enabled).map(tool => tool.name), ['grep']);
  settings.saveTool('grep', false);
  assert.deepEqual(settings.viewTools().filter(tool => tool.enabled), []);
});

test('queued Pi settings survive reopening, merge successive writes and preserve external edits', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-queued-settings-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const queueFile = join(dir, 'queued-pi-settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const original = {defaultProvider:'fixture', defaultModel:'default', defaultThinkingLevel:'high', retry:{enabled:false}};
  const read = () => JSON.parse(readFileSync(piFile, 'utf8'));
  writeFileSync(piFile, JSON.stringify(original));
  let idle = false;
  const applied = [];
  const options = {piFile, localFile, queueFile, pi:createPiAdapter(), canApply:() => idle,
    onApplied:keys => applied.push(keys)};
  const settings = createSettingsManager(options);
  const save = (key, value) => settings.saveAdvanced({patch:{[key]:value}, base:settings.viewAdvanced().values});
  save('retry.enabled', true);
  save('retry.enabled', false);
  save('retry.maxRetries', 7);
  settings.saveToolEntries({base:null, value:['read','fixture-tool','-edit']});
  settings.saveTool('read', false);
  settings.saveDefault({defaultProvider:null, defaultModel:null});
  assert.deepEqual(read(), original);
  assert.equal(settings.defaultModel(), null);
  assert.equal(settings.viewAdvanced().values['retry.maxRetries'], 7);
  assert.deepEqual(settings.toolEntries(), ['read','fixture-tool','-edit','-read']);
  assert.deepEqual(settings.pendingState().keys, ['retry.maxRetries','defaultTools','defaultProvider','defaultModel']);

  const external = {...original, defaultModel:'external', retry:{enabled:false,unmanaged:42}, unmanaged:{keep:true}};
  writeFileSync(piFile, JSON.stringify(external));
  const restored = createSettingsManager(options);
  assert.deepEqual(restored.pendingState().conflicts, ['defaultProvider','defaultModel']);
  restored.applyPending();
  assert.deepEqual(read(), external);
  idle = true;
  restored.applyPending();
  assert.deepEqual(read(), {...external, defaultTools:['read','fixture-tool','-edit','-read'],
    retry:{enabled:false,unmanaged:42,maxRetries:7}});
  assert.deepEqual(applied, [['retry.maxRetries','defaultTools']]);
  const {resetValues, pending} = restored.viewAdvanced();
  assert.deepEqual(pending.conflicts, ['defaultProvider','defaultModel']);
  assert.throws(() => restored.saveAdvanced({discard:['defaultModel'],base:resetValues}), {status:400});
  restored.saveAdvanced({discard:pending.conflicts,base:resetValues});
  assert.deepEqual(restored.pendingState().keys, []);
  assert.deepEqual(restored.defaultModel(), {provider:'fixture', id:'external'});
  restored.saveDefault({defaultProvider:null, defaultModel:null});
  assert.equal(restored.defaultModel(), null);
  assert.equal(read().defaultThinkingLevel, 'high');
});
