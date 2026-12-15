import { t } from '../../shared/i18n.js';

export function dirtySettingsLabels(editors) {
  return [...new Set(editors.flatMap(editor => editor.dirtyLabels()))];
}

export function confirmSettingsDiscard(ui, labels, {closing = true} = {}) {
  if (!labels.length) return Promise.resolve(true);
  const message = closing ? 'settings.unsavedItems' : 'settings.unsavedBeforeAction';
  return ui.confirmText(t(message, {items:labels.map(label => `• ${label}`).join('\n')}), {
    title:t('custom.discardTitle'), okText:t('prompt.discard'), cancelText:t('common.keepEditing'), danger:true,
  });
}

export function settingsEditor(ui, saveLabel) {
  const {field, toolbar, button} = ui.components;
  const form = ui.element('form', 'settings-editor ui-preferences ui-preferences-flat');
  const save = button(saveLabel, {kind:'primary', type:'submit', disabled:true});
  const actions = toolbar(save);
  actions.classList.add('ui-actions-end', 'settings-editor-actions');
  const feedback = ui.element('p', 'set-note settings-editor-feedback');
  feedback.setAttribute('role', 'status');
  return {form, save, actions, feedback, row(label, control) {
    const {item} = field(label, {control, inline:true});
    item.classList.add('settings-inline-row');
    return item;
  }};
}
