import { createChatPreferences } from './chat-preferences.js';
import { createAgentSettings } from './agent-settings.js';
import { createAccountSettings } from './account-settings.js';
import { PiCustomProviders } from './custom-providers.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { createSystemSettingsShell } from './system-settings-shell.js';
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
import { dirtySettingsLabels } from './settings-drafts.js';
import { settingsNavigationRow } from './provider-row.js';

export const PiSettingsUI = {
  create({ ui, request, accounts, status, appearance, onLogout, onPreferences = (_result, _workspaceId) => {}, currentWorkspaceId = () => null }) {
    const { button, field } = ui.components;
    const trigger = document.getElementById('settings');
    const agentSettings = createAgentSettings({ui, request, status, currentWorkspaceId, getHost:() => shell?.host,
      openPackageSources:() => {
        open('advanced', 'packages');
      },
    });
    let shell, preparedWorkspace, preferences, advancedSettings, loadUpdates, loadIndex, indexRequest;
    let externalEntries = () => [];
    let pendingState;
    let signingOut = false;
    let preferenceQueue = Promise.resolve();

    function queuePreference(operation) {
      const result = preferenceQueue.then(operation);
      preferenceQueue = result.catch(() => {});
      return result;
    }

    function close() { return shell?.requestExit(); }

    function open(category = undefined, target = undefined, after = undefined) {
      prepare();
      const wasOpen = shell.dialog.open;
      const opened = shell.open(category, target, after);
      if (!wasOpen) void loadUpdates();
      return opened;
    }

    function prepare() {
      const workspaceId = currentWorkspaceId();
      if (shell && !shell.dialog.open && preparedWorkspace !== workspaceId) shell.dispose();
      if (shell) return;
      preparedWorkspace = workspaceId;
      const sections = settingsCatalog(ui);
      const rows = id => sections.get(id).rows;
      const refresh = () => shell?.refresh();
      const getHost = () => shell?.host;
      const systemPrompt = createSystemPromptSettings({ui, request, getHost});
      const password = button(t('site.changePassword'), {
        onClick: () => openPasswordSettings({ui, request, host:shell.host, invoker:password}),
      });
      const logout = button(t('site.logout'), { kind: 'danger' });
      logout.onclick = () => logoutFromSite(logout);
      rows('security').append(
        field(t('site.password'), {inline:true, control:password, kind:'operation', description:t('settings.passwordSessionDetail')}).item,
        field(t('settings.browserSession'), {inline:true, control:logout, kind:'operation', description:t('settings.browserSessionDetail')}).item,
      );
      const updateSettings = createUpdateSettings({ui, request});
      rows('updates').append(updateSettings.element);
      rows('system').append(createRuntimeSettings({ui, request, getHost}).row);
      rows('backups').append(createBackupSettings({ui, request, getHost}).row);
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
        ui, request, onListChange:refresh, getHost:() => shell?.host,
        reloadModels: () => Promise.all([accounts.refreshChat(), preferences?.refreshModels()]),
      });
      rows('customProviders').append(customProviders.row);
      rows('resources').append(settingsNavigationRow(ui, {name:t('resources.category'),
        onClick:invoker => agentSettings.open(undefined, invoker)}));
      rows('tools').append(agentSettings.toolsRow);
      const advanced = advancedSettings = createAdvancedSettings({ui, request, queuePreference, sections,
        onLayoutChange:refresh, onLocate:key => open('advanced', key), onReset:() => {
          void preferences?.refreshModels();
          void agentSettings.refresh();
          return preferences?.refreshSite();
        },
      });
      shell = createSystemSettingsShell({
        ui, sections, advanced, fallback:() => trigger,
        getExitState:() => ({busy:draftEditors.some(editor => editor.isBusy()), labels:dirtySettingsLabels(draftEditors)}),
        onCategoryChange: id => {
          agentSettings.setVisible(id === 'agent');
          if (id === 'account') void profile.load();
        },
      });
      const current = shell;
      accounts.attachHost(current.host);
      if (pendingState) {
        advanced.showPending(pendingState);
        shell.showPending(pendingState);
      }
      const draftEditors = [advanced, voice, maintenance, memory, agentSettings];
      const warnOnUnload = event => {
        if (dirtySettingsLabels(draftEditors).length || current.host.exitState().labels.length) event.preventDefault();
      };
      window.addEventListener('beforeunload', warnOnUnload);
      current.dialog.addEventListener('close', () => {
        window.removeEventListener('beforeunload', warnOnUnload);
        accounts.close();
        accounts.attachHost(null);
        shell = preferences = advancedSettings = loadUpdates = loadIndex = indexRequest = null;
        externalEntries = () => [];
      }, {once:true});
      current.prepare();
      accounts.append(rows('accounts'), {onListChange:refresh});
      refresh();
      void customProviders.load();
      void preferences.refreshModels();
      loadUpdates = () => Promise.all([updateSettings.load(), advanced.load(), memory.load(), maintenance.load(), voice.load()]);
      loadIndex = () => Promise.all([advanced.load(), memory.load(), agentSettings.index()]);
      externalEntries = () => [...systemPrompt.searchEntries(), ...agentSettings.searchEntries()].map(entry => ({
        ...entry, open:() => open('agent', undefined, entry.open),
      }));
    }

    async function logoutFromSite(button) {
      if (signingOut) return;
      signingOut = true;
      try {
        if (!await ui.confirmText(t('settings.browserSessionDetail'), {title:t('site.logoutTitle'), okText:t('site.logout'), danger:true})) return;
        async function submitLogout() {
          button.disabled = true;
          const result = await request('/api/logout', { method: 'POST' });
          if (!result.ok) throw new Error();
          return true;
        }
        if (shell) {
          if (!await shell.requestExit(submitLogout, {closing:false})) return;
        } else await submitLogout();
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
