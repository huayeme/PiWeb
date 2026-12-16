import assert from 'node:assert/strict';
import test from 'node:test';
import { thinkingLevelLabel } from '../public/chat/composer-commands.js';
import { createModelPicker } from '../public/chat/model-picker.js';
import { PiChatRules } from '../shared/chat-rules.js';
import { t } from '../shared/i18n.js';

test('composer thinking labels use the session translations and retain unknown levels', () => {
  assert.deepEqual(
    PiChatRules.thinkingLevels.map(thinkingLevelLabel),
    ['关闭', '最低', '低', '中', '高', '超高', '最高'],
  );
  assert.equal(thinkingLevelLabel('future-level'), 'future-level');
});

test('the full model label follows the current selection in the trigger text and title', context => {
  const button = {}, label = {};
  const doc = globalThis.document;
  const nodes = {
    '#model':button,
    '#modelName':label,
    '#modelMenu':{appendChild() {}},
    '#modelMenu .list':{append() {}},
  };
  globalThis.document = {
    querySelector:selector => nodes[selector],
    createElement:() => ({setAttribute() {}}),
  };
  context.after(() => {
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
  });

  const picker = createModelPicker({view:{id:'chat'}, canSelect:false, dataScope:() => 'chat',
    appData:{revision:() => 0}, panels:{}});
  const id = 'model-long-enough-to-require-ellipsis'.repeat(5);
  picker.snapshot({model:id, modelProvider:'test'});
  assert.equal(label.textContent, id);
  assert.equal(button.title, id);

  const name = 'A descriptive model name '.repeat(5).trim();
  picker.applySelectedModel({id, provider:'test', name}, 'chat');
  assert.equal(label.textContent, name);
  assert.equal(button.title, name);

  picker.snapshot({unavailableModel:{id, provider:'test'}});
  const unavailable = t('model.unavailableShort', {model:id});
  assert.equal(label.textContent, unavailable);
  assert.equal(button.title, unavailable);
});
