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

export function settingsEditor(ui, saveLabel, {grouped = false} = {}) {
  const {field, toolbar, button, notice} = ui.components;
  const form = ui.element('form', 'settings-editor ui-preferences ui-preferences-flat');
  if (grouped) form.classList.add('settings-group-editor');
  const save = button(saveLabel, {kind:'primary', type:'submit', disabled:true});
  const actions = toolbar(save);
  actions.classList.add('ui-actions-end', 'settings-editor-actions');
  const feedback = notice('', {tone:'error'});
  const state = notice();
  if (grouped) actions.prepend(state);
  function setError(message = '') {
    feedback.textContent = message;
    feedback.hidden = !message;
  }
  function syncActions({dirty, busy, saving = busy}) {
    actions.hidden = !dirty && !saving;
    save.disabled = busy || !dirty;
    save.setAttribute('aria-busy', String(saving));
    const text = saving ? t('site.saving') : dirty ? t('settings.unsavedGroup') : '';
    if (state.textContent !== text) state.textContent = text;
    state.hidden = !text;
  }
  return {form, save, actions, feedback, setError, syncActions, row(label, control, description = '') {
    const {item} = field(label, {control, inline:true, description, associate:grouped, kind:grouped ? 'preference' : ''});
    if (!grouped) item.classList.add('settings-inline-row');
    return item;
  }};
}
