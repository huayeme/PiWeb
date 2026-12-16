import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';
import { createPromptControls } from './prompt-controls.js';
import { settingsNavItem } from './settings-presentation.js';

const route = '/api/settings/system-prompt';
const validSnapshot = value => typeof value.content === 'string' && typeof value.editPath === 'string' &&
  typeof value.exists === 'boolean' && typeof value.revision === 'string' &&
  typeof value.enabled === 'boolean' && typeof value.append === 'string' && Array.isArray(value.sources);

export function createSystemPromptSettings({ui, request, openPage}) {
  const c = ui.components;
  const title = t('prompt.system');
  const compact = matchMedia('(max-width:760px)');
  const form = ui.element('form', 'ui-preferences ui-preferences-flat settings-content system-prompt-form');
  const layout = ui.element('div', 'settings-layout');
  const sidebar = ui.element('aside', 'settings-sidebar');
  const nav = ui.element('nav', 'settings-nav');
  nav.setAttribute('aria-label', t('settings.categories'));
  sidebar.append(nav);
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
  const fields = c.group(controls.enabledField);
  fields.classList.add('system-prompt-fields');
  const addition = c.section(t('prompt.addition'));
  addition.classList.add('system-prompt-addition');
  const additionalFields = c.group(controls.additionalField);
  addition.append(additionalFields);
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
  form.id = 'system-prompt-form';
  save.setAttribute('form', form.id);
  const reset = c.button(t('settings.resetDefault'), {kind:'danger', onClick:() => void restore()});
  reset.title = reset.ariaLabel = t('prompt.systemReset');
  const preview = c.button(t('prompt.preview'), {onClick:() => void openPreview()});
  preview.setAttribute('aria-haspopup', 'dialog');
  const actions = ui.element('div', 'sheet-foot system-prompt-actions');
  actions.append(reset, preview, save);
  section.append(feedback, fields, loading, input);
  form.append(readStatus, failure, section, addition, sourcesPane);
  const panes = [
    {id:'content', name:t('prompt.content'), page:section, icon:ui.icons.file},
    {id:'addition', name:t('prompt.addition'), page:addition, icon:ui.icons.plus},
    {id:'sources', name:t('prompt.currentSource'), page:sourcesPane, icon:ui.icons.folder},
  ].map(pane => {
    pane.page.id = 'system-prompt-' + pane.id;
    pane.page.dataset.category = pane.id;
    const entry = {...pane, item:settingsNavItem(ui, {...pane, onSelect:() => selectPane(entry)})};
    nav.append(entry.item);
    return entry;
  });
  const edit = c.button(t('prompt.editSystem'), {onClick:() => open()});
  edit.setAttribute('aria-haspopup', 'dialog');
  const row = c.field(title, {control:edit, inline:true}).item;
  row.dataset.settingKey = 'SYSTEM.md';
  row.dataset.settingAliases = t('prompt.systemTitle') + ' system prompt';

  let view, heading, viewport, snapshot, baseline = '', reading = false, writing = false, confirming = false, edits = 0;
  let selected = panes[0], detail = false;
  const dirty = () => !!snapshot && (input.value !== baseline || controls.dirty(snapshot));
  const isBusy = () => reading || writing || confirming;

  function syncPane() {
    const mobileDetail = compact.matches && detail;
    const showDetail = !compact.matches || mobileDetail;
    layout.classList.toggle('settings-detail', mobileDetail);
    heading.textContent = mobileDetail ? selected.name : title;
    for (const pane of panes) {
      pane.page.hidden = pane !== selected;
      if (showDetail && pane === selected) pane.item.setAttribute('aria-current', 'page');
      else pane.item.removeAttribute('aria-current');
    }
  }

  function selectPane(pane, focus = true) {
    selected = pane;
    detail = true;
    syncPane();
    view.body.scrollTop = 0;
    if (focus && compact.matches) heading.focus({preventScroll:true});
  }

  function sync() {
    sources.hidden = additionalFields.hidden = fields.hidden = input.hidden = !snapshot;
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
    sync();
  }

  function show(value) {
    const updateSources = !snapshot || controls.data().selections.length > 0 ||
      JSON.stringify(snapshot.sources) !== JSON.stringify(value.sources);
    if (input.value !== value.content) input.value = value.content;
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
      show(value);
      feedback.textContent = snapshot.exists ? '' : t('prompt.systemDefault');
      saved = action === 'save';
      if (!saved) ui.showNotice(t('prompt.systemResetDone'), {level:'success'});
    } catch (error) {
      if (compact.matches && !detail) ui.showNotice(error.message, {level:'error'});
      else failure.textContent = error.message;
    } finally {
      writing = false;
      sync();
      if (saved && view?.close()) ui.showNotice(t('prompt.systemSaved'), {level:'success'});
    }
  }

  async function openPreview() {
    if (isBusy() || !snapshot) return;
    const requestController = new AbortController();
    const reader = openPage({title:t('prompt.preview'), closeCurrent:true, instant:true,
      onClose:() => requestController.abort()});
    reader.el.classList.add('system-prompt-reader');
    reader.el.parentElement.addEventListener('close', () => requestController.abort(), {once:true, signal:requestController.signal});
    const status = ui.element('p', 'ui-loading', t('prompt.previewing'));
    status.setAttribute('role', 'status');
    reader.body.append(status);
    const wasDirty = dirty();
    const body = {action:'preview', revision:snapshot.revision, content:input.value, ...controls.data()};
    try {
      const response = await request(route, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body), signal:requestController.signal,
      });
      const value = await expectApiJson(response, {validate:result => apiAcknowledged(result) && typeof result.preview?.text === 'string'});
      if (!reader.el.isConnected) return;
      status.remove();
      if (wasDirty) reader.body.append(ui.element('p', 'set-note', t('prompt.unsavedPreview')));
      reader.body.append(ui.element('p', 'set-note', t('prompt.previewRuntimeNote')),
        ui.element('pre', 'system-prompt-preview-text', value.preview.text));
    } catch (error) {
      if (!reader.el.isConnected || requestController.signal.aborted) return;
      const message = ui.element('p', 'ui-error', error.message);
      message.setAttribute('role', 'alert');
      status.replaceWith(message);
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
    viewport?.abort();
    view = snapshot = null;
    baseline = input.value = '';
    feedback.textContent = failure.textContent = '';
    sync();
  }

  function open(target = undefined) {
    if (!view) {
      view = openPage({title, canClose, onClose, instant:true});
      view.el.classList.add('system-prompt-page');
      const head = view.el.querySelector('.sheet-head');
      heading = head.querySelector('.sheet-title');
      const back = head.querySelector('.back');
      back.onclick = () => {
        if (!compact.matches || !detail) { view.close(); return; }
        detail = false;
        syncPane();
        selected.item.focus({preventScroll:true});
      };
      head.querySelector('.x').before(reload);
      view.body.before(layout);
      layout.replaceChildren(sidebar, view.body);
      view.body.append(form);
      view.el.append(actions);
      selected = panes[0];
      detail = false;
      syncPane();
      viewport = new AbortController();
      const options = {signal:viewport.signal};
      compact.addEventListener('change', () => {
        if (compact.matches && view.body.contains(document.activeElement)) detail = true;
        syncPane();
        if (compact.matches && detail && sidebar.contains(document.activeElement)) heading.focus({preventScroll:true});
      }, options);
      view.el.parentElement.addEventListener('close', () => viewport.abort(), {...options, once:true});
      void load();
    }
    if (target) {
      const entry = settingsTargets(form, {includeHidden:true}).find(item => item.id === target);
      const pane = entry && panes.find(item => item.page.contains(entry.node));
      if (pane) selectPane(pane, false);
      focusSettingsTarget(form, target, heading);
    }
  }
  input.oninput = changed;
  sync();
  return {row, open, dirtyLabels:() => dirty() ? [title] : [], isBusy, searchEntries:() => [
    {title, detail:t('settings.title'), key:'SYSTEM.md', aliases:row.dataset.settingAliases, open:() => open('SYSTEM.md')},
    ...settingsTargets(form, {includeHidden:true}).filter(entry => entry.key !== 'SYSTEM.md').map(({id, title:label, aliases, key, section}) => ({
      title:label, detail:title, aliases, key, section, open:() => open(id),
    })),
  ]};
}
