import { createChatPreferences } from './chat-preferences.js';
import { createAgentSettings } from './agent-settings.js';
import { createAccountSettings } from './account-settings.js';
import { PiCustomProviders } from './custom-providers.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { createSettingsShell } from './settings-shell.js';
import { openPasswordSettings } from './site-security-settings.js';
import { createUpdateSettings } from './update-settings.js';

export const PiSettingsUI = {
  create({ ui, request, accounts, status, appearance, onLogout, onPreferences = (_result, _workspaceId) => {}, currentWorkspaceId = () => null }) {
    const { button, field, group, section } = ui.components;
    const { icons } = ui;
    const trigger = document.getElementById('settings');
    const agentSettings = createAgentSettings({ ui, request, status, currentWorkspaceId });
    const profile = createAccountSettings({ ui, request });
    let shell, closePassword, preferences;
    let preferenceQueue = Promise.resolve();

    function queuePreference(operation) {
      const result = preferenceQueue.then(operation);
      preferenceQueue = result.catch(() => {});
      return result;
    }

    function close() {
      if (closePassword?.() === false) return;
      accounts.close();
      shell?.close();
      shell = null;
      preferences = null;
    }

    function open(category = undefined) {
      if (shell) {
        shell.open(category);
        return;
      }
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
      const updates = section(t('settings.release'));
      updates.append(group(updateSettings.element));
      preferences = createChatPreferences({ ui, request, status, appearance, onPreferences, currentWorkspaceId, queuePreference });
      const customProviders = PiCustomProviders.create({
        ui, request,
        reloadModels: () => Promise.all([accounts.refreshChat(), preferences?.refreshModels()]),
      });

      const categories = [
        { id: 'accounts', name: t('settings.accounts'), icon: icons.user, sections: [profile.section, providers, customProviders.section, preferences.defaultModel] },
        { id: 'agent', name: t('agentSettings.title'), icon: icons.ai, sections: [...agentSettings.sections, preferences.projectContext] },
        { id: 'appearance', name: t('settings.appearance'), icon: icons.systemTheme, sections: preferences.appearanceSections },
        { id: 'security', name: t('site.security'), icon: icons.shieldCheck, sections: [security] },
        { id: 'updates', name: t('update.title'), icon: icons.download, sections: [updates] },
      ];
      shell = createSettingsShell({
        ui, title: t('settings.title'), className: 'system-settings', onClose: close, categories,
        fallback: () => trigger,
        onCategoryChange: id => {
          agentSettings.setVisible(id === 'agent');
          if (id === 'accounts') void profile.load();
        },
      });
      shell.open(category);
      accounts.append(providers);
      void customProviders.load();
      void preferences.refreshModels();
      void updateSettings.load();
    }

    async function logoutFromSite(button) {
      if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
      button.disabled = true;
      try {
        const result = await request('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        onLogout?.();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
      } catch {
        status('notice', t('site.tryAgain'));
        button.disabled = false;
      }
    }

    trigger.onclick = () => open();
    return { open, close, refreshModels: () => preferences?.refreshModels(), refreshAgent: agentSettings.refresh,
      get opened() { return !!shell; } };
  },
};
