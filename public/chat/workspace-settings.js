import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { createSettingsShell } from '../settings/settings-shell.js';
import { createProjectPromptSettings } from '../settings/prompt-settings.js';
import { createAgentSettings } from '../settings/agent-settings.js';
import { confirmSettingsDiscard } from '../settings/settings-drafts.js';

const trustSources = {
  web: 'resources.trustSource.web',
  runtime: 'resources.trustSource.runtime',
  pi: 'resources.trustSource.pi',
};

export function createWorkspaceSettings({ ui, request, data, workspace, isCurrent, trigger, refreshSessions, onTrustChange }) {
  const c = ui.components;
  const controller = new AbortController();
  const active = () => view.dialog.open && isCurrent();
  const trustRoute = '/api/workspace/pi-resources?' + new URLSearchParams({workspace:workspace.id});
  let busy = false, closing = false, trustLoading = false, policy = null, resourcesIndex;

  const general = c.section(t('workspace.generalCategory'));
  general.classList.add('workspace-general');
  let savedName = workspace.label;
  const name = /** @type {HTMLInputElement} */ (c.input({label:t('workspace.name'), value:savedName}));
  name.maxLength = PiChatRules.workspaceNameLength;
  const dirtyName = () => name.value.trim() !== savedName;
  const rename = c.button(t('workspace.saveName'), {type:'submit', disabled:true});
  rename.hidden = true;
  const nameForm = ui.element('form', 'workspace-name-form');
  nameForm.append(name, rename);
  nameForm.onsubmit = event => { event.preventDefault(); void renameWorkspace(); };
  name.oninput = () => syncName();
  const nameField = c.field(t('workspace.fieldName'), {control:nameForm, inline:true});
  nameField.item.dataset.settingKey = 'workspaceName';

  const path = ui.element('div', 'workspace-directory', workspace.dir);
  const copy = ui.element('button', 'ui-icon workspace-copy');
  copy.type = 'button';
  copy.title = copy.ariaLabel = t('workspace.copyPath');
  copy.innerHTML = ui.icons.copy;
  copy.onclick = () => void copyPath();
  const pathRow = ui.element('div', 'workspace-directory-row');
  pathRow.append(path, copy);
  const pathField = c.field(t('workspace.fieldPath'), {control:pathRow, inline:true});
  pathField.item.dataset.settingKey = 'workspacePath';
  general.append(c.group(nameField.item, pathField.item, c.field(t('workspace.fieldChats'), {
    control:ui.element('span', '', String((workspace.sessions || []).length)), inline:true,
  }).item));

  const trustDetails = ui.element('div', 'workspace-trust-summary');
  trustDetails.setAttribute('role', 'status');
  trustDetails.tabIndex = -1;
  const trustStatus = ui.element('div', 'workspace-trust-status');
  trustStatus.textContent = t('workspace.trustTitle');
  const trustSource = ui.element('p', 'workspace-trust-source set-desc');
  trustDetails.append(trustStatus);
  /** @type {Array<[boolean|null, string]>} */
  const trustChoices = [
    [true, t('resources.trust')],
    [false, t('resources.block')],
    [null, t('resources.inherit')],
  ];
  const trustButtons = trustChoices.map(([value, label]) => {
    const button = c.button(label, {onClick:() => saveTrust(value)});
    button.dataset.trust = value === null ? 'inherit' : String(value);
    button.dataset.settingLabel = label;
    button.dataset.settingDescription = t('workspace.trustTitle');
    return {value, button};
  });
  const trustActions = c.toolbar(...trustButtons.map(({button}) => button));
  const legacy = ui.element('p', 'workspace-trust-legacy set-desc', t('workspace.legacyOverrides'));
  legacy.hidden = true;
  const failure = ui.element('div', 'workspace-trust-error ui-error');
  failure.hidden = true;
  const failureMessage = ui.element('p');
  failureMessage.setAttribute('role', 'alert');
  failure.append(failureMessage, c.button(t('common.retry'), {onClick:loadTrust}));
  const trustItem = c.field(t('workspace.trustTitle'), {control:trustActions});
  trustItem.item.classList.add('workspace-trust');
  trustItem.item.dataset.settingKey = 'workspaceTrust';
  trustItem.item.dataset.settingLabel = t('workspace.trustTitle');
  trustItem.label.replaceChildren(trustDetails);
  trustItem.item.append(trustSource, legacy, failure);
  const trustSection = c.section('');
  trustSection.querySelector('.set-sec-head').hidden = true;
  trustSection.append(c.group(trustItem.item));

  const project = createProjectPromptSettings({
    ui, request, workspaceId:workspace.id, workspaceDirectory:workspace.dir, isActive:active, signal:controller.signal,
  });
  const resources = createAgentSettings({
    ui, request, owner:'project', currentWorkspaceId:() => isCurrent() ? workspace.id : null,
    status:(level, message) => ui.showNotice(message, {level}),
    leading:[trustSection],
  });
  const view = createSettingsShell({
    ui, title: t('workspace.settings'), className: 'workspace-settings-dialog',
    onClose: () => { void closeSettings(); },
    canLeaveCategory: () => !busy && !closing && !project.isBusy() && !resources.isBusy(),
    onCategoryChange: id => {
      if (id === 'prompt') project.show();
      else project.hide();
      resources.setVisible(id === 'resources');
      if (id === 'resources' && !policy) void loadTrust();
    },
    fallback: () => trigger?.isConnected ? trigger : document.querySelector('.workspace-settings-trigger')
      ?? document.querySelector('#nav'),
    categories: [
      { id:'general', name:t('workspace.generalCategory'), icon:ui.icons.settings, sections:[general] },
      { id:'prompt', name:t('workspace.projectPrompt'), icon:ui.icons.file, sections:project.sections },
      { id:'resources', name:t('resources.category'), icon:ui.icons.settings,
        sections:resources.sections },
    ],
  });

  const dirtyLabels = () => [
    ...(dirtyName() ? [t('workspace.fieldName')] : []),
    ...(project.dirty() ? [t('workspace.projectPrompt')] : []),
  ];
  async function closeSettings() {
    if (busy || closing || project.isBusy() || resources.isBusy()) return;
    closing = true;
    try { if (await confirmSettingsDiscard(ui, dirtyLabels())) view.close(); }
    finally { closing = false; }
  }

  function syncName() {
    rename.hidden = !dirtyName();
    rename.disabled = busy || !dirtyName();
  }

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(workspace.dir);
      if (active()) ui.showNotice(t('common.copied'), {level:'success'});
    } catch {
      if (!active()) return;
      const range = document.createRange();
      range.selectNodeContents(path);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      ui.showNotice(t('workspace.copyManually'));
    }
  }

  function updateTrustActions() {
    trustActions.hidden = !policy;
    for (const {value, button} of trustButtons) {
      const selected = policy?.trustOverride === value;
      button.hidden = selected;
      button.disabled = busy || trustLoading;
    }
  }

  function setBusy(value) {
    busy = value;
    name.disabled = value;
    syncName();
    view.closeButton.disabled = value;
    updateTrustActions();
  }

  function showTrustError(error) {
    failureMessage.textContent = error.message;
    failure.hidden = false;
  }

  async function loadTrust() {
    if (!active() || trustLoading) return;
    if (failure.contains(document.activeElement)) trustDetails.focus({preventScroll:true});
    failure.hidden = true;
    trustLoading = true;
    if (!policy) trustStatus.textContent = t('common.loading');
    updateTrustActions();
    try {
      const result = await expectApiJson(await request(trustRoute, {signal:controller.signal}), {
        validate: value => typeof value.trusted === 'boolean' &&
          (value.trustOverride === null || typeof value.trustOverride === 'boolean'),
      });
      if (!active()) return;
      policy = result;
      trustStatus.textContent = t(policy.trusted ? 'resources.trusted' : 'resources.blocked');
      trustStatus.dataset.trusted = String(policy.trusted);
      trustSource.textContent = t(trustSources[policy.trustSource] ?? trustSources.pi);
      legacy.hidden = !policy.inheritedOverrides;
    } catch (error) {
      if (!active()) return;
      if (!policy) trustStatus.textContent = '';
      showTrustError(error);
    } finally {
      trustLoading = false;
      if (active()) updateTrustActions();
    }
  }

  async function saveTrust(value) {
    if (!active() || busy || trustLoading || !policy || policy.trustOverride === value) return;
    setBusy(true);
    failure.hidden = true;
    try {
      if (value === true && !await ui.confirmText(t('resources.trustConfirm'), {
        title:t('workspace.trustTitle'), okText:t('resources.trust'),
      })) return;
      if (!active()) return;
      await expectApiJson(await request(trustRoute, {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({action:'trust', value}),
      }), {validate:apiAcknowledged});
      if (!active()) return;
      void onTrustChange();
      void resources.refresh();
      if (!trustItem.item.closest('[hidden]')) trustDetails.focus({preventScroll:true});
      policy = null;
      trustSource.textContent = '';
      delete trustStatus.dataset.trusted;
      legacy.hidden = true;
      await loadTrust();
    } catch (error) {
      if (active()) showTrustError(error);
    } finally { setBusy(false); }
  }

  async function renameWorkspace() {
    if (!active() || busy || !dirtyName()) return;
    const next = name.value.trim();
    if (!next || next.length > PiChatRules.workspaceNameLength) {
      ui.showNotice(t('common.nameError', {limit:PiChatRules.workspaceNameLength}), {level:'error'});
      return;
    }
    setBusy(true);
    try {
      await expectApiJson(await request('/api/dirs/rename', {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({workspaceId:workspace.id, name:next}),
      }), {fallback:'workspace.renameFailed', validate:apiAcknowledged});
      if (active()) savedName = name.value = next;
      data.invalidate(['dirs']);
      await refreshSessions();
      if (active()) ui.showNotice(t('workspace.nameSaved'), {level:'success'});
    } catch (error) {
      if (active()) ui.showNotice(error.message, {level:'error'});
    } finally { setBusy(false); }
  }

  function warnOnUnload(event) { if (dirtyLabels().length) event.preventDefault(); }
  view.dialog.addEventListener('close', () => {
    controller.abort();
    window.removeEventListener('beforeunload', warnOnUnload);
  }, {once:true});
  view.dialog.close = () => { void closeSettings(); };
  function open(category, target) {
    if (!isCurrent()) return;
    const alreadyOpen = view.dialog.open;
    view.open(category, target);
    if (!alreadyOpen) window.addEventListener('beforeunload', warnOnUnload);
  }
  return Object.assign(view.dialog, {openSettings:open, async searchEntries() {
    resourcesIndex ??= resources.index();
    await resourcesIndex;
    return isCurrent() ? view.searchEntries(open) : [];
  }});
}
