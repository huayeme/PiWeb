import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { createSettingsShell } from '../settings/settings-shell.js';
import { createSettingsPageHost } from '../settings/settings-page-host.js';
import { createProjectPromptSettings } from '../settings/prompt-settings.js';
import { createAgentSettings } from '../settings/agent-settings.js';
import { confirmSettingsDiscard } from '../settings/settings-drafts.js';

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
  nameField.item.classList.add('settings-inline-row', 'workspace-name-row');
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
  pathField.item.classList.add('settings-inline-row');
  pathField.item.dataset.settingKey = 'workspacePath';
  const chatsField = c.field(t('workspace.fieldChats'), {
    control:ui.element('span', 'set-note', String((workspace.sessions || []).length)), inline:true,
  });
  chatsField.item.classList.add('settings-inline-row');
  general.append(c.group(nameField.item, pathField.item, chatsField.item));

  const trustDetails = ui.element('div', 'workspace-trust-summary');
  trustDetails.setAttribute('role', 'status');
  trustDetails.tabIndex = -1;
  const trustStatus = ui.element('p', 'workspace-trust-status set-desc');
  trustDetails.append(trustStatus);
  const policyLabel = t('resources.trustPolicy');
  const trustPolicy = c.segmented({
    label:policyLabel,
    value:'inherit',
    disabled:true,
    options:[
      {value:'inherit', text:t('resources.inherit')},
      {value:'true', text:t('resources.trustOption')},
      {value:'false', text:t('resources.blockOption')},
    ],
    onChange:value => queueMicrotask(() => void saveTrust(value === 'inherit' ? null : value === 'true')),
  });
  const legacy = ui.element('p', 'workspace-trust-legacy set-desc', t('workspace.legacyOverrides'));
  legacy.hidden = true;
  const failure = ui.element('div', 'workspace-trust-error ui-error');
  failure.hidden = true;
  const failureMessage = ui.element('p');
  failureMessage.setAttribute('role', 'alert');
  const retryTrust = c.button(t('common.retry'), {onClick:loadTrust});
  failure.append(failureMessage, retryTrust);
  const trustItem = c.field(policyLabel, {control:trustPolicy, inline:true});
  trustItem.item.classList.add('workspace-trust', 'settings-inline-row');
  trustItem.item.dataset.settingKey = 'workspaceTrust';
  trustItem.item.dataset.settingAliases = t('workspace.trustTitle');
  trustItem.control.classList.add('workspace-trust-choice');
  trustItem.control.hidden = true;
  trustItem.item.append(trustDetails, legacy, failure);
  const trustSection = c.section(t('workspace.trustTitle'));
  trustSection.append(c.group(trustItem.item));

  let host;
  const project = createProjectPromptSettings({
    ui, request, workspaceId:workspace.id, workspaceDirectory:workspace.dir, isActive:active, signal:controller.signal,
    openPage:options => host.push(options),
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
      { id:'general', name:t('workspace.generalCategory'), icon:ui.icons.systemTheme, sections:[general] },
      { id:'prompt', name:t('workspace.projectPrompt'), icon:ui.icons.file, sections:project.sections },
      { id:'resources', name:t('resources.category'), icon:ui.icons.grid,
        sections:resources.sections },
    ],
  });
  host = createSettingsPageHost(view.dialog, ui);

  const dirtyLabels = () => [
    ...(dirtyName() ? [t('workspace.fieldName')] : []),
    ...(project.dirty() ? [t('workspace.projectPrompt')] : []),
  ];
  async function closeSettings() {
    if (busy || closing || project.isBusy() || resources.isBusy()) return;
    closing = true;
    try { if (await confirmSettingsDiscard(ui, dirtyLabels())) { host.removeAll(); view.close(); } }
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

  function syncTrustChoice() {
    trustItem.control.hidden = !policy;
    trustPolicy.setValue(String(policy?.trustOverride ?? 'inherit'));
    trustPolicy.setDisabled(busy || trustLoading || !policy);
  }

  function showTrustStatus() {
    if (typeof policy?.trusted === 'boolean') {
      trustStatus.textContent = t(policy.trusted ? 'resources.trusted' : 'resources.blocked');
      trustStatus.dataset.trusted = String(policy.trusted);
    } else {
      trustStatus.textContent = trustLoading ? t('common.loading') : '';
      delete trustStatus.dataset.trusted;
    }
    legacy.hidden = !policy?.inheritedOverrides;
  }

  function setBusy(value) {
    busy = value;
    name.disabled = value;
    syncName();
    view.closeButton.disabled = value;
    syncTrustChoice();
  }

  function showTrustError(error, canRetry) {
    failureMessage.textContent = error.message;
    failure.hidden = false;
    retryTrust.hidden = !canRetry;
  }

  async function loadTrust() {
    if (!active() || trustLoading) return;
    const retryFocused = failure.contains(document.activeElement);
    failure.hidden = true;
    trustLoading = true;
    showTrustStatus();
    if (retryFocused) trustDetails.focus({preventScroll:true});
    syncTrustChoice();
    try {
      const result = await expectApiJson(await request(trustRoute, {cache:'no-store', signal:controller.signal}), {
        validate: value => typeof value.trusted === 'boolean' &&
          (value.trustOverride === null || typeof value.trustOverride === 'boolean'),
      });
      if (!active()) return;
      policy = result;
    } catch (error) {
      if (!active()) return;
      showTrustError(error, true);
    } finally {
      trustLoading = false;
      if (active()) {
        showTrustStatus();
        syncTrustChoice();
      }
    }
  }

  async function saveTrust(value) {
    if (!active() || busy || trustLoading || !policy || policy.trustOverride === value) {
      syncTrustChoice();
      return;
    }
    const returnFocus = trustPolicy.contains(document.activeElement);
    let focusAfterConfirmation;
    setBusy(true);
    failure.hidden = true;
    try {
      if (value === true) {
        const accepted = await ui.confirmText(t('resources.trustConfirm'), {
          title:t('workspace.trustTitle'), okText:t('resources.trust'),
        });
        focusAfterConfirmation = document.activeElement;
        if (!accepted) return;
      }
      if (!active()) return;
      await expectApiJson(await request(trustRoute, {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({action:'trust', value}),
      }), {validate:apiAcknowledged});
      if (!active()) return;
      policy = {...policy, trustOverride:value, trusted:value, trustSource:value === null ? null : 'web'};
      void onTrustChange();
      void resources.refresh();
      await loadTrust();
    } catch (error) {
      if (active()) showTrustError(error, false);
    } finally {
      setBusy(false);
      if (active() && returnFocus && [document.body, focusAfterConfirmation].includes(document.activeElement) &&
          !trustItem.item.closest('[hidden]')) {
        /** @type {HTMLElement|null} */ (trustPolicy.querySelector('button[tabindex="0"]'))?.focus({preventScroll:true});
      }
    }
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
    host.removeAll();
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
