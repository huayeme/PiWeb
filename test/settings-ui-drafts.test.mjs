import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmSettingsDiscard, dirtySettingsLabels} from '../public/settings/settings-drafts.js';
import {advancedGroups, settingsGroups, settingsPages} from '../public/settings/settings-presentation.js';
import {t} from '../shared/i18n.js';

const editor = (...labels) => ({dirtyLabels:() => labels});

test('closing with drafts lists each affected scope or field in one confirmation', async () => {
  const shown = [];
  const ui = {confirmText(message, options) { shown.push({message, options}); return Promise.resolve(false); }};
  const labels = dirtySettingsLabels([editor(t('chat.voice')), editor(), editor(t('memoryLimit.title'), t('chat.voice')), editor('Model thinking budget')]);
  assert.deepEqual(labels, [t('chat.voice'), t('memoryLimit.title'), 'Model thinking budget']);
  assert.equal(await confirmSettingsDiscard(ui, labels), false);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].message, t('settings.unsavedItems', {items:labels.map(label => '• ' + label).join('\n')}));
  assert.equal(shown[0].options.cancelText, t('common.keepEditing'));
  assert.equal(shown[0].options.danger, true);
});

test('clean editors close immediately; reset and refresh warnings do not say the window will close', async () => {
  const shown = [];
  const ui = {confirmText(message) { shown.push(message); return Promise.resolve(true); }};
  assert.equal(await confirmSettingsDiscard(ui, []), true);
  assert.deepEqual(shown, []);
  assert.equal(await confirmSettingsDiscard(ui, [t('backup.schedule')], {closing:false}), true);
  assert.deepEqual(shown, [t('settings.unsavedBeforeAction', {items:'• ' + t('backup.schedule')})]);
});

test('all Pi batch fields belong to the one category that exposes their save action', () => {
  const pages = new Set(settingsPages.map(({id}) => id));
  const groups = new Map(settingsGroups.map(({id, page}) => [id, page]));
  assert.ok([...groups.values()].every(page => pages.has(page)));
  for (const group of Object.keys(advancedGroups)) assert.equal(groups.get(group), 'advanced', group);
  for (const group of ['system', 'backups', 'history', 'uploads']) assert.equal(groups.get(group), 'maintenance', group);
  assert.equal(groups.get('voice'), 'appearance');
});
