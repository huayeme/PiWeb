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
