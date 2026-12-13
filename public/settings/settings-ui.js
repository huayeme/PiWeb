import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { openPasswordSettings } from './site-security-settings.js';
import { createUpdateSettings } from './update-settings.js';

export const PiSettingsUI = {
  create({ ui, request, accounts, status }) {
    const { button, field, group, section, sheet, toolbar } = ui.components;
    const trigger = document.getElementById('settings');
    let dismiss, closePassword;

    function close() {
      if (closePassword?.() === false) return;
      accounts.close();
      dismiss?.(true);
      dismiss = null;
    }

    function open() {
      if (dismiss) return;
      const view = sheet({ title: t('settings.title'), className: 'site-settings-dialog site-settings-compact', onClose: close });
      view.foot.remove();
      const providers = section(t('settings.providerAccounts'));
      const security = section(t('site.security'));
      const updates = section(t('update.title'));
      const updateSettings = createUpdateSettings({ui, request});
      updates.append(group(updateSettings.element));
      const password = button(t('site.changePassword'), {
        onClick: () => { closePassword = openPasswordSettings({ ui, request, onClose: () => { closePassword = null; } }); },
      });
      const logout = button(t('site.logout'), { kind: 'danger' });
      logout.onclick = () => logoutFromSite(logout);
      const actions = toolbar(logout);
      actions.classList.add('ui-actions-end');
      security.append(group(field(t('site.password'), { inline: true, control: password }).item), actions);
      view.body.append(providers, security, updates);
      dismiss = view.open({ focus: view.sheet.querySelector('.x'), fallback: () => trigger });
      accounts.append(providers);
      void updateSettings.load();
    }

    async function logoutFromSite(button) {
      if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
      button.disabled = true;
      try {
        const result = await request('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
      } catch {
        status('notice', t('site.tryAgain'));
        button.disabled = false;
      }
    }

    trigger.onclick = open;
    return { open, close, get opened() { return !!dismiss; } };
  },
};
