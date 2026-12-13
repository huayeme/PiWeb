import { createChatPreferences } from './chat-preferences.js';
import { createAgentSettings } from './agent-settings.js';
import { createAccountSettings } from './account-settings.js';
import { PiCustomProviders } from './custom-providers.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { createSettingsShell } from './settings-shell.js';
import { openPasswordSettings } from './site-security-settings.js';
import { createUpdateSettings } from './update-settings.js';
import { createAdvancedSettings } from './advanced-settings.js';
import { createSystemPromptSettings } from './system-prompt-settings.js';
import { createMemorySettings } from './memory-settings.js';

export const PiSettingsUI = {
  create({ ui, request, accounts, status, appearance, onLogout, onPreferences = (_result, _workspaceId) => {}, currentWorkspaceId = () => null }) {
    const { button, field, group, section } = ui.components;
    const { icons } = ui;
    const trigger = document.getElementById('settings');
    const agentSettings = createAgentSettings({ui, request, status, currentWorkspaceId,
      openPackageSources:() => {
        open('advanced');
        advancedSettings?.setSearch('packages');
      },
    });
    const profile = createAccountSettings({ ui, request });
    let shell, preparedWorkspace, closePassword, preferences, canClose, advancedSettings, loadUpdates, loadIndex, indexRequest;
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
      const providers = section(t('settings.providerAccounts'));
      const security = section(t('settings.siteAccess'));
      const password = button(t('site.changePassword'), {
        onClick: () => { closePassword = openPasswordSettings({ ui, request, onClose: () => { closePassword = null; } }); },
      });
      const logout = button(t('site.logout'), { kind: 'danger' });
      logout.onclick = () => logoutFromSite(logout);
      security.append(group(
        field(t('site.password'), { inline: true, control: password }).item,
        field(t('settings.browserSession'), { inline: true, control: logout }).item,
      ));
      const updateSettings = createUpdateSettings({ ui, request });
      const memory = createMemorySettings({ui, request});
      const updates = section(t('settings.release'));
      updates.append(group(updateSettings.element));
      preferences = createChatPreferences({ ui, request, status, appearance, onPreferences, currentWorkspaceId, queuePreference });
      const systemPrompt = createSystemPromptSettings({ui, request});
      const advanced = advancedSettings = createAdvancedSettings({ui, request, queuePreference, onReset:() => {
        void preferences?.refreshModels();
        void agentSettings.refresh();
        return preferences?.refreshSite();
      }});
      const customProviders = PiCustomProviders.create({
        ui, request,
        reloadModels: () => Promise.all([accounts.refreshChat(), preferences?.refreshModels()]),
      });

      const categories = [
        { id: 'accounts', name: t('settings.accounts'), icon: icons.user, sections: [profile.section, providers, customProviders.section, preferences.defaultModel] },
        { id: 'agent', name: t('agentSettings.title'), icon: icons.ai, sections: [...agentSettings.sections, preferences.projectContext] },
        { id: 'appearance', name: t('settings.appearance'), icon: icons.systemTheme, sections: preferences.appearanceSections },
        { id: 'prompt', name:t('prompt.systemTitle'), icon:icons.file, sections:[systemPrompt.section] },
        { id: 'advanced', name:t('settings.advanced.title'), icon:icons.settings, sections:[advanced.section] },
        { id: 'security', name: t('site.security'), icon: icons.shieldCheck, sections: [security] },
        { id: 'updates', name: t('update.title'), icon: icons.download, sections: [updates, memory.section] },
      ];
      shell = createSettingsShell({
        ui, title: t('settings.title'), className: 'system-settings', onClose: () => void close(), categories,
        fallback: () => trigger,
        onCategoryChange: id => {
          agentSettings.setVisible(id === 'agent');
          if (id === 'accounts') void profile.load();
          if (id === 'prompt') void systemPrompt.load();
          if (id === 'advanced') void advanced.load();
          if (id === 'updates') void memory.load();
        },
      });
      shell.prepare();
      canClose = async () => await systemPrompt.canClose() && await advanced.canClose() && await agentSettings.canClose();
      const warnOnUnload = event => { if (systemPrompt.dirty() || advanced.dirty() || agentSettings.dirty()) event.preventDefault(); };
      window.addEventListener('beforeunload', warnOnUnload);
      shell.dialog.addEventListener('close', () => window.removeEventListener('beforeunload', warnOnUnload), {once:true});
      accounts.append(providers);
      void customProviders.load();
      void preferences.refreshModels();
      loadUpdates = updateSettings.load;
      loadIndex = () => Promise.all([advanced.load(), memory.load(), agentSettings.index()]);
    }

    async function logoutFromSite(button) {
      if (signingOut) return;
      signingOut = true;
      try {
        if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
        button.disabled = true;
        const result = await request('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        onLogout?.();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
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
        return shell === current && currentWorkspaceId() === workspaceId ? shell.searchEntries(open) : [];
      }, get opened() { return !!shell?.dialog.open; } };
  },
};
