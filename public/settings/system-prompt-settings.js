import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';
import { createPromptControls } from './prompt-controls.js';

const route = '/api/settings/system-prompt';
const validSnapshot = value => typeof value.content === 'string' && typeof value.editPath === 'string' &&
  typeof value.exists === 'boolean' && typeof value.revision === 'string' &&
  typeof value.enabled === 'boolean' && typeof value.append === 'string' && Array.isArray(value.sources);

export function createSystemPromptSettings({ui, request, openPage}) {
  const c = ui.components;
  const title = t('prompt.system');
  const form = ui.element('form', 'ui-preferences ui-preferences-flat settings-content settings-detail-content system-prompt-form');
  const section = c.section(t('prompt.content'));
  section.classList.add('prompt-edit-pane');
  const input = c.input({label:title, multiline:true});
  input.dataset.settingKey = 'SYSTEM.md';
  input.dataset.settingLabel = title;
  input.dataset.settingAliases = t('prompt.systemTitle');
  input.dataset.settingSearchable = '';
  input.rows = PiPromptRules.rows;
  input.maxLength = PiPromptRules.maxLength;
  input.spellcheck = false;
  const workspacePath = ui.element('span', 'workspace-prompt-path set-note');
  const editPath = ui.element('span', 'workspace-prompt-path set-note');
  const workspaceRow = c.field(t('prompt.workspace'), {control:workspacePath}).item;
  const controls = createPromptControls(ui, changed, {preserveExpanded:true});
  const fields = c.group(controls.enabledField, controls.additionalField);
  fields.classList.add('system-prompt-fields');
  const sourcesPane = c.section(t('prompt.currentSource'));
  sourcesPane.classList.add('prompt-sources');
  const sources = c.group(workspaceRow, c.field(t('prompt.editPath'), {control:editPath}).item, controls.sources);
  sourcesPane.append(sources);
  const loading = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
  loading.setAttribute('aria-hidden', 'true');
  for (let row = 0; row < 4; row++) loading.append(ui.element('span', 'ui-skeleton-bar'));
  const feedback = ui.element('p', 'set-note');
  feedback.setAttribute('role', 'status');
  const readStatus = ui.element('span', 'ui-skeleton-status');
  readStatus.setAttribute('role', 'status');
  const failure = ui.element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const reload = ui.element('button', 'ui-icon');
  reload.type = 'button';
  reload.title = reload.ariaLabel = t('prompt.systemReload');
  reload.innerHTML = ui.icons.retry;
  reload.onclick = () => void load(true);
  const save = c.button(t('prompt.saveSystem'), {kind:'primary', type:'submit'});
  const reset = c.button(t('prompt.systemReset'), {kind:'danger', onClick:() => void restore()});
  const preview = c.button(t('prompt.preview'), {onClick:() => void write('preview')});
  const actions = c.toolbar(reset, preview, save);
  actions.classList.add('set-acts');
  section.querySelector('.set-sec-head').append(actions);
  section.append(readStatus, feedback, failure, loading, input, fields, controls.preview);
  form.append(section, sourcesPane);
  const edit = c.button(t('prompt.editSystem'), {onClick:() => open()});
  edit.setAttribute('aria-haspopup', 'dialog');
  const row = c.field(title, {control:edit, inline:true}).item;
  row.dataset.settingKey = 'SYSTEM.md';
  row.dataset.settingAliases = t('prompt.systemTitle') + ' system prompt';

  let view, snapshot, baseline = '', reading = false, writing = false, confirming = false, edits = 0;
  const dirty = () => !!snapshot && (input.value !== baseline || controls.dirty(snapshot));
  const isBusy = () => reading || writing || confirming;

  function sync() {
    sourcesPane.hidden = fields.hidden = input.hidden = !snapshot;
    loading.hidden = !!snapshot || !reading;
    const progress = reading ? t('prompt.reading') : '';
    if (readStatus.textContent !== progress) readStatus.textContent = progress;
    reset.hidden = !snapshot?.exists;
    reload.setAttribute('aria-busy', String(reading));
    reload.setAttribute('aria-disabled', String(isBusy()));
    input.disabled = preview.disabled = reset.disabled = !snapshot || writing;
    controls.sync(input.disabled);
    save.disabled = input.disabled || !dirty() || input.value.length > PiPromptRules.maxLength;
  }

  function changed() {
    edits++;
    controls.preview.hidden = true;
    sync();
  }

  function show(value) {
    const updateSources = !snapshot || controls.data().selections.length > 0 ||
      JSON.stringify(snapshot.sources) !== JSON.stringify(value.sources);
    if (input.value !== value.content) {
      input.value = value.content;
      controls.preview.hidden = true;
    }
    if (updateSources || controls.dirty(value)) controls.set(value, updateSources);
    snapshot = value;
    baseline = value.content;
    workspaceRow.hidden = typeof value.workspaceDirectory !== 'string';
    if (workspacePath.textContent !== (value.workspaceDirectory ?? '')) workspacePath.textContent = value.workspaceDirectory ?? '';
    if (editPath.textContent !== value.editPath) editPath.textContent = value.editPath;
  }

  async function confirmDiscard(message) {
    if (isBusy()) return false;
    if (!dirty()) return true;
    confirming = true;
    sync();
    try {
      return await ui.confirmText(t(message), {
        title:t('prompt.discardTitle'), okText:t('prompt.discard'), cancelText:t('common.keepEditing'), danger:true,
      });
    } finally { confirming = false; sync(); }
  }

  async function load(refresh = false) {
    const page = view;
    if (isBusy() || (refresh && dirty() && !await confirmDiscard('prompt.systemDiscardReload'))) return;
    if (!page?.el.isConnected || page !== view) return;
    const before = edits;
    reading = true;
    if (!snapshot) failure.textContent = '';
    sync();
    try {
      const value = await expectApiJson(await request(route, {cache:'no-store'}), {validate:validSnapshot});
      if (before !== edits || !page.el.isConnected) return;
      const scroll = page.body.scrollTop;
      show(value);
      if (failure.textContent) failure.textContent = '';
      const note = snapshot.exists ? '' : t('prompt.systemDefault');
      if (feedback.textContent !== note) feedback.textContent = note;
      page.body.scrollTop = scroll;
    } catch (error) {
      if (snapshot) ui.showNotice(error.message, {level:'error'});
      else failure.textContent = error.message;
    } finally { reading = false; sync(); }
  }

  async function write(action) {
    if (reading || writing || !snapshot) return;
    const wasDirty = dirty();
    let saved = false;
    writing = true;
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
      if (action === 'preview') {
        controls.showPreview(value.preview, wasDirty);
        controls.preview.focus({preventScroll:true});
        controls.preview.scrollIntoView({block:'nearest'});
        return;
      }
      show(value);
      controls.preview.hidden = true;
      feedback.textContent = t(action === 'save' ? 'prompt.systemSaved' : 'prompt.systemResetDone');
      saved = action === 'save';
    } catch (error) {
      failure.textContent = error.message;
    } finally {
      writing = false;
      sync();
      if (saved && view?.close()) ui.showNotice(t('prompt.systemSaved'), {level:'success'});
    }
  }

  async function restore() {
    if (isBusy() || !snapshot?.exists) return;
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
  function canClose() {
    if (isBusy()) return false;
    if (!dirty()) return true;
    const current = view;
    void confirmDiscard('prompt.systemDiscardClose').then(allowed => {
      if (!allowed || current !== view) return;
      snapshot = null;
      view.close();
    });
    return false;
  }

  function onClose() {
    view = snapshot = null;
    controls.preview.hidden = true;
    baseline = input.value = '';
    feedback.textContent = failure.textContent = '';
    sync();
  }

  function open(target = undefined) {
    if (!view) {
      view = openPage({title, canClose, onClose, instant:true});
      view.el.classList.add('system-prompt-page');
      view.el.querySelector('.sheet-head .x').before(reload);
      view.body.append(form);
      void load();
    }
    if (target) focusSettingsTarget(form, target, view.el.querySelector('.sheet-title'));
  }
  input.oninput = changed;
  sync();
  return {row, open, dirtyLabels:() => dirty() ? [title] : [], isBusy, searchEntries:() => [
    {title, detail:t('settings.title'), key:'SYSTEM.md', aliases:row.dataset.settingAliases, open:() => open('SYSTEM.md')},
    ...settingsTargets(form).filter(entry => entry.key !== 'SYSTEM.md').map(({id, title:label, aliases, key, section}) => ({
      title:label, detail:title, aliases, key, section, open:() => open(id),
    })),
  ]};
}
