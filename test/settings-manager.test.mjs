import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSettingsManager } from '../features/settings/settings-manager.mjs';

test('only chat preferences are exposed and initial model setup preserves native Pi settings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const pi = {skills:['./skills'], defaultThinkingLevel:'high', retry:{enabled:false}};
  const local = {showThinking:false, defaultModel:'ignored', readParentAgents:false};
  writeFileSync(piFile, JSON.stringify(pi));
  writeFileSync(localFile, JSON.stringify(local));
  const settings = createSettingsManager({piFile, localFile});
  assert.deepEqual(settings.viewPreferences(), {showThinking:false, toolPanelDefault:'collapsed', detectInputDevice:true});
  const model = {defaultProvider:'fixture', defaultModel:'chosen'};
  settings.saveDefault(model);
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), {...pi, ...model});
  assert.deepEqual(JSON.parse(readFileSync(localFile, 'utf8')), local);
});

test('startup imports legacy pending changes once without changing unknown keys', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-pending-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const pendingFile = join(dir, 'pending.json');
  const options = { piFile, localFile, pendingFile };
  writeFileSync(piFile, JSON.stringify({ retry: { maxRetries: 3 }, images: { autoResize: true, blockImages: true } }));
  const pending = {
    defaultThinkingLevel: { value: 'high' },
    'retry.maxRetries': { value: 8 },
    'images.autoResize': { remove: true },
    futureSetting: { value: 2 },
  };
  writeFileSync(pendingFile, JSON.stringify(pending));
  const readPi = () => JSON.parse(readFileSync(piFile, 'utf8'));
  const reopened = createSettingsManager(options);
  writeFileSync(piFile, JSON.stringify({ ...readPi(), retry: { maxRetries: 3, enabled: false } }));
  assert.throws(() => reopened.migratePending(), /retry.maxRetries, images.autoResize/);
  assert.deepEqual(readPi(), {
    retry: { maxRetries: 3, enabled: false },
    images: { autoResize: true, blockImages: true },
    defaultThinkingLevel: 'high',
  });
  writeFileSync(piFile, JSON.stringify({...readPi(), defaultThinkingLevel:"off"}));
  assert.throws(() => reopened.migratePending(), /retry.maxRetries, images.autoResize/);
  assert.equal(readPi().defaultThinkingLevel, "off");
  assert.deepEqual(JSON.parse(readFileSync(pendingFile, 'utf8')), {
    'retry.maxRetries':pending['retry.maxRetries'], 'images.autoResize':pending['images.autoResize'],
    futureSetting:pending.futureSetting,
  });
  assert.deepEqual(JSON.parse(readFileSync(piFile + '.bak-PiWeb', 'utf8')), {
    retry:{maxRetries:3, enabled:false}, images:{autoResize:true, blockImages:true},
  });
});

test('legacy default provider and model migrate together and partial queues do not guess', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-model-pending-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const pendingFile = join(dir, 'pending.json');
  const settings = createSettingsManager({piFile, localFile, pendingFile});
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  const native = {defaultProvider:'native', unknown:{supportedByPi:true}};
  const queued = {defaultProvider:{value:'legacy'}, defaultModel:{value:'legacy-model'}};
  writeFileSync(piFile, JSON.stringify(native));
  writeFileSync(pendingFile, JSON.stringify({...queued, defaultThinkingLevel:{value:'high'}}));
  assert.throws(settings.migratePending, /defaultProvider, defaultModel/);
  assert.deepEqual(read(piFile), {...native, defaultThinkingLevel:'high'});
  assert.deepEqual(read(pendingFile), queued);

  writeFileSync(pendingFile, JSON.stringify({defaultModel:queued.defaultModel}));
  assert.throws(settings.migratePending, /defaultModel/);
  assert.deepEqual(read(pendingFile), {defaultModel:queued.defaultModel});
  assert.deepEqual(read(piFile), {...native, defaultThinkingLevel:'high'});

  writeFileSync(piFile, JSON.stringify({...native, defaultProvider:'legacy'}));
  writeFileSync(pendingFile, JSON.stringify(queued));
  settings.migratePending();
  assert.deepEqual(read(piFile), {...native, defaultProvider:'legacy', defaultModel:'legacy-model'});
  assert.deepEqual(read(pendingFile), {});
});
