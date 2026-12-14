import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';
import { createPromptControls } from './prompt-controls.js';

const route = '/api/settings/system-prompt';
const validSnapshot = value => typeof value.content === 'string' && typeof value.editPath === 'string' &&
  typeof value.exists === 'boolean' && typeof value.revision === 'string' &&
  typeof value.enabled === 'boolean' && typeof value.append === 'string' && Array.isArray(value.sources);

export function createSystemPromptSettings({ui, request}) {
  const c = ui.components;
  const title = t('prompt.system');
  const view = c.modal({title, className:'prompt-editor', onClose:() => void close()});
  const form = ui.element('form', 'ui-preferences settings-content');
  const section = ui.element('section', 'set-sec prompt-edit-pane');
  const input = c.input({label:title, multiline:true});
  input.dataset.settingKey = 'SYSTEM.md';
  input.dataset.settingLabel = title;
  input.dataset.settingAliases = t('prompt.systemTitle');
  input.dataset.settingSearchable = '';
  input.rows = PiPromptRules.rows;
  input.maxLength = PiPromptRules.maxLength;
  input.spellcheck = false;
  const sourceRow = (label, value) => c.field(label, {
    control:ui.element('span', 'set-note', value), inline:true,
  }).item;
  const sourcesPane = ui.element('section', 'prompt-sources');
  const sources = c.group();
  const controls = createPromptControls(ui, sync);
  sourcesPane.append(controls.enabledField, controls.additionalField,
    ui.element('h3', 'prompt-sources-title', t('prompt.currentSource')), sources, controls.sources);
  const loading = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
  loading.setAttribute('aria-hidden', 'true');
  for (let row = 0; row < 4; row++) loading.append(ui.element('span', 'ui-skeleton-bar'));
  const feedback = ui.element('span', 'foot-note');
  feedback.setAttribute('role', 'status');
  const failure = ui.element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const reload = ui.element('button', 'ui-icon');
  reload.type = 'button';
  reload.title = reload.ariaLabel = t('prompt.systemReload');
  reload.innerHTML = ui.icons.retry;
  reload.onclick = () => void load(true);
  view.close.before(reload);
  const save = c.button(t('prompt.saveSystem'), {kind:'primary', type:'submit'});
  const reset = c.button(t('prompt.systemReset'), {kind:'danger', onClick:() => void restore()});
  const preview = c.button(t('prompt.preview'), {onClick:() => void write('preview')});
  const head = ui.element('div', 'prompt-editor-head');
  head.append(ui.element('h2', 'settings-heading', t('prompt.content')), c.toolbar(reset, preview, save));
  section.append(head, ui.element('p', 'set-note settings-scope-note', t('prompt.systemScope')), feedback,
    failure, loading, input, sourcesPane, controls.preview);
  form.append(section);
  view.body.append(form);
  const edit = c.button(t('prompt.editSystem'), {onClick:() => open()});
  edit.setAttribute('aria-haspopup', 'dialog');
  const row = c.field(title, {control:edit, inline:true}).item;
  row.dataset.settingKey = 'SYSTEM.md';
  row.dataset.settingAliases = t('prompt.systemTitle') + ' system prompt';

  let snapshot, baseline = '', busy = false, confirming = false;
  const dirty = () => !!snapshot && (input.value !== baseline || controls.dirty(snapshot));

  function sync() {
    sourcesPane.hidden = input.hidden = !snapshot;
    loading.hidden = !!snapshot || !busy;
    reset.hidden = !snapshot?.exists;
    input.disabled = reload.disabled = reset.disabled = view.close.disabled = busy || confirming;
    preview.disabled = input.disabled || !snapshot;
    controls.sync(preview.disabled);
    save.disabled = input.disabled || !dirty() || input.value.length > PiPromptRules.maxLength;
  }

  function show(value) {
    snapshot = value;
    input.value = value.content;
    baseline = input.value;
    sources.replaceChildren();
    if (typeof value.workspaceDirectory === 'string') sources.append(sourceRow(t('prompt.workspace'), value.workspaceDirectory));
    sources.append(sourceRow(t('prompt.editPath'), value.editPath));
    controls.set(value);
  }

  async function confirmDiscard() {
    if (busy || confirming) return false;
    if (!dirty()) return true;
    confirming = true;
    sync();
    try {
      return await ui.confirmText(t('prompt.systemDiscardClose'), {
        title:t('prompt.discardTitle'), okText:t('prompt.discard'), cancelText:t('common.keepEditing'), danger:true,
      });
    } finally { confirming = false; sync(); }
  }

  async function load(force = false) {
    if (busy || confirming || (snapshot && !force) || (force && !await confirmDiscard())) return;
    busy = true;
    failure.textContent = '';
    feedback.textContent = t('prompt.reading');
    sync();
    try {
      show(await expectApiJson(await request(route), {validate:validSnapshot}));
      feedback.textContent = snapshot.exists ? '' : t('prompt.systemDefault');
    } catch (error) {
      failure.textContent = error.message;
      feedback.textContent = '';
    } finally { busy = false; sync(); }
  }

  async function write(action) {
    const wasDirty = dirty();
    busy = true;
    feedback.textContent = '';
    failure.textContent = '';
    sync();
    try {
      const body = {action, revision:snapshot.revision,
        ...(action === 'reset' ? {} : {content:input.value, ...controls.data()})};
      const response = await request(route, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
      });
      const value = await expectApiJson(response, {validate:result => apiAcknowledged(result) && validSnapshot(result)});
      if (action === 'preview') { controls.showPreview(value.preview, wasDirty); return; }
      show(value);
      feedback.textContent = t(action === 'save' ? 'prompt.systemSaved' : 'prompt.systemResetDone');
      if (action === 'save' && view.dialog.open) {
        ui.showNotice(feedback.textContent, {level:'success'});
        view.dialog.close();
      }
    } catch (error) {
      failure.textContent = error.message;
    } finally { busy = false; sync(); }
  }

  async function restore() {
    if (busy || confirming || !snapshot?.exists) return;
    confirming = true;
    sync();
    try {
      if (await ui.confirmText(t('prompt.systemResetConfirm'), {
        title:t('prompt.systemReset'), okText:t('prompt.systemReset'), danger:true,
      })) await write('reset');
    } finally { confirming = false; sync(); }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (!save.disabled) void write('save');
  };
  function open(target = undefined) {
    if (!view.dialog.open) {
      view.open();
      window.addEventListener('beforeunload', warnOnUnload);
      void load(true);
    }
    if (target) focusSettingsTarget(form, target, view.heading);
  }
  async function close() {
    if (!await confirmDiscard()) return;
    input.value = baseline;
    view.dialog.close();
  }
  function warnOnUnload(event) { if (dirty()) event.preventDefault(); }
  view.dialog.addEventListener('close', () => {
    snapshot = null;
    controls.preview.hidden = true;
    baseline = input.value = '';
    view.back.remove();
    window.removeEventListener('beforeunload', warnOnUnload);
    sync();
  });
  input.oninput = () => { controls.preview.hidden = true; sync(); };
  sync();
  return {row, open, dirty, canClose:confirmDiscard, searchEntries:() => [
    {title, detail:t('settings.title'), key:'SYSTEM.md', aliases:row.dataset.settingAliases, open:() => open('SYSTEM.md')},
    ...settingsTargets(form).filter(entry => entry.key !== 'SYSTEM.md').map(({id, title:label, aliases, key, section}) => ({
      title:label, detail:title, aliases, key, section, open:() => open(id),
    })),
  ]};
}
