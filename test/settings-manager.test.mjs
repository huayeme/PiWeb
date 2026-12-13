import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSettingsManager } from '../features/settings/settings-manager.mjs';

test('PiWeb neither exposes nor changes Pi-only settings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const piFile = join(dir, 'settings.json');
  const piOnly = {
    enabledModels: ['provider/*'], defaultProjectTrust: 'never',
    branchSummary: { reserveTokens: 1024 }, httpProxy: 'http://localhost:7890', skills: ['./skills'],
  };
  writeFileSync(piFile, JSON.stringify({ ...piOnly, retry: { enabled: true } }));
  const manager = createSettingsManager({ piFile, localFile: join(dir, 'local.json') });
  const keys = ['enabledModels', 'defaultProjectTrust', 'branchSummary.reserveTokens', 'httpProxy', 'skills'];
  const { settings, values, flat } = manager.payload();
  assert.ok(settings.every(({ key }) => !keys.includes(key)));
  assert.deepEqual(values, { retry: { enabled: true } });
  assert.deepEqual({ ...flat }, { 'retry.enabled': true });
  for (const key of keys) {
    const value = key === 'branchSummary.reserveTokens' ? piOnly.branchSummary.reserveTokens : piOnly[key];
    assert.throws(() => manager.save({ patch: { [key]: value } }), { status: 400 });
    assert.throws(() => manager.save({ remove: [key] }), { status: 400 });
  }
  assert.deepEqual(manager.save({ patch: { 'retry.enabled': false } }).values, { retry: { enabled: false } });
  const unchanged = manager.save({ patch: { 'retry.enabled': false } });
  assert.equal(unchanged.unchanged, true);
  assert.deepEqual(unchanged.values, { retry: { enabled: false } });
  assert.deepEqual(JSON.parse(readFileSync(piFile, 'utf8')), { ...piOnly, retry: { enabled: false } });
});

test('number settings reject empty strings, booleans, null, arrays, floats, and unsafe integers', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-num-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manager = createSettingsManager({ piFile: join(dir, 'settings.json'), localFile: join(dir, 'local.json') });

  for (const invalid of ['', '   ', null, false, true, [], {}, 1.5, '1.5', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => manager.save({ patch: { 'retry.maxRetries': invalid } }), { status: 400 });
  }

  assert.deepEqual(manager.save({ patch: { 'retry.maxRetries': ' 5 ' } }).values, { retry: { maxRetries: 5 } });
  assert.deepEqual(manager.save({ patch: { 'retry.maxRetries': 0 } }).values, { retry: { maxRetries: 0 } });
});

test('Pi and PiWeb settings are read only from their assigned files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  writeFileSync(piFile, JSON.stringify({ defaultModel: 'real-model', showThinking: false }));
  writeFileSync(localFile, JSON.stringify({ defaultModel: 'wrong-model', detectInputDevice: false }));
  const manager = createSettingsManager({ piFile, localFile });
  assert.deepEqual(manager.payload().values, { defaultModel: 'real-model', detectInputDevice: false });
  const saved = manager.save({ patch: { showThinking: true } });
  assert.deepEqual(saved.values, { defaultModel: 'real-model', showThinking: true, detectInputDevice: false });
});

test('view preferences save while Pi is busy and mixed changes stay atomic', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-live-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const changes = [];
  let busy = true;
  writeFileSync(piFile, JSON.stringify({ defaultModel: 'current-model' }));
  const manager = createSettingsManager({ piFile, localFile, canChange: () => !busy, onChanged: change => changes.push(change) });

  assert.equal(manager.save({ patch: { defaultModel: 'current-model', showThinking: false } }).piChanged, false);
  assert.deepEqual(changes, [{
    applied: ['showThinking'], piChanged: false,
    viewPreferences: {showThinking: false, toolPanelDefault: 'collapsed', detectInputDevice: true},
  }]);
  assert.throws(() => manager.save({ patch: { defaultModel: 'next-model', showThinking: true } }), {status:409});
  assert.deepEqual(manager.payload().values, {defaultModel:'current-model', showThinking:false});
  assert.equal(changes.length, 1);
  assert.equal(manager.save({ patch: { readParentAgents: false } }).piChanged, false);
  assert.deepEqual(changes.at(-1), {applied:['readParentAgents'], piChanged:false, viewPreferences:null});
  assert.equal(manager.save({ remove: ['showThinking'] }).piChanged, false);
  assert.equal(changes.at(-1).viewPreferences.showThinking, true);

  busy = false;
  assert.equal(manager.save({ patch: { defaultModel: 'next-model' } }).piChanged, true);
  assert.equal(changes.at(-1).viewPreferences, null);
});

test('staged Pi changes survive reopening the settings manager and preserve unrelated file edits', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-pending-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const piFile = join(dir, 'settings.json');
  const localFile = join(dir, 'PiWeb.json');
  const pendingFile = join(dir, 'pending.json');
  let busy = true;
  const options = { piFile, localFile, pendingFile, canChange:() => !busy };
  writeFileSync(piFile, JSON.stringify({retry:{maxRetries:3}}));
  const manager = createSettingsManager(options);

  const result = manager.save({patch:{'retry.maxRetries':8, showThinking:false}});
  assert.equal(result.pendingPi, true);
  assert.equal(result.piChanged, false);
  assert.deepEqual(manager.readPi(), {retry:{maxRetries:3}});
  assert.deepEqual(manager.readLocal(), {showThinking:false});

  writeFileSync(piFile, JSON.stringify({retry:{maxRetries:3, enabled:false}}));
  const reopened = createSettingsManager(options);
  assert.equal(reopened.payload().flat['retry.maxRetries'], 8);
  reopened.applyPending();
  assert.equal(reopened.payload().pendingPi, true);
  busy = false;
  reopened.applyPending();
  assert.deepEqual(reopened.readPi(), {retry:{maxRetries:8, enabled:false}});
  assert.equal(reopened.payload().pendingPi, false);
});

test('a stale edit cannot overwrite the same field, and an empty tool list is explicit', t => {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-settings-conflict-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const manager = createSettingsManager({
    piFile:join(dir, 'settings.json'),
    localFile:join(dir, 'PiWeb.json'),
  });
  manager.save({patch:{defaultTools:[]}, base:{defaultTools:null}});
  assert.deepEqual(manager.readPi().defaultTools, []);
  assert.throws(() => manager.save({patch:{defaultTools:['read']}, base:{defaultTools:null}}), {status:409});
  assert.deepEqual(manager.save({remove:['defaultTools'], base:{defaultTools:[]}}).values, {});
});
