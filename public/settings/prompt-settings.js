import { t } from '../../shared/i18n.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';

const sourceLabels = {agent:'prompt.sourceAgent', parent:'prompt.sourceParent', project:'prompt.sourceProject'};
const inheritanceValue = data => data.readParentAgentsOverride === null ? 'inherit' : data.readParentAgentsOverride ? 'on' : 'off';
const onOff = value => t(value ? 'workspace.promptOn' : 'workspace.promptOff');

export function createProjectPromptSettings({ui, request, workspaceId, isActive, signal}) {
  const c = ui.components;
  const query = '?' + new URLSearchParams({workspace:workspaceId});
  const promptRoute = '/api/workspace/project-prompt' + query;
  const preferencesRoute = '/api/workspace/settings' + query;
  let snapshot = null, baseline = '', preferences = null;
  let reads = null, reading = false, loadingPreferences = false, saving = false, savingPreferences = false, confirming = false;
  let sourceVersion = 0, sourcesNeedRefresh = false;
  const dirty = () => !!snapshot && editor.value !== baseline;

  const prompt = c.section(t('workspace.projectPrompt'));
  prompt.classList.add('workspace-prompt');
  const form = ui.element('form', 'workspace-prompt-form');
  const editor = c.input({label:t('workspace.projectPrompt'), multiline:true});
  editor.maxLength = PiPromptRules.maxLength;
  editor.rows = PiPromptRules.rows;
  editor.spellcheck = false;
  editor.dataset.settingKey = 'AGENTS.md';
  editor.dataset.settingLabel = t('workspace.projectPrompt');
  editor.dataset.settingDescription = t('prompt.projectScope');
  editor.dataset.settingSearchable = '';
  editor.hidden = editor.disabled = true;
  const editPath = ui.element('code', 'workspace-prompt-path');
  const pathField = c.field(t('prompt.editPath'), {control:editPath}).item;
  pathField.hidden = true;
  const help = ui.element('p', 'set-desc', t('prompt.projectScope'));
  const feedback = ui.element('p', 'set-desc workspace-prompt-status');
  feedback.setAttribute('role', 'status');
  const loadError = ui.element('p', 'set-err');
  loadError.setAttribute('role', 'alert');
  loadError.hidden = true;
  const retry = c.button(t('common.retry'), {onClick:() => loadPrompt()});
  retry.hidden = true;
  const save = c.button(t('prompt.save'), {kind:'primary', type:'submit', disabled:true});
  const reset = c.button(t('workspace.resetPrompt'), {kind:'danger', disabled:true, onClick:() => void resetPrompt()});
  reset.dataset.settingLabel = t('workspace.resetPrompt');
  reset.dataset.settingSearchable = '';
  save.hidden = true;
  reset.hidden = true;
  form.append(help, c.group(pathField), feedback, loadError, retry, editor, c.toolbar(reset, save));
  prompt.append(form);

  const inheritance = c.section(t('workspace.promptInheritance'));
  inheritance.classList.add('workspace-prompt-inheritance');
  const sourceStatus = ui.element('p', 'set-desc');
  sourceStatus.setAttribute('role', 'status');
  const preferenceError = ui.element('p', 'set-err');
  preferenceError.setAttribute('role', 'alert');
  preferenceError.hidden = true;
  const preferenceRetry = c.button(t('common.retry'), {onClick:() => preferences ? refreshSources() : loadPreferences()});
  preferenceRetry.hidden = true;
  const override = c.select({
    label:t('settings.readParentAgents.label'),
    options:[
      {value:'inherit', text:t('workspace.useGlobalDefault')},
      {value:'on', text:t('workspace.promptOn')},
      {value:'off', text:t('workspace.promptOff')},
    ],
    onChange:value => savePreferences(value),
  });
  override.disabled = true;
  const preferenceField = c.field(t('settings.readParentAgents.label'), {inline:true, control:override});
  preferenceField.item.dataset.settingKey = 'readParentAgents';
  ui.enhanceSelect(override);
  preferenceField.item.append(sourceStatus);
  const sources = ui.element('div', 'workspace-prompt-sources');
  sources.hidden = true;
  inheritance.append(c.group(preferenceField.item), preferenceError, preferenceRetry, sources);

  function renderSources(entries) {
    const heading = ui.element('h4', 'settings-heading', t('prompt.currentSource'));
    const rows = entries.map(entry => c.field(t(sourceLabels[entry.scope]), {
      control:ui.element('code', 'workspace-prompt-path', entry.path),
    }).item);
    if (!rows.length) rows.push(ui.element('p', 'set-desc', t('prompt.noSources')));
    sources.replaceChildren(heading, c.group(...rows));
    sources.hidden = false;
  }

  function setSnapshot(value, updateSources = true) {
    snapshot = value;
    editor.value = value.content;
    baseline = editor.value;
    editPath.textContent = value.editPath;
    pathField.hidden = editor.hidden = save.hidden = reset.hidden = false;
    feedback.textContent = value.exists ? '' : t('prompt.willCreate');
    if (updateSources) {
      renderSources(value.sources);
      sourcesNeedRefresh = false;
    }
  }

  function setPreferences(value) {
    preferences = value;
    override.value = inheritanceValue(value);
    sourceStatus.textContent = t('workspace.promptEffective', {
      value:onOff(value.readParentAgents), global:onOff(value.readParentAgentsDefault),
    });
  }

  const validPrompt = value => typeof value?.content === 'string' && typeof value.editPath === 'string' &&
    typeof value.exists === 'boolean' && typeof value.revision === 'string' && Array.isArray(value.sources);
  const validPreferences = value => typeof value?.readParentAgents === 'boolean' &&
    typeof value.readParentAgentsDefault === 'boolean' &&
    (value.readParentAgentsOverride === null || typeof value.readParentAgentsOverride === 'boolean');
  const readPrompt = async controller => expectApiJson(await request(promptRoute, {
    signal:AbortSignal.any([signal, controller.signal]),
  }), {validate:validPrompt});
  const write = async (route, payload, validate) => expectApiJson(await request(route, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
  }), {validate:value => apiAcknowledged(value) && validate(value)});

  function syncControls() {
    editor.disabled = reading || saving || !snapshot;
    save.disabled = editor.disabled || savingPreferences || !dirty() || editor.value.length > PiPromptRules.maxLength;
    reset.disabled = editor.disabled || savingPreferences || confirming || !snapshot?.exists;
    retry.disabled = reading || saving;
    override.disabled = loadingPreferences || savingPreferences || saving || !preferences;
    preferenceRetry.disabled = loadingPreferences || savingPreferences;
    ui.syncSelects(inheritance);
  }

  async function confirmDiscard() {
    if (!dirty()) return true;
    if (confirming) return false;
    confirming = true;
    try {
      return await ui.confirmText(t('prompt.discardClose'), {
        title:t('prompt.discardTitle'), okText:t('prompt.discard'), danger:true,
      });
    } finally { confirming = false; }
  }

  async function canLeave() {
    if (saving || savingPreferences || confirming || !await confirmDiscard()) return false;
    if (dirty()) editor.value = baseline;
    syncControls();
    return true;
  }

  async function loadPrompt() {
    if (!isActive() || reading || saving || !await confirmDiscard()) return;
    if (!isActive() || !reads || reading || saving) return;
    const controller = reads;
    const version = ++sourceVersion;
    reading = true;
    retry.hidden = loadError.hidden = true;
    feedback.textContent = t('prompt.reading');
    syncControls();
    try {
      const value = await readPrompt(controller);
      if (isActive() && reads === controller) setSnapshot(value, version === sourceVersion);
    } catch (error) {
      if (!isActive() || reads !== controller) return;
      loadError.textContent = error.message;
      loadError.hidden = retry.hidden = false;
      feedback.textContent = '';
    } finally {
      if (reads === controller) {
        reading = false;
        if (isActive()) syncControls();
      }
    }
  }

  async function loadPreferences() {
    if (!isActive() || !reads || loadingPreferences || savingPreferences) return;
    const controller = reads;
    loadingPreferences = true;
    preferenceError.hidden = preferenceRetry.hidden = true;
    sourceStatus.textContent = t('common.loading');
    syncControls();
    try {
      const value = await expectApiJson(await request(preferencesRoute, {
        signal:AbortSignal.any([signal, controller.signal]),
      }), {validate:validPreferences});
      if (isActive() && reads === controller) setPreferences(value);
    } catch (error) {
      if (isActive() && reads === controller) {
        preferenceError.textContent = error.message;
        preferenceError.hidden = preferenceRetry.hidden = false;
        sourceStatus.textContent = '';
      }
    } finally {
      if (reads === controller) {
        loadingPreferences = false;
        if (isActive()) syncControls();
      }
    }
  }

  async function refreshSources() {
    if (!isActive() || !reads) return;
    const controller = reads;
    const version = ++sourceVersion;
    preferenceError.hidden = preferenceRetry.hidden = true;
    try {
      const latest = await readPrompt(controller);
      if (isActive() && reads === controller && version === sourceVersion) {
        renderSources(latest.sources);
        sourcesNeedRefresh = false;
      }
    } catch (error) {
      if (isActive() && reads === controller && version === sourceVersion) {
        preferenceError.textContent = error.message;
        preferenceError.hidden = preferenceRetry.hidden = false;
      }
    }
  }

  async function savePreferences(value) {
    if (!isActive() || savingPreferences || !preferences) return;
    savingPreferences = true;
    preferenceError.hidden = true;
    syncControls();
    try {
      const readParentAgents = value === 'inherit' ? null : value === 'on';
      const result = await write(preferencesRoute, {readParentAgents}, validPreferences);
      if (!isActive()) return;
      setPreferences(result);
      sourcesNeedRefresh = true;
      void refreshSources();
    } catch (error) {
      if (isActive()) {
        override.value = inheritanceValue(preferences);
        preferenceError.textContent = error.message;
        preferenceError.hidden = false;
      }
    } finally {
      savingPreferences = false;
      if (isActive()) syncControls();
    }
  }

  editor.oninput = () => {
    feedback.textContent = '';
    syncControls();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!isActive() || save.disabled) return;
    await savePrompt(editor.value, t('prompt.saved'));
  };

  async function resetPrompt() {
    if (!isActive() || reset.disabled) return;
    const previous = snapshot;
    confirming = true;
    syncControls();
    let accepted;
    try {
      accepted = await ui.confirmText(t('workspace.resetPromptConfirm'), {
        title:t('workspace.resetPrompt'), okText:t('workspace.resetPrompt'), danger:true,
      });
    } finally {
      confirming = false;
      if (isActive()) syncControls();
    }
    if (accepted && isActive() && snapshot === previous && !reset.disabled) {
      await savePrompt('', t('workspace.resetPromptDone'));
    }
  }

  async function savePrompt(content, notice) {
    saving = true;
    loadError.hidden = retry.hidden = true;
    feedback.textContent = t('prompt.saving');
    syncControls();
    try {
      const result = await write(promptRoute, {action:'save', revision:snapshot.revision, content}, validPrompt);
      if (isActive()) {
        sourceVersion++;
        setSnapshot(result);
        feedback.textContent = notice;
      }
    } catch (error) {
      if (isActive()) {
        feedback.textContent = '';
        loadError.textContent = error.message;
        loadError.hidden = false;
        if (error.status === 409) {
          retry.textContent = t('prompt.reloadFile');
          retry.hidden = false;
        }
      }
    } finally {
      saving = false;
      if (isActive()) syncControls();
    }
  }

  return {
    sections:[prompt, inheritance], dirty, canLeave,
    show() {
      reads ??= new AbortController();
      if (!snapshot) void loadPrompt();
      else if (sourcesNeedRefresh) void refreshSources();
      if (!preferences) void loadPreferences();
    },
    hide() {
      reads?.abort();
      reads = null;
      reading = loadingPreferences = false;
    },
  };
}
