import { createChatPreferences } from './chat-preferences.js';
import { createAgentSettings } from './agent-settings.js';
import { createAccountSettings } from './account-settings.js';
import { PiCustomProviders } from './custom-providers.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { createSystemSettingsShell } from './system-settings-shell.js';
import { createSettingsPageHost } from './settings-page-host.js';
import { settingsCatalog } from './settings-presentation.js';
import { openPasswordSettings } from './site-security-settings.js';
import { createUpdateSettings } from './update-settings.js';
import { createAdvancedSettings } from './advanced-settings.js';
import { createSystemPromptSettings } from './system-prompt-settings.js';
import { createMemorySettings } from './memory-settings.js';
import { createMaintenanceSettings } from './maintenance-settings.js';
import { createVoiceSettings } from './voice-settings.js';
import { createRuntimeSettings } from './runtime-settings.js';
import { createBackupSettings } from './backup-settings.js';
import { confirmSettingsDiscard, dirtySettingsLabels } from './settings-drafts.js';

export const PiSettingsUI = {
  create({ ui, request, accounts, status, appearance, onLogout, onPreferences = (_result, _workspaceId) => {}, currentWorkspaceId = () => null }) {
    const { button, field } = ui.components;
    const trigger = document.getElementById('settings');
    const agentSettings = createAgentSettings({ui, request, status, currentWorkspaceId,
      openPage:options => {
        if (!shell?.dialog.open) open('agent');
        return host.push(options);
      },
      openPackageSources:() => {
        open('advanced', 'packages');
      },
    });
    let shell, host, preparedWorkspace, closePassword, preferences, canClose, advancedSettings, loadUpdates, loadIndex, indexRequest;
    let externalEntries = () => [];
    let pendingState;
    let closing = false, signingOut = false;
    let preferenceQueue = Promise.resolve();

    function queuePreference(operation) {
      const result = preferenceQueue.then(operation);
      preferenceQueue = result.catch(() => {});
      return result;
    }

    async function close() {
      if (closing) return;
      if (closePassword?.() === false) return;
      closing = true;
      try {
        if (canClose && !await canClose()) return;
        agentSettings.setVisible(false);
        accounts.close();
        releaseShell();
      } finally { closing = false; }
    }

    function releaseShell() {
      host?.removeAll();
      host = null;
      shell?.close();
      shell = null;
      preferences = null;
      canClose = undefined;
      advancedSettings = undefined;
      loadUpdates = undefined;
      loadIndex = undefined;
      indexRequest = undefined;
    }

    function open(category = undefined, target = undefined) {
      prepare();
      const wasOpen = shell.dialog.open;
      shell.open(category, target);
      if (!wasOpen) void loadUpdates();
    }

    function prepare() {
      const workspaceId = currentWorkspaceId();
      if (shell && !shell.dialog.open && preparedWorkspace !== workspaceId) releaseShell();
      if (shell) return;
      preparedWorkspace = workspaceId;
      const sections = settingsCatalog(ui);
      const rows = id => sections.get(id).rows;
      const refresh = () => shell?.refresh();
      const openPage = options => host.push(options);
      const systemPrompt = createSystemPromptSettings({ui, request, openPage(options) {
        if (!shell.dialog.open) open('agent');
        return openPage(options);
      }});
      const password = button(t('site.changePassword'), {
        onClick: () => {
          if (closePassword) return;
          closePassword = openPasswordSettings({ ui, request, host, onClose: () => { closePassword = null; } });
        },
      });
      password.setAttribute('aria-haspopup', 'dialog');
      const logout = button(t('site.logout'), { kind: 'danger' });
      logout.onclick = () => logoutFromSite(logout);
      rows('security').append(
        field(t('site.password'), {inline:true, control:password}).item,
        field(t('settings.browserSession'), {inline:true, control:logout}).item,
      );
      const updateSettings = createUpdateSettings({ui, request});
      rows('updates').append(updateSettings.element);
      const backups = createBackupSettings({ui, request, openPage});
      rows('system').append(createRuntimeSettings({ui, request, openPage}).row);
      rows('backups').append(backups.row);
      const maintenance = createMaintenanceSettings({ui, request});
      const voice = createVoiceSettings({ui, request});
      rows('history').append(maintenance.history);
      rows('uploads').append(maintenance.uploads);
      rows('voice').append(voice.element);
      const memory = createMemorySettings({ui, request, onLayoutChange:refresh});
      rows('system').append(memory.row);
      preferences = createChatPreferences({ui, request, status, appearance, onPreferences, currentWorkspaceId, queuePreference});
      rows('display').append(...preferences.display);
      rows('input').append(...preferences.input);
      rows('reading').append(preferences.textSize);
      rows('imagePreferences').append(preferences.image);
      rows('model').append(...preferences.modelRows);
      rows('prompts').append(systemPrompt.row, preferences.projectContext);
      const profile = createAccountSettings({ui, request, rows:rows('account')});
      const customProviders = PiCustomProviders.create({
        ui, request, openPage, onListChange:refresh,
        reloadModels: () => Promise.all([accounts.refreshChat(), preferences?.refreshModels()]),
      });
      rows('customProviders').append(customProviders.row);
      const openResources = button(t('resources.category'), {onClick:() => agentSettings.open()});
      openResources.setAttribute('aria-haspopup', 'dialog');
      rows('resources').append(field(t('resources.category'), {inline:true, control:openResources}).item);
      rows('tools').append(agentSettings.toolsRow);
      shell = createSystemSettingsShell({
        ui, sections, onClose:() => void close(), fallback:() => trigger,
        onCategoryChange: id => {
          agentSettings.setVisible(id === 'agent');
          if (id === 'account') void profile.load();
        },
      });
      host = createSettingsPageHost(shell.dialog, ui);
      accounts.attachHost(host);
      const advanced = advancedSettings = createAdvancedSettings({ui, request, queuePreference, sections,
        onLayoutChange:refresh, onReset:() => {
          void preferences?.refreshModels();
          void agentSettings.refresh();
          return preferences?.refreshSite();
        },
      });
      if (pendingState) {
        advanced.showPending(pendingState);
        shell.showPending(pendingState);
      }
      shell.appendCategoryActions('advanced', advanced.actions);
      shell.prepare();
      const draftEditors = [advanced, voice, maintenance, memory, systemPrompt, agentSettings, customProviders, backups];
      canClose = async () => {
        await voice.whenSaved();
        return !draftEditors.some(editor => editor.isBusy()) && confirmSettingsDiscard(ui, dirtySettingsLabels(draftEditors));
      };
      const warnOnUnload = event => { if (dirtySettingsLabels(draftEditors).length) event.preventDefault(); };
      window.addEventListener('beforeunload', warnOnUnload);
      shell.dialog.addEventListener('close', () => window.removeEventListener('beforeunload', warnOnUnload), {once:true});
      accounts.append(rows('accounts'), {onListChange:refresh});
      refresh();
      void customProviders.load();
      void preferences.refreshModels();
      loadUpdates = () => Promise.all([updateSettings.load(), advanced.load(), memory.load(), maintenance.load(), voice.load()]);
      loadIndex = () => Promise.all([advanced.load(), memory.load(), agentSettings.index()]);
      externalEntries = () => [...(systemPrompt.searchEntries?.() ?? []), ...(agentSettings.searchEntries?.() ?? [])];
    }

    async function logoutFromSite(button) {
      if (signingOut) return;
      signingOut = true;
      try {
        if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
        if (canClose && !await canClose()) return;
        button.disabled = true;
        const result = await request('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        releaseShell();
        onLogout?.();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.href));
      } catch {
        status('notice', t('site.tryAgain'));
      } finally {
        signingOut = false;
        button.disabled = false;
      }
    }

    trigger.onclick = () => open();
    const logout = /** @type {HTMLButtonElement|null} */ (document.getElementById('siteLogout'));
    if (logout) logout.onclick = () => { void logoutFromSite(logout); };
    return { open, close, refreshModels: () => preferences?.refreshModels(), refreshAgent: () => agentSettings.refresh(),
      refreshPreferences: () => preferences?.refreshSite(),
      syncAppearance: values => preferences?.applyAppearance(values),
      showPending(pending) {
        pendingState = pending;
        shell?.showPending(pending);
        advancedSettings?.showPending(pending);
        preferences?.showPending(pending);
        agentSettings.showPending(pending);
      },
      async searchEntries() {
        prepare();
        const current = shell;
        const workspaceId = currentWorkspaceId();
        if (!indexRequest || indexRequest.workspaceId !== workspaceId) indexRequest = {workspaceId, read:loadIndex()};
        await indexRequest.read;
        if (shell !== current || currentWorkspaceId() !== workspaceId) return [];
        const direct = externalEntries();
        const directKeys = new Set(direct.map(({key}) => key).filter(Boolean));
        return [...shell.searchEntries(open).filter(({key}) => !directKeys.has(key)), ...direct];
      }, get opened() { return !!shell?.dialog.open; } };
  },
};
