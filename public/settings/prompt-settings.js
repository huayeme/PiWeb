import { t } from '../../shared/i18n.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { createPromptControls, renderPromptPreview } from './prompt-controls.js';

const inheritanceValue = data => data.readParentAgentsOverride === null ? 'inherit' : data.readParentAgentsOverride ? 'on' : 'off';

export function createProjectPromptSettings({ui, request, workspaceId, workspaceDirectory, isActive, signal, openPage = undefined}) {
  const c = ui.components;
  const query = '?' + new URLSearchParams({workspace:workspaceId});
  const promptRoute = '/api/workspace/project-prompt' + query;
  const preferencesRoute = '/api/workspace/settings' + query;
  let snapshot = null, baseline = '', preferences = null;
  let reads = null, reading = false, loadingPreferences = false, saving = false, savingPreferences = false, confirming = false;
  let sourceVersion = 0, sourcesNeedRefresh = false;
  const dirty = () => !!snapshot && (editor.value !== baseline || controls.dirty(snapshot));

  const form = ui.element('form', 'workspace-prompt');
  const pane = ui.element('section', 'set-sec prompt-edit-pane');
  const editorLabel = t('prompt.projectContent');
  const editor = c.input({label:editorLabel, multiline:true});
  editor.maxLength = PiPromptRules.maxLength;
  editor.rows = PiPromptRules.rows;
  editor.spellcheck = false;
  const editorField = c.field(editorLabel, {control:editor}).item;
  editorField.dataset.settingKey = 'AGENTS.md';
  editorField.dataset.settingSearchable = '';
  const sourceRow = (label, control) => c.field(label, {control}).item;
  const editPath = ui.element('span', 'workspace-prompt-path set-note');
  const status = ui.element('div', 'workspace-prompt-feedback');
  const feedback = ui.element('span', 'foot-note workspace-prompt-status');
  feedback.setAttribute('role', 'status');
  const loadError = ui.element('p', 'set-err');
  loadError.setAttribute('role', 'alert');
  loadError.hidden = true;
  const retry = c.button(t('common.retry'), {onClick:() => loadPrompt()});
  retry.hidden = true;
  status.append(feedback, loadError, retry);
  const save = c.button(t('common.save'), {kind:'primary', type:'submit', title:t('prompt.save'), disabled:true});
  const preview = c.button(t('prompt.previewAction'), {title:t('prompt.preview'), disabled:true, onClick:() => void (openPage ? openPreview() : savePrompt('preview'))});
  if (openPage) preview.setAttribute('aria-haspopup', 'dialog');
  const controls = createPromptControls(ui, syncControls, {
    enabledLabel:t('prompt.projectEnabled'),
  });
  controls.enabledField.classList.add('settings-inline-row');
  const actions = c.toolbar(preview, save);
  actions.classList.add('workspace-prompt-actions');
  const editGroup = ui.element('div', 'workspace-prompt-form');
  editGroup.append(controls.enabledField, editorField, controls.additionalField, actions, controls.preview);
  editGroup.hidden = true;
  const reset = c.button(t('workspace.resetPrompt'), {kind:'danger', disabled:true, onClick:() => void resetPrompt()});
  reset.dataset.settingLabel = t('workspace.resetPrompt');
  reset.dataset.settingSearchable = '';
  const resetActions = c.toolbar(reset);
  resetActions.classList.add('workspace-prompt-reset');
  resetActions.hidden = true;
  const loading = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
  loading.setAttribute('aria-hidden', 'true');
  for (let row = 0; row < 4; row++) loading.append(ui.element('span', 'ui-skeleton-bar'));

  const sourcesPane = ui.element('section', 'prompt-sources workspace-prompt-inheritance');
  sourcesPane.hidden = true;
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
  preferenceField.item.classList.add('settings-inline-row');
  preferenceField.item.dataset.settingKey = 'readParentAgents';
  preferenceField.item.append(preferenceError, preferenceRetry);
  ui.enhanceSelect(override);
  const sourceGroup = c.group(
    sourceRow(t('prompt.workspace'), ui.element('span', 'workspace-prompt-path set-note', workspaceDirectory)),
    sourceRow(t('prompt.editPath'), editPath), preferenceField.item, controls.sources,
  );
  sourcesPane.append(ui.element('h3', 'prompt-sources-title', t('prompt.currentSource')), sourceGroup);
  pane.append(status, loading, editGroup, sourcesPane, resetActions);
  form.append(pane);

  function setSnapshot(value, updateSources = true) {
    snapshot = value;
    editor.value = value.content;
    baseline = editor.value;
    editPath.textContent = value.editPath;
    if (editGroup.hidden) actions.after(status);
    sourcesPane.hidden = editGroup.hidden = false;
    loading.hidden = true;
    feedback.textContent = '';
    controls.set(value, updateSources);
    if (updateSources) sourcesNeedRefresh = false;
  }

  function setPreferences(value) {
    preferences = value;
    override.options[0].text = t(value.readParentAgentsDefault ? 'prompt.inheritOn' : 'prompt.inheritOff');
    override.value = inheritanceValue(value);
  }

  const validPrompt = value => typeof value?.content === 'string' && typeof value.editPath === 'string' &&
    typeof value.exists === 'boolean' && typeof value.revision === 'string' && Array.isArray(value.sources) &&
    typeof value.enabled === 'boolean' && typeof value.append === 'string';
  const validPreferences = value => typeof value?.readParentAgents === 'boolean' &&
    typeof value.readParentAgentsDefault === 'boolean' &&
    (value.readParentAgentsOverride === null || typeof value.readParentAgentsOverride === 'boolean');
  const readPrompt = async controller => expectApiJson(await request(promptRoute, {
    cache:'no-store', signal:AbortSignal.any([signal, controller.signal]),
  }), {validate:validPrompt});
  const write = async (route, payload, validate) => expectApiJson(await request(route, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
  }), {validate:value => apiAcknowledged(value) && validate(value)});

  function syncControls() {
    editor.disabled = reading || saving || !snapshot;
    save.disabled = editor.disabled || savingPreferences || !dirty() || editor.value.length > PiPromptRules.maxLength;
    resetActions.hidden = !snapshot?.exists;
    reset.disabled = editor.disabled || savingPreferences || confirming || !snapshot?.exists;
    preview.disabled = editor.disabled || savingPreferences;
    controls.sync(editor.disabled || savingPreferences);
    retry.disabled = reading || saving;
    override.disabled = loadingPreferences || savingPreferences || saving || !preferences;
    preferenceRetry.disabled = loadingPreferences || savingPreferences;
    ui.syncSelects(sourceGroup);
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

  async function loadPrompt() {
    if (!isActive() || reading || saving || !await confirmDiscard()) return;
    if (!isActive() || !reads || reading || saving) return;
    const controller = reads;
    const version = ++sourceVersion;
    reading = true;
    loading.hidden = !!snapshot;
    retry.hidden = loadError.hidden = true;
    retry.textContent = t('common.retry');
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
        loading.hidden = true;
        if (isActive()) syncControls();
      }
    }
  }

  async function loadPreferences() {
    if (!isActive() || !reads || loadingPreferences || savingPreferences) return;
    const controller = reads;
    loadingPreferences = true;
    preferenceError.hidden = preferenceRetry.hidden = true;
    syncControls();
    try {
      const value = await expectApiJson(await request(preferencesRoute, {
        cache:'no-store', signal:AbortSignal.any([signal, controller.signal]),
      }), {validate:validPreferences});
      if (isActive() && reads === controller) setPreferences(value);
    } catch (error) {
      if (isActive() && reads === controller) {
        preferenceError.textContent = error.message;
        preferenceError.hidden = preferenceRetry.hidden = false;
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
        snapshot = {...snapshot, sources:latest.sources};
        controls.setSources(latest.sources, true);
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
      controls.preview.hidden = true;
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
    controls.preview.hidden = true;
    syncControls();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!isActive() || save.disabled) return;
    await savePrompt('save');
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
      await savePrompt('reset');
    }
  }

  async function openPreview() {
    if (!openPage || !isActive() || preview.disabled || !snapshot) return;
    const previewController = new AbortController();
    const reader = openPage({title:t('prompt.preview'), closeCurrent:true, instant:true,
      onClose:() => previewController.abort()});
    reader.el.classList.add('system-prompt-reader');
    const loadingText = ui.element('p', 'ui-loading', t('prompt.previewing'));
    loadingText.setAttribute('role', 'status');
    reader.body.append(loadingText);
    const wasDirty = dirty();
    const body = {action:'preview', revision:snapshot.revision, content:editor.value, ...controls.data()};
    try {
      const response = await request(promptRoute, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
        signal:AbortSignal.any([signal, previewController.signal]),
      });
      const result = await expectApiJson(response, {validate:value => apiAcknowledged(value) && validPrompt(value) && !!value.preview});
      if (!reader.el.isConnected || !isActive()) return;
      loadingText.remove();
      renderPromptPreview(ui, reader.body, result.preview, wasDirty);
    } catch (error) {
      if (!reader.el.isConnected || previewController.signal.aborted) return;
      const message = ui.element('p', 'ui-error', error.message);
      message.setAttribute('role', 'alert');
      loadingText.replaceWith(message);
    }
  }

  async function savePrompt(action) {
    const wasDirty = dirty();
    saving = true;
    loadError.hidden = retry.hidden = true;
    feedback.textContent = t(action === 'preview' ? 'prompt.previewing' : 'prompt.saving');
    syncControls();
    try {
      const body = {action, revision:snapshot.revision,
        ...(action === 'reset' ? {} : {content:editor.value, ...controls.data()})};
      const result = await write(promptRoute, body, validPrompt);
      if (isActive()) {
        if (action === 'preview') {
          controls.showPreview(result.preview, wasDirty);
          controls.preview.focus();
        } else {
          sourceVersion++;
          setSnapshot(result);
          ui.showNotice(t(action === 'save' ? 'prompt.saved' : 'workspace.resetPromptDone'), {level:'success'});
        }
        feedback.textContent = '';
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
    sections:[form], dirty, isBusy:() => saving || savingPreferences || confirming,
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
