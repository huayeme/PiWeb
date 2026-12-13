import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';

const route = '/api/settings/system-prompt';
const validSnapshot = value => typeof value.content === 'string' && typeof value.editPath === 'string' &&
  typeof value.exists === 'boolean' && typeof value.revision === 'string';

export function createSystemPromptSettings({ui, request}) {
  const c = ui.components;
  const section = c.section(t('prompt.systemTitle'));
  const form = ui.element('form', 'workspace-prompt-form');
  const input = c.input({label:t('prompt.systemTitle'), multiline:true});
  input.dataset.settingKey = 'SYSTEM.md';
  input.dataset.settingLabel = t('prompt.systemTitle');
  input.dataset.settingSearchable = '';
  input.rows = PiPromptRules.rows;
  input.maxLength = PiPromptRules.maxLength;
  input.spellcheck = false;
  const path = ui.element('code', 'workspace-prompt-path');
  const pathRow = c.field(t('prompt.editPath'), {control:path}).item;
  const sources = c.group();
  const feedback = ui.element('p', 'set-desc');
  feedback.setAttribute('role', 'status');
  const failure = ui.element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const reload = c.button(t('prompt.systemReload'), {onClick:() => void load(true)});
  const save = c.button(t('prompt.systemSave'), {kind:'primary', type:'submit'});
  const reset = c.button(t('prompt.systemReset'), {kind:'danger', onClick:() => void restore()});
  form.append(ui.element('p', 'set-desc', t('prompt.systemScope')), c.group(pathRow), sources,
    input, failure, feedback, c.toolbar(reload, reset, save));
  section.append(form);

  let snapshot, baseline = '', busy = false, confirming = false;
  const dirty = () => !!snapshot && input.value !== baseline;

  function sync() {
    pathRow.hidden = input.hidden = save.hidden = !snapshot;
    reset.hidden = !snapshot?.exists;
    input.disabled = reload.disabled = reset.disabled = busy || confirming;
    save.disabled = input.disabled || !dirty() || input.value.length > PiPromptRules.maxLength;
  }

  function show(value) {
    snapshot = value;
    path.textContent = value.editPath;
    input.value = value.content;
    baseline = input.value;
    sources.replaceChildren();
    if (value.sources) sources.append(
      c.field(t('resources.systemSource'), {description:value.sources.system ?? t('resources.unset')}).item,
      c.field(t('resources.appendSource'), {description:value.sources.append ?? t('resources.unset')}).item,
    );
  }

  async function confirmDiscard() {
    if (busy || confirming) return false;
    if (!dirty()) return true;
    confirming = true;
    sync();
    try {
      return await ui.confirmText(t('prompt.discardClose'), {
        title:t('prompt.discardTitle'), okText:t('prompt.discard'), danger:true,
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
    busy = true;
    feedback.textContent = '';
    failure.textContent = '';
    sync();
    try {
      const body = {action, revision:snapshot.revision, ...(action === 'save' ? {content:input.value} : {})};
      const response = await request(route, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
      });
      show(await expectApiJson(response, {validate:value => apiAcknowledged(value) && validSnapshot(value)}));
      feedback.textContent = t(action === 'save' ? 'prompt.systemSaved' : 'prompt.systemResetDone');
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
  input.oninput = sync;
  sync();
  return {section, load, dirty, canClose:confirmDiscard};
}
