import { createChatPreferences } from './chat-preferences.js';
import { createAgentSettings } from './agent-settings.js';
import { PiCustomProviders } from './custom-providers.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { closeSelect } from '../core/select.js';
import { openPasswordSettings } from './site-security-settings.js';
import { createUpdateSettings } from './update-settings.js';

export const PiSettingsUI = {
  create({ ui, request, accounts, status, appearance, onLogout, currentWorkspaceId = () => null }) {
    const { button, field, group, section, sheet } = ui.components;
    const { element, icons } = ui;
    const trigger = document.getElementById('settings');
    const compact = matchMedia('(max-width:760px)');
    const agentSettings = createAgentSettings({ ui, request, status, currentWorkspaceId });
    let dismiss, closePassword, preferences, stopListening;

    function close() {
      if (closePassword?.() === false) return;
      accounts.close();
      agentSettings.setVisible(false);
      stopListening?.();
      dismiss?.(true);
      dismiss = null;
      preferences = null;
      stopListening = null;
    }

    function open() {
      if (dismiss) return;
      const title = t('settings.title');
      const view = sheet({ title, className: 'settings-sheet system-settings', onClose: close });
      view.foot.remove();
      const head = view.sheet.querySelector('.sheet-head');
      const heading = head.querySelector('.sheet-title');
      heading.tabIndex = -1;
      const back = button('', { title: t('settings.back') });
      back.className = 'ui-icon settings-back';
      back.innerHTML = icons.chevronLeft;
      head.prepend(back);

      const layout = element('div', 'settings-layout');
      const sidebar = element('div', 'settings-sidebar');
      const nav = element('nav', 'settings-nav');
      nav.setAttribute('aria-label', t('settings.categories'));
      sidebar.append(nav);
      head.after(layout);
      layout.append(sidebar, view.body);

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
      preferences = createChatPreferences({ ui, request, status, appearance });
      const customProviders = PiCustomProviders.create({
        ui, request,
        reloadModels: () => Promise.all([accounts.refreshChat(), preferences?.refreshModels()]),
      });

      const categories = [
        { id: 'accounts', name: t('settings.accounts'), icon: icons.user, sections: [providers, customProviders.section, preferences.defaultModel] },
        { id: 'agent', name: t('agentSettings.title'), icon: icons.ai, sections: agentSettings.sections },
        { id: 'appearance', name: t('settings.appearance'), icon: icons.systemTheme, sections: preferences.appearanceSections },
        { id: 'security', name: t('site.security'), icon: icons.shieldCheck, sections: [security] },
        { id: 'updates', name: t('update.title'), icon: icons.download, sections: [updates] },
      ].map(({ id, name, icon, sections }) => {
        const page = element('div', 'settings-page');
        page.id = 'settings-page-' + id;
        page.dataset.category = id;
        page.append(...sections);
        const item = element('button', 'settings-nav-item ui-nav-row');
        item.type = 'button';
        item.dataset.category = id;
        item.setAttribute('aria-controls', page.id);
        const glyph = element('span', 'settings-nav-icon');
        glyph.innerHTML = icon;
        const arrow = element('span', 'settings-nav-arrow');
        arrow.innerHTML = icons.chevronRight;
        item.append(glyph, element('span', 'settings-nav-label', name), arrow);
        nav.append(item);
        view.body.append(page);
        return { id, name, item, page };
      });

      let selected = categories[0];
      let detailOpen = false;
      function syncLayout() {
        const showDetail = compact.matches && detailOpen;
        layout.classList.toggle('settings-detail', showDetail);
        sidebar.hidden = showDetail;
        view.body.hidden = compact.matches && !showDetail;
        back.hidden = !showDetail;
        heading.textContent = showDetail ? selected.name : title;
        for (const category of categories) {
          category.page.hidden = category !== selected;
          if (category === selected && !compact.matches) category.item.setAttribute('aria-current', 'page');
          else category.item.removeAttribute('aria-current');
        }
        agentSettings.setVisible(selected.id === 'agent' && !view.body.hidden);
      }

      for (const category of categories) {
        category.item.onclick = () => {
          selected = category;
          detailOpen = true;
          syncLayout();
          view.body.scrollTop = 0;
          if (compact.matches) heading.focus({ preventScroll: true });
        };
      }
      back.onclick = () => {
        detailOpen = false;
        syncLayout();
        selected.item.focus({ preventScroll: true });
      };
      view.sheet.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || back.hidden || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        back.click();
      });
      const syncViewport = () => {
        const active = document.activeElement;
        const openPicker = view.body.querySelector('.custom-sel[aria-expanded="true"]');
        if (compact.matches && (view.body.contains(active) || view.back.inert || openPicker)) detailOpen = true;
        if (openPicker) closeSelect();
        syncLayout();
        if (openPicker) openPicker.focus({ preventScroll: true });
        else if (!compact.matches && active === back) selected.item.focus({ preventScroll: true });
        else if (sidebar.hidden && sidebar.contains(active)) heading.focus({ preventScroll: true });
      };
      compact.addEventListener('change', syncViewport);
      stopListening = () => compact.removeEventListener('change', syncViewport);
      syncLayout();
      dismiss = view.open({ focus: heading, fallback: () => trigger });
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

    trigger.onclick = open;
    return { open, close, refreshModels: () => preferences?.refreshModels(), refreshAgent: agentSettings.refresh,
      get opened() { return !!dismiss; } };
  },
};
