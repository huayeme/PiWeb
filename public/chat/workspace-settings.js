import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { createSettingsShell } from '../settings/settings-shell.js';
import { createProjectPromptSettings } from '../settings/prompt-settings.js';
import { createAgentSettings } from '../settings/agent-settings.js';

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
  let busy = false, trustLoading = false, policy = null, resourcesIndex;

  const general = c.section(t('workspace.general'));
  general.classList.add('workspace-general');
  const name = ui.element('span', 'workspace-name-value', workspace.label);
  const rename = c.button(t('workspace.rename'), {onClick:renameWorkspace});
  rename.classList.add('workspace-rename');
  const nameField = c.field(t('workspace.name'), {control:name});
  nameField.item.dataset.settingKey = 'workspaceName';
  nameField.head.append(rename);

  const path = ui.element('code', 'workspace-directory', workspace.dir);
  const copy = c.button(t('workspace.copyPath'), {onClick:copyPath});
  copy.classList.add('workspace-copy');
  copy.insertAdjacentHTML('afterbegin', ui.icons.copy);
  const pathField = c.field(t('workspace.pathLabel'), {control:path});
  pathField.item.dataset.settingKey = 'workspacePath';
  pathField.head.append(copy);
  general.append(c.group(nameField.item, pathField.item));

  const trust = c.section(t('workspace.trustTitle'));
  trust.classList.add('workspace-trust');
  const trustDetails = ui.element('div', 'workspace-trust-summary');
  trustDetails.setAttribute('role', 'status');
  trustDetails.tabIndex = -1;
  const trustStatus = ui.element('div', 'workspace-trust-status');
  const trustSource = ui.element('p', 'workspace-trust-source set-desc');
  trustDetails.append(trustStatus, trustSource);
  const trustButtons = [
    [null, t('resources.inherit')],
    [false, t('resources.block')],
    [true, t('resources.trust')],
  ].map(([value, label]) => {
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
  const trustItem = ui.element('div', 'set-item');
  trustItem.append(trustDetails, trustActions, legacy, failure);
  trust.append(c.group(trustItem));

  const project = createProjectPromptSettings({
    ui, request, workspaceId:workspace.id, isActive:active, signal:controller.signal,
  });
  const resources = createAgentSettings({
    ui, request, owner:'project', currentWorkspaceId:() => isCurrent() ? workspace.id : null,
    status:(level, message) => ui.showNotice(message, {level}),
  });
  const view = createSettingsShell({
    ui, title: t('workspace.settings'), className: 'workspace-settings-dialog',
    onClose: () => { void closeSettings(); },
    canLeaveCategory: id => id === 'prompt' ? project.canLeave() : true,
    onCategoryChange: id => {
      if (id === 'prompt') project.show();
      else project.hide();
      resources.setVisible(id === 'resources');
    },
    fallback: () => trigger?.isConnected ? trigger : document.querySelector('.workspace-settings-trigger')
      ?? document.querySelector('#nav'),
    categories: [
      { id:'general', name:t('workspace.generalCategory'), icon:ui.icons.folder, sections:[general] },
      { id:'prompt', name:t('workspace.projectPrompt'), icon:ui.icons.file, sections:project.sections },
      { id:'trust', name:t('workspace.projectTrust'), icon:ui.icons.shieldCheck, sections:[trust] },
      { id:'resources', name:t('resources.title'), icon:ui.icons.ai, sections:resources.sections },
    ],
  });

  async function closeSettings() {
    if (busy || !await project.canLeave()) return;
    view.close();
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
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-disabled', String(selected || busy || trustLoading));
    }
  }

  function setBusy(value) {
    busy = value;
    rename.setAttribute('aria-disabled', String(value));
    view.closeButton.setAttribute('aria-disabled', String(value));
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
      if (!trust.closest('[hidden]')) trustDetails.focus({preventScroll:true});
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
    if (!active() || busy) return;
    setBusy(true);
    try {
      const value = await ui.prompt(t('workspace.name'), name.textContent);
      if (value === null || !active()) return;
      const next = value.trim();
      if (next === name.textContent) return;
      if (!next || next.length > PiChatRules.workspaceNameLength) {
        ui.showNotice(t('common.nameError', {limit:PiChatRules.workspaceNameLength}), {level:'error'});
        return;
      }
      await expectApiJson(await request('/api/dirs/rename', {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({workspaceId:workspace.id, name:next}),
      }), {fallback:'workspace.renameFailed', validate:apiAcknowledged});
      if (active()) name.textContent = next;
      data.invalidate(['dirs']);
      await refreshSessions();
      if (active()) ui.showNotice(t('workspace.nameSaved'), {level:'success'});
    } catch (error) {
      if (active()) ui.showNotice(error.message, {level:'error'});
    } finally { setBusy(false); }
  }

  function warnOnUnload(event) { if (project.dirty()) event.preventDefault(); }
  view.dialog.addEventListener('close', () => {
    controller.abort();
    window.removeEventListener('beforeunload', warnOnUnload);
  }, {once:true});
  view.dialog.close = () => { void closeSettings(); };
  function open(category, target) {
    if (!isCurrent()) return;
    const alreadyOpen = view.dialog.open;
    view.open(category, target);
    if (!alreadyOpen) {
      window.addEventListener('beforeunload', warnOnUnload);
      void loadTrust();
    }
  }
  return Object.assign(view.dialog, {openSettings:open, async searchEntries() {
    resourcesIndex ??= resources.index();
    await resourcesIndex;
    return isCurrent() ? view.searchEntries(open) : [];
  }});
}
