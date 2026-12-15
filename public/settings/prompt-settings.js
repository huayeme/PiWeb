import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { createPromptActionBar, createPromptEditor } from './prompt-controls.js';
import { restoreFocus } from '../core/overlay.js';

const inheritanceValue = data => data.readParentAgentsOverride === null ? 'inherit' : data.readParentAgentsOverride ? 'on' : 'off';

export function createProjectPromptSettings({ui, request, workspaceId, workspaceDirectory, workspaceName, isActive, signal}) {
  const c = ui.components;
  const query = '?' + new URLSearchParams({workspace:workspaceId});
  const promptRoute = '/api/workspace/project-prompt' + query;
  const preferencesRoute = '/api/workspace/settings' + query;
  let snapshot = null, preferences = null;
  let reads = null, reading = false, loadingPreferences = false, saving = false, savingPreferences = false, confirming = false;
  let sourceVersion = 0, sourcesNeedRefresh = false, editorAction = '';
  const dirty = () => !!snapshot && editor.dirty(snapshot);
  const workspaceScope = name => t('prompt.workspaceScope', {name:name || workspaceDirectory});
  const form = ui.element('form', 'workspace-prompt ui-edit-surface');
  form.id = `project-prompt-${workspaceId}`;
  const sourceRow = (label, control) => c.field(label, {control, inline:true, kind:'information'}).item;
  const editPath = ui.element('span', 'settings-info-value');
  const preferenceError = c.notice('', {tone:'error'});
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
  const preferenceField = c.field(t('settings.readParentAgents.label'), {
    inline:true, control:override, associate:true, kind:'preference', description:t('prompt.separatePreference'),
  });
  preferenceField.item.dataset.settingKey = 'readParentAgents';
  ui.enhanceSelect(override);
  const sourceGroup = c.group(
    sourceRow(t('prompt.workspace'), ui.element('span', 'settings-info-value', workspaceDirectory)),
    sourceRow(t('prompt.editPath'), editPath), preferenceField.item, preferenceError, preferenceRetry,
  );
  sourceGroup.classList.add('workspace-prompt-inheritance');
  const editor = createPromptEditor(ui, {
    scope:workspaceScope(workspaceName), sourceInfo:sourceGroup,
    contentSearch:{settingKey:'AGENTS.md', settingLabel:t('workspace.projectPrompt'), settingSearchable:''},
    reset:{label:t('workspace.resetPrompt'), run:() => void resetPrompt()},
    onReload:() => void loadPrompt(),
    onPreview:() => void savePrompt('preview'),
    onChange:() => { editor.setStatus(''); syncControls(); },
  });
  const {reload:retry} = editor;
  const actions = createPromptActionBar(ui, form, {preview:editor.previewButton, onCancel:() => void cancelEdits()});
  const footer = ui.element('div');
  footer.append(actions.root);
  form.append(editor.root);

  function setSnapshot(value, updateSources = true) {
    snapshot = value;
    editPath.textContent = value.editPath;
    editor.setStatus('');
    editor.set(value, updateSources);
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
    signal:AbortSignal.any([signal, controller.signal]),
  }), {validate:validPrompt});
  const write = async (route, payload, validate) => expectApiJson(await request(route, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
  }), {validate:value => apiAcknowledged(value) && validate(value)});

  function syncControls() {
    const unsaved = dirty();
    const locked = reading || saving || savingPreferences || confirming;
    editor.sync({ready:!!snapshot, disabled:locked, reading, previewing:editorAction === 'preview', canReset:!!snapshot?.exists});
    actions.save.disabled = locked || !unsaved || !editor.valid();
    actions.save.setAttribute('aria-busy', String(editorAction === 'save'));
    actions.cancel.disabled = locked || !unsaved;
    actions.setState(editorAction === 'preview' ? t('prompt.previewing') : editorAction ? t('prompt.saving')
      : unsaved ? t('prompt.unsavedChanges') : '');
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

  async function cancelEdits() {
    if (!isActive() || actions.cancel.disabled || !await confirmDiscard() || !isActive()) return;
    setSnapshot(snapshot);
    editor.setError('');
    retry.hidden = true;
    syncControls();
    restoreFocus(editor.content);
  }

  async function loadPrompt() {
    if (!isActive() || reading || saving || !await confirmDiscard()) return;
    if (!isActive() || !reads || reading || saving) return;
    const controller = reads;
    const version = ++sourceVersion;
    const retrying = document.activeElement === retry;
    reading = true;
    retry.hidden = true;
    editor.setError('');
    retry.textContent = t('common.retry');
    editor.setStatus(t('prompt.reading'));
    syncControls();
    try {
      const value = await readPrompt(controller);
      if (isActive() && reads === controller) setSnapshot(value, version === sourceVersion);
    } catch (error) {
      if (!isActive() || reads !== controller) return;
      editor.setError(error.message);
      retry.hidden = false;
      editor.setStatus('');
    } finally {
      if (reads === controller) {
        reading = false;
        if (isActive()) {
          syncControls();
          if (retrying && document.activeElement === document.body) restoreFocus(retry.hidden ? editor.content : retry);
        }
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
        signal:AbortSignal.any([signal, controller.signal]),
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
        if (snapshot) snapshot = {...snapshot, sources:latest.sources};
        editor.setSources(latest.sources, true);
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

  form.onsubmit = event => {
    event.preventDefault();
    if (isActive() && !actions.save.disabled) void savePrompt('save', t('prompt.saved'));
  };

  async function resetPrompt() {
    const canReset = () => isActive() && snapshot?.exists && !reading && !saving && !savingPreferences && !confirming;
    if (!canReset()) return;
    const previous = snapshot;
    confirming = true;
    let accepted;
    try {
      accepted = await ui.confirmText(t('workspace.resetPromptConfirm'), {
        title:t('workspace.resetPrompt'), okText:t('workspace.resetPrompt'), danger:true,
      });
    } finally {
      confirming = false;
      if (isActive()) syncControls();
    }
    if (accepted && snapshot === previous && canReset()) await savePrompt('reset', t('workspace.resetPromptDone'));
  }

  async function savePrompt(action, notice = '') {
    if (!isActive() || !snapshot || reading || saving || savingPreferences || confirming) return;
    const wasDirty = dirty();
    saving = true;
    editorAction = action;
    retry.hidden = true;
    editor.setStatus('');
    editor.setError('');
    const previousFocus = document.activeElement;
    syncControls();
    try {
      const body = {action, revision:snapshot.revision, ...(action === 'reset' ? {} : editor.data())};
      const result = await write(promptRoute, body, value => validPrompt(value) &&
        (action !== 'preview' || (value.preview && Array.isArray(value.preview.append) && Array.isArray(value.preview.contextFiles))));
      if (isActive()) {
        if (action === 'preview') editor.showPreview(result.preview, wasDirty, previousFocus);
        else {
          sourceVersion++;
          setSnapshot(result);
        }
        editor.setStatus(notice);
      }
    } catch (error) {
      if (isActive()) {
        editor.setError(error.message, previousFocus);
        if (error.status === 409) {
          retry.textContent = t('prompt.reloadFile');
          retry.hidden = false;
        }
      }
    } finally {
      saving = false;
      editorAction = '';
      if (isActive()) {
        syncControls();
        if (document.activeElement === document.body && !restoreFocus(previousFocus)) restoreFocus(editor.content);
      }
    }
  }

  return {
    sections:[form], footer, setWorkspaceName:name => editor.setScope(workspaceScope(name)), dirty,
    isBusy:() => saving || savingPreferences || confirming,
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
