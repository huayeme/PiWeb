import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { PiPromptSettings } from './prompt-settings.js';
import { PiSettingsPresentation } from './settings-presentation.js';
import { PiCustomProviders } from './custom-providers.js';
import { appendAccountSettings } from './account-settings.js';
import { appendMemoryLimitSettings, appendSiteSecuritySettings, appendUpdateSettings } from './site-security-settings.js';
import { createSettingsControls, norm, sameV } from './settings-controls.js';
import { createSettingsPageHost } from './settings-page-host.js';
import { piResourcesPage } from './pi-resources.js';

export const PiSettingsUI = (() => {
  function create({
    ui,
    appearanceRows = () => [],
    request: chatFetch,
    data: appData,
    accounts,
    status: setStatus,
    reloadModels: loadModels,
    reloadCommands: loadCommands,
    updateInputDeviceSetting,
    updateThinkingVisibility,
    updateToolPanelDefault = () => {},
  }) {
    const $ = selector => document.querySelector(selector);
    const { icons: ICON, confirm: askConfirm } = ui;
    const { pages, groups, decorate } = PiSettingsPresentation;
    const resetGroups = {
      all: () => true,
      view: spec => spec.owner === 'piweb',
      model: spec => ['model','tuning','cache'].includes(spec.group),
      resources: spec => spec.group === 'extensions',
      runtime: spec => spec.owner === 'pi' && !['model','tuning','cache','extensions'].includes(spec.group),
    };
    const pageById = new Map(pages.map(page => [page.id, page]));
    const compact = matchMedia('(max-width:760px)');

    let SET = null, draft = {}, sheet = null, rebuildAllSettings = null, pageHost = null, dismissSettingsOverlay = null;
    let closing = false, saving = false, syncNavSelection = null;
    let pendingPiNotice = null;
    const invalidFields = new Map();
    let onValidationChange = () => {};
    function piSettingsState(pending) {
      if (!pendingPiNotice?.isConnected) return;
      const wasPending = pendingPiNotice.dataset.pending === 'true';
      pendingPiNotice.dataset.pending = String(!!pending);
      pendingPiNotice.textContent = pending ? t('settings.piPending') : wasPending ? t('settings.piApplied') : '';
      pendingPiNotice.hidden = !pendingPiNotice.textContent;
    }
    compact.addEventListener('change', () => syncNavSelection?.());

    const pendingSettings = () => SET?.settings.filter(s => !sameV(draft[s.key], SET.saved[s.key])) ?? [];
    const { buildRow, isSet } = createSettingsControls({
      ui,
      getSet: () => SET,
      getDraft: () => draft,
      getModels: () => globalModels,
      invalidFields,
      onValidationChange: () => onValidationChange(),
    });
    let globalModels = [];
    async function loadGlobalModels() {
      const result = await expectApiJson(await chatFetch('/api/settings/models'), { validate:data => Array.isArray(data.models) });
      globalModels = result.models;
    }

    async function requestCloseSettings() {
      if (!sheet || closing || saving) return;
      const changes = SET?.settings.filter(s => invalidFields.has(s.key) || pendingSettings().includes(s)) || [];
      if (!changes.length) { closeSettings(); return; }
      closing = true;
      try {
        const abandon = await ui.confirmText(t('settings.unsavedItems', { items: changes.map(s => `• ${s.label}`).join('\n') }), {
          title: t('manage.discardTitle'),
          okText: t('manage.discardOk'),
          cancelText: t('common.keepEditing'),
          danger: true,
        });
        if (abandon) closeSettings();
      } finally { closing = false; }
    }

    function closeSettings() {
      accounts.close(true);
      pageHost = null;
      syncNavSelection = null;
      dismissSettingsOverlay?.(true);
      dismissSettingsOverlay = null;
      sheet = null;
      SET = null;
      draft = {};
      invalidFields.clear();
      onValidationChange = () => {};
      rebuildAllSettings = null;
    }

    function settingsLoading() {
      const node = ui.element('div', 'settings-loading');
      const status = ui.element('span', 'ui-skeleton-status', t('common.loading'));
      status.setAttribute('role', 'status');
      const shape = ui.element('div', 'ui-skeleton');
      shape.setAttribute('aria-hidden', 'true');
      shape.innerHTML = '<span class="ui-skeleton-bar settings-skeleton-heading"></span>'
        + '<div class="settings-skeleton-row"><div><span class="ui-skeleton-bar"></span><span class="ui-skeleton-bar"></span></div><span class="ui-skeleton-bar settings-skeleton-control"></span></div>'.repeat(4);
      node.append(status, shape);
      return node;
    }

    function openSettings(target) {
      if (sheet) return;

      const { back, sheet: windowEl, body, foot, search, open } = ui.components.sheet({
        title: t('settings.title'),
        search: true,
        onClose: requestCloseSettings,
        className: 'settings-sheet',
      });
      const head = windowEl.querySelector('.sheet-head');
      const backButton = ui.components.button(t('common.back'));
      backButton.className = 'ui-icon settings-back';
      backButton.innerHTML = ICON.chevronLeft;
      backButton.setAttribute('aria-label', t('common.back'));
      head.prepend(backButton);
      const title = head.querySelector('.sheet-title');
      const windowTitle = ui.element('span', 'settings-window-title', title.textContent);
      const detailTitle = ui.element('span', 'settings-detail-title');
      windowTitle.tabIndex = detailTitle.tabIndex = -1;
      title.replaceChildren(windowTitle, detailTitle);
      const layout = ui.element('div', 'settings-layout');
      const sidebar = ui.element('div', 'settings-sidebar');
      const nav = ui.element('nav', 'settings-nav');
      nav.setAttribute('aria-label', t('settings.categories'));
      sidebar.append(windowEl.querySelector('.sheet-search'), nav);
      layout.append(sidebar, body);
      head.after(layout);
      const content = ui.element('div', 'ui-preferences settings-content');
      const searchHeading = ui.element('h2', 'settings-heading', t('settings.searchResults'));
      searchHeading.hidden = true;
      pendingPiNotice = ui.element('p', 'set-note settings-scope-note');
      pendingPiNotice.setAttribute('role', 'status');
      pendingPiNotice.hidden = true;
      content.append(ui.element('p', 'set-note settings-scope-note', t('settings.scope.global')), pendingPiNotice, searchHeading);
      body.append(content);

      const note = ui.element('div', 'foot-note');
      note.setAttribute('role', 'status');
      const reset = ui.components.button(t('settings.resetDefault'), { kind: 'danger', disabled: true });
      let refreshResetScope = () => {};
      const resetScope = ui.components.select({
        label:t('settings.resetScope'),
        options:Object.keys(resetGroups).map(value => ({value, text:t(`settings.resetGroup.${value}`)})),
        value:'all', onChange:() => refreshResetScope(),
      });
      const save = ui.components.button(t('common.save'), { kind: 'primary', disabled: true });
      foot.append(note, save);
      foot.hidden = true;

      const loading = settingsLoading();
      const none = ui.element('div', 'ui-empty', t('settings.noMatch'));
      const sections = [];
      const rowGroups = new Map();
      for (const [id, [titleKey, pageId, scopeKey]] of Object.entries(groups)) {
        const groupTitle = titleKey ? t(titleKey) : '';
        const section = ui.components.section(groupTitle, { note: scopeKey ? t(scopeKey) : '' });
        const rows = ui.components.group();
        section.append(rows);
        content.append(section);
        sections.push({ section, page: pageById.get(pageId), groupTitle, scopeKey, head: section.querySelector('.set-sec-head') });
        rowGroups.set(id, rows);
      }
      content.append(loading, none);
      let selected = pages[0];
      const buttons = new Map();
      const searchResults = () => search.value.trim().toLowerCase();
      const applySearch = () => {
        const q = searchResults();
        layout.classList.toggle('settings-searching', !!q);
        searchHeading.hidden = !q;
        detailTitle.textContent = t(selected.title);
        const pending = loading.isConnected;
        let visible = 0;
        for (const { section, page, groupTitle, scopeKey, head: secHead } of sections) {
          const category = t(page.title);
          const groupHit = !!q && [groupTitle, category].some(text => text.toLowerCase().includes(q));
          secHead.hidden = !q && !groupTitle && !scopeKey;
          secHead.firstElementChild.hidden = !q && !groupTitle;
          secHead.firstElementChild.textContent = q
            ? (groupTitle ? t('settings.searchPath', { category, group: groupTitle }) : category)
            : groupTitle;
          let shown = false;
          for (const row of section.querySelectorAll('.set-item')) {
            const providers = [...row.querySelectorAll('.acc-row .an')].map(node => node.textContent);
            const hit = !q || groupHit || [row.dataset.text, ...providers].join(' ').toLowerCase().includes(q);
            row.toggleAttribute('data-search-hidden', !hit);
            if (hit && !row.hidden) shown = true;
          }
          section.hidden = pending || !shown || (!q && page !== selected);
          if (!section.hidden) visible++;
        }
        none.hidden = pending || !q || visible > 0;
      };
      function syncCurrentPage() {
        const current = !compact.matches || layout.classList.contains('settings-detail') ? selected.id : null;
        for (const [id, button] of buttons) {
          if (id === current) button.setAttribute('aria-current', 'page');
          else button.removeAttribute('aria-current');
        }
      }
      function select(page, { focus = true } = {}) {
        selected = page;
        layout.classList.add('settings-detail');
        syncCurrentPage();
        if (search.value) {
          search.value = '';
          search.dispatchEvent(new Event('input', { bubbles: true }));
        } else applySearch();
        body.scrollTop = 0;
        if (focus && compact.matches) detailTitle.focus({ preventScroll: true });
      }
      for (const page of pages) {
        if (page.startsGroup) {
          const divider = ui.element('div', 'settings-nav-divider');
          divider.setAttribute('aria-hidden', 'true');
          nav.append(divider);
        }
        const button = ui.element('button', 'settings-nav-item ui-nav-row');
        button.type = 'button';
        const icon = ui.element('span', 'settings-nav-icon');
        icon.innerHTML = ICON[page.icon];
        const arrow = ui.element('span', 'settings-nav-arrow');
        arrow.innerHTML = ICON.chevronRight;
        button.append(icon, ui.element('span', '', t(page.title)), arrow);
        button.onclick = () => select(page);
        nav.append(button);
        buttons.set(page.id, button);
      }
      syncNavSelection = syncCurrentPage;
      syncCurrentPage();
      backButton.onclick = () => {
        layout.classList.remove('settings-detail');
        syncCurrentPage();
        buttons.get(selected.id).focus({ preventScroll: true });
      };
      search.oninput = () => { applySearch(); body.scrollTop = 0; };
      windowEl.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (search.value) {
          search.value = '';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          search.focus();
        } else if (compact.matches && layout.classList.contains('settings-detail')) backButton.click();
        else return;
        event.preventDefault();
        event.stopPropagation();
      });
      sheet = back;
      pageHost = createSettingsPageHost(windowEl, ui);
      accounts.attachHost(pageHost);

      rowGroups.get('display').append(...appearanceRows());
      appendAccountSettings(rowGroups.get('account'), { ui, request: chatFetch });
      accounts.append(rowGroups.get('accounts'), { onListChange: applySearch });
      PiCustomProviders.append(rowGroups.get('customProviders'), {
        ui,
        request: chatFetch,
        onListChange: applySearch,
        reloadModels: async () => {
          await Promise.allSettled([loadModels(), loadGlobalModels()]);
          if (sheet === back) rebuildAllSettings?.();
        },
      });
      rowGroups.get('prompts').append(PiPromptSettings.systemRow({ request: chatFetch }));
      const resources = piResourcesPage({ request:chatFetch, global:true });
      const openResources = ui.components.button(t('resources.title'), { onClick:() => {
        const view = ui.components.modal({ title:t('resources.title'), onClose:() => {
          if (!resources.busy()) view.dialog.close();
        } });
        view.body.append(resources.page);
        view.dialog.addEventListener('close', () => view.back.remove(), { once:true });
        view.open();
        void resources.load();
      } });
      const resourceRow = ui.components.field(t('resources.title'), { inline:true, control:openResources }).item;
      resourceRow.dataset.text = t('resources.title');
      rowGroups.get('extensions').append(resourceRow);
      appendSiteSecuritySettings(rowGroups.get('security'), { ui, request: chatFetch, getPageHost: () => pageHost });
      appendMemoryLimitSettings(rowGroups.get('system'), { ui, request: chatFetch, onVisibilityChange: applySearch });
      appendUpdateSettings(rowGroups.get('updates'), { ui, request: chatFetch });

      const { item: resetRow } = ui.components.field(t('settings.resetScope'), {
        inline:true, control:ui.components.toolbar(resetScope, reset),
      });
      resetRow.dataset.text = [t('settings.resetScope'), reset.textContent].join(' ');
      const resetStatus = ui.element('p', 'set-desc settings-reset-status', t('common.loading'));
      resetStatus.setAttribute('role', 'status');
      const resetList = ui.element('ul', 'settings-reset-list');
      resetList.hidden = true;
      resetRow.append(resetStatus, resetList);
      rowGroups.get('reset').append(resetRow);

      if (target?.page && pageById.has(target.page)) select(pageById.get(target.page), { focus: false });
      else applySearch();
      const initialFocus = compact.matches ? (target?.page ? detailTitle : windowTitle) : buttons.get(selected.id);
      dismissSettingsOverlay = open({ focus: initialFocus, fallback: () => $('#nav') });

      (async () => {
        let data;
        try {
          const [settings] = await Promise.all([appData.read('settings'), loadGlobalModels().catch(() => {})]);
          data = decorate(settings);
        }
        catch (e) { data = { error: t('settings.readFailed') + e.message }; }
        if (sheet !== back) return;
        loading.remove();
        if (data.error) {
          resetStatus.textContent = t('settings.resetUnavailable');
          note.textContent = data.error;
          note.classList.add('ui-error');
          note.setAttribute('role', 'alert');
          foot.hidden = false;
          save.hidden = true;
          applySearch();
          return;
        }
        refreshResetScope = fillSettings(data, { rowGroups, reset, resetScope, resetStatus, resetList, foot, note, save, applySearch });
        if (target?.key && selected.id === target.page && !search.value && document.activeElement === initialFocus) {
          const row = [...content.querySelectorAll('[data-key]')].find(node => node.dataset.key === target.key);
          if (row) {
            row.tabIndex = -1;
            row.focus({ preventScroll: true });
            row.scrollIntoView({ block: 'center' });
          }
        }
      })();
    }

    function fillSettings(data, { rowGroups, reset, resetScope, resetStatus, resetList, foot, note: footNote, save: okBtn, applySearch }) {
      updateInputDeviceSetting(data.flat?.detectInputDevice ?? data.values?.detectInputDevice);
      updateThinkingVisibility(data.flat?.showThinking ?? data.values?.showThinking);
      updateToolPanelDefault(data.flat?.toolPanelDefault ?? data.values?.toolPanelDefault);
      SET = data;
      piSettingsState(data.pendingPi);
      SET.saved = JSON.parse(JSON.stringify(data.flat || {}));
      draft = JSON.parse(JSON.stringify(SET.saved));

      const affected = () => SET.settings.filter(s => (resetGroups[resetScope.value] || resetGroups.all)(s) &&
        (norm(SET.saved[s.key]) !== undefined || isSet(s) || invalidFields.has(s.key)));
      const refreshReset = () => {
        const settings = affected();
        reset.disabled = saving || !settings.length;
        resetScope.disabled = saving;
        resetStatus.textContent = !settings.length
          ? t('settings.resetNone')
          : t('settings.resetAffected', { n: settings.length });
        resetList.replaceChildren(...settings.map(s => {
          const category = t(pageById.get(groups[s.group][1]).title);
          return ui.element('li', '', t('settings.searchPath', { category, group: s.label }));
        }));
        resetList.hidden = !settings.length;
      };
      const refreshFoot = () => {
        refreshReset();
        const n = pendingSettings().length;
        okBtn.disabled = saving || n === 0 || invalidFields.size > 0;
        okBtn.textContent = n ? t('settings.saveCount', { n }) : t('common.save');
        foot.hidden = n === 0 && !invalidFields.size;
        footNote.textContent = invalidFields.size ? t('settings.fixInvalid') : '';
        footNote.classList.remove('err');
      };
      onValidationChange = refreshFoot;

      const renderRows = () => {
        for (const rows of rowGroups.values()) {
          for (const row of rows.querySelectorAll(':scope > [data-key]')) row.remove();
        }
        for (const s of SET.settings) {
          if (s.key === 'defaultProvider') continue;
          const row = buildRow(s, refreshFoot);
          row.dataset.text = [s.label, s.desc, s.example, s.key].filter(Boolean).join(' ');
          rowGroups.get(s.group).append(row);
        }
        applySearch();
      };
      rebuildAllSettings = renderRows;

      reset.onclick = async () => {
        const targets = affected();
        if (saving || !targets.length) return;
        const yes = await askConfirm(
          t('settings.resetDefault'),
          `${t('settings.resetGroupConfirm', {group:t(`settings.resetGroup.${resetScope.value}`), n:targets.length})} ${t('settings.resetScopeDesc')}`,
          t('settings.resetDefault'),
          { danger: true },
        );
        if (!yes || !reset.isConnected || saving) return;
        const remove = targets.filter(s => norm(SET.saved[s.key]) !== undefined).map(s => s.key);
        const clearDraft = () => {
          for (const {key} of targets) {
            invalidFields.delete(key);
            delete draft[key];
          }
        };
        if (!remove.length) {
          clearDraft();
          renderRows();
          refreshFoot();
          ui.showNotice(t('settings.resetDone'), { level: 'success' });
          return;
        }
        saving = true;
        reset.disabled = true;
        resetScope.disabled = true;
        okBtn.disabled = true;
        let r;
        try {
          r = await expectApiJson(await chatFetch('/api/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ patch:{}, remove, base:Object.fromEntries(remove.map(key => [key, SET.saved[key] ?? null])) }),
          }), { validate: apiAcknowledged });
        } catch (e) {
          r = { error: e.message };
        }
        saving = false;
        if (!reset.isConnected) return;
        if (r.error) {
          refreshFoot();
          ui.showNotice(r.error, { level: 'error' });
          return;
        }
        updateInputDeviceSetting(r.values?.detectInputDevice);
        updateThinkingVisibility(r.values?.showThinking);
        updateToolPanelDefault(r.values?.toolPanelDefault);
        for (const key of remove) delete SET.saved[key];
        clearDraft();
        renderRows();
        refreshFoot();
        piSettingsState(r.pendingPi);
        ui.showNotice(t(r.pendingPi ? 'settings.piPending' : 'settings.resetDone'), { level: 'success' });
        if (r.piChanged) {
          await loadModels();
          await loadCommands();
        }
      };

      renderRows();
      refreshFoot();

      okBtn.onclick = async () => {
        const changes = pendingSettings();
        if (saving || !changes.length || invalidFields.size) return;
        saving = true;
        refreshReset();
        const patch = {}, remove = [];
        for (const s of changes) {
          const v = norm(draft[s.key]);
          if (v === undefined) remove.push(s.key);
          else patch[s.key] = v;
        }
        okBtn.disabled = true;
        okBtn.textContent = t('settings.saving');
        let r;
        try {
          r = await expectApiJson(await chatFetch('/api/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ patch, remove, base:Object.fromEntries(changes.map(({key}) => [key, SET.saved[key] ?? null])) }),
          }), { validate: apiAcknowledged });
        } catch (e) {
          r = { error: e.message };
        }
        saving = false;
        if (!okBtn.isConnected) return;
        if (r.error) {
          refreshFoot();
          ui.showNotice(r.error, { level: 'error' });
          return;
        }
        updateInputDeviceSetting(r.values?.detectInputDevice);
        updateThinkingVisibility(r.values?.showThinking);
        updateToolPanelDefault(r.values?.toolPanelDefault);
        for (const {key} of changes) {
          const applied = key.split('.').reduce((value, part) => value?.[part], r.values);
          const submitted = patch[key];
          if (sameV(draft[key], submitted)) draft[key] = applied;
          if (applied === undefined) delete SET.saved[key];
          else SET.saved[key] = applied;
        }
        if (pendingSettings().length) refreshFoot();
        else closeSettings();
        ui.showNotice(t(r.pendingPi ? 'settings.piPending' : 'settings.saved'), { level: 'success' });
        if (r.piChanged) {
          await loadModels();
          await loadCommands();
        }
      };
      return refreshReset;
    }

    $('#settings').onclick = () => openSettings();
    const logout = $('#siteLogout');
    logout.onclick = () => logoutFromSite(logout);
    async function logoutFromSite(button) {
      if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
      button.disabled = true;
      try {
        const result = await chatFetch('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
      } catch { setStatus('notice', t('site.tryAgain')); button.disabled = false; }
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape') accounts.close(true); });

    return { open: openSettings, close: requestCloseSettings, piSettingsState, get opened() { return !!sheet; } };
  }
  return { create };
})();
