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
  assert.equal(settings.defaultModel(), null);
  assert.throws(() => settings.saveDefault({defaultModel:'incomplete'}), {status:400});
  settings.saveDefault(model);
  assert.deepEqual(settings.defaultModel(), {provider:'fixture', id:'chosen'});
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), {...pi, ...model});
  assert.deepEqual(JSON.parse(readFileSync(localFile, 'utf8')), local);
});
