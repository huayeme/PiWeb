import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSettingsManager } from '../features/settings/settings-manager.mjs';
import { createPiAdapter } from '../core/pi-adapter.mjs';

test('only chat preferences are exposed and initial model setup preserves native Pi settings', t => {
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
    readParentAgents:false, defaultThinkingLevel:'high', imageAutoResize:true,
  });
  const model = {defaultProvider:'fixture', defaultModel:'chosen'};
  assert.equal(settings.defaultModel(), null);
  assert.throws(() => settings.saveDefault({defaultModel:'incomplete'}), {status:400});
  settings.saveDefault(model);
  assert.deepEqual(settings.defaultModel(), {provider:'fixture', id:'chosen'});
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), {...pi, ...model});
  assert.deepEqual(JSON.parse(readFileSync(localFile, 'utf8')), local);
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
