import { apiAcknowledged, expectApiJson, readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiLocalPrefs } from '../core/local-prefs.js';
import { PiChatRules } from '../../shared/chat-rules.js';

const HIDDEN_HISTORY_KEY = 'pi-workspace-hidden-history';

export function openWorkspacePicker({ ui, request: chatFetch, data: appData, currentWorkspaceId, workspacePage, closeNav, trigger }) {
  const { shortPath } = ui;
  const c = ui.components;
  const view = c.modal({ title: t('workspace.switch'), className: 'workspace-picker ui-dialog' });
  const { dialog } = view;
  let busy = false, expanded = false, entries = [], prepared = null;
  const savedHidden = PiLocalPrefs.getJson(HIDDEN_HISTORY_KEY, []);
  let hidden = new Set(Array.isArray(savedHidden) ? savedHidden : []);

  const list = ui.element('div', 'workspace-picker-list');
  const history = c.section(t('workspace.history'));
  const more = c.button(t('workspace.expandAll'), { onClick: () => { expanded = !expanded; render(); more.focus(); } });
  const search = c.searchField({ label: t('workspace.searchLabel'), placeholder: t('workspace.searchPlaceholder'), onChange: () => render() });
  search.root.classList.add('workspace-picker-search');
  history.append(search.root, list, more);

  const input = c.input({ label: t('workspace.pathLabel'), placeholder: t('workspace.pathPlaceholder') });
  input.spellcheck = false;
  const manualTitle = t('workspace.openOther');
  const manual = c.section(manualTitle);
  const form = ui.element('form', 'workspace-picker-form');
  form.setAttribute('aria-label', manualTitle);
  const open = c.button('', { kind: 'primary', type: 'submit' });
  const openLabel = ui.element('span', '', t('common.open'));
  open.append(openLabel);
  form.append(input, open);
  const browse = ui.element('div', 'workspace-browse');
  browse.hidden = true;
  const browseList = ui.element('div', 'workspace-browse-list');
  browse.append(browseList);
  manual.append(form, browse);
  form.addEventListener('submit', event => { event.preventDefault(); void openWorkspace(input.value, open); });
  view.body.classList.add('ui-preferences');
  view.body.append(history, manual);

  const setBusy = value => {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    for (const button of dialog.querySelectorAll('button')) button.disabled = value;
    input.disabled = value;
    search.input.disabled = value;
  };
  const showError = text => ui.showNotice(text, { level: 'error' });
  const clearPrepared = () => { prepared = null; openLabel.textContent = t('common.open'); };
  let browseVersion = 0, browseTimer = 0;
  const clearBrowse = () => {
    clearTimeout(browseTimer);
    browseVersion++;
    browse.hidden = true;
    browseList.replaceChildren();
  };
  const renderBrowse = data => {
    const items = data.entries || [];
    browseList.replaceChildren();
    for (const entry of items) {
      const item = ui.element('button', 'workspace-browse-item ui-nav-row');
      item.type = 'button';
      item.disabled = busy;
      const icon = ui.element('span', 'ui-icon');
      icon.innerHTML = ui.icons.folder;
      const label = ui.element('span', 'workspace-browse-name', shortPath(entry.path));
      item.append(icon, label);
      item.title = entry.path;
      item.onclick = () => {
        if (busy) return;
        clearPrepared();
        input.value = entry.path;
        input.focus();
        void loadBrowse(entry.path);
      };
      browseList.append(item);
    }
    if (!items.length) {
      if (!data.exists && input.value.trim()) {
        browseList.append(ui.element('div', 'workspace-browse-empty', t('workspace.newDirHint')));
        browse.hidden = false;
      } else {
        browse.hidden = true;
      }
      return;
    }
    browse.hidden = false;
  };

  async function loadBrowse(rawPath) {
    const query = String(rawPath || '').trim();
    if (!query) { clearBrowse(); return; }
    const version = ++browseVersion;
    try {
      const url = `/api/dirs/browse?path=${encodeURIComponent(query)}`;
      const response = await chatFetch(url);
      const data = await expectApiJson(response, { fallback: 'workspace.openFailed' });
      if (!dialog.open || version !== browseVersion) return;
      renderBrowse(data);
    } catch {
      if (!dialog.open || version !== browseVersion) return;
      browse.hidden = true;
      browseList.replaceChildren();
    }
  }

  const scheduleBrowse = () => {
    clearTimeout(browseTimer);
    if (!input.value.trim()) { clearBrowse(); return; }
    browseTimer = setTimeout(() => { void loadBrowse(input.value); }, 100);
  };

  function openTab(entry, retry = false) {
    const target = window.open(workspacePage(entry.id), '_blank');
    if (!target) {
      prepared = entry;
      const manualOpen = entry.action === open;
      if (manualOpen) openLabel.textContent = t('workspace.openTab');
      entry.action.focus();
      showError(t(retry ? 'workspace.popupBlocked' : manualOpen ? 'workspace.popupRetry' : 'workspace.popupRetryHistory'));
      return;
    }
    target.opener = null;
    dialog.close();
    closeNav();
    if (hidden.delete(entry.dir) && !PiLocalPrefs.setJson(HIDDEN_HISTORY_KEY, [...hidden])) {
      showError(t('workspace.historySaveFailed'));
    }
  }

  async function openWorkspace(value, action, { create = false } = {}) {
    if (busy) return;
    const dir = value.trim();
    if (!create && prepared?.action === action && prepared.dir === dir) { openTab(prepared, true); return; }
    clearPrepared();
    if (!dir) { showError(t('workspace.needPath')); input.focus(); return; }
    setBusy(true);
    if (action === open) openLabel.textContent = t(create ? 'workspace.creating' : 'workspace.checking');
    let result, error, missingPath = null;
    try {
      // History entries can disappear too. Registration validates the directory before returning its ID.
      const response = await chatFetch('/api/dirs/add', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(create ? { dir, create: true } : { dir }),
      });
      if (!response.ok && action === open && !create) {
        const data = await readApiJson(response, { fallback: 'workspace.openFailed' });
        if (data.code === 'DIR_NOT_FOUND') missingPath = data.path || dir;
        else error = data.error || t('workspace.openFailed');
      } else {
        result = await expectApiJson(response, {
          fallback: 'workspace.openFailed',
          validate: data => apiAcknowledged(data) && typeof data.workspaceId === 'string' && !!data.workspaceId,
        });
      }
    } catch (failure) { error = failure.message; }
    if (!dialog.open) return;
    setBusy(false);
    clearPrepared();
    if (missingPath) {
      const confirmed = await ui.confirmText(
        t('workspace.createConfirm', { path: shortPath(missingPath) }),
        { title: t('workspace.createTitle'), okText: t('workspace.createOk') },
      );
      if (!dialog.open) return;
      if (confirmed) return openWorkspace(dir, action, { create: true });
      input.focus();
      return;
    }
    if (error) { showError(error); (action === open ? input : action).focus(); return; }
    openTab({ dir, id: result.workspaceId, action });
  }

  function render() {
    if (prepared && prepared.action !== open) clearPrepared();
    const query = search.input.value.trim().toLocaleLowerCase();
    const matches = entries.filter(entry => ((entry.id && entry.id === currentWorkspaceId) || !hidden.has(entry.dir)) &&
      (!query || `${entry.label} ${entry.dir} ${shortPath(entry.dir)}`.toLocaleLowerCase().includes(query)));
    const limit = PiChatRules.workspaceHistoryPreview;
    const visible = query || expanded ? matches : matches.slice(0, limit);
    list.replaceChildren();
    for (const entry of visible) {
      const row = ui.element('div', 'workspace-picker-row');
      const select = c.button('', { disabled: busy, onClick: event => openWorkspace(entry.dir, event.currentTarget) });
      select.classList.add('workspace-picker-open', 'ui-nav-row');
      const icon = ui.element('span', 'ui-icon');
      icon.innerHTML = ui.icons.folder;
      const text = ui.element('span', 'workspace-picker-text');
      text.append(ui.element('span', 'workspace-picker-name', entry.label), ui.element('span', 'workspace-picker-path', shortPath(entry.dir)));
      select.append(icon, text);
      row.append(select);
      if (entry.id && entry.id === currentWorkspaceId) {
        select.setAttribute('aria-current', 'true');
        const current = ui.element('span', 'ui-icon workspace-picker-current');
        current.innerHTML = ui.icons.check;
        current.setAttribute('aria-hidden', 'true');
        row.append(current);
      } else {
        const remove = ui.element('button', 'ui-icon');
        remove.type = 'button';
        remove.disabled = busy;
        remove.title = remove.ariaLabel = t('workspace.removeHistory');
        remove.innerHTML = ui.icons.close;
        remove.onclick = async () => {
          if (!await ui.confirmText(t('workspace.removeConfirm', { label: entry.label }), { title: t('workspace.removeHistory'), okText: t('workspace.removeHistory') })) return;
          const next = new Set(hidden);
          next.add(entry.dir);
          if (!PiLocalPrefs.setJson(HIDDEN_HISTORY_KEY, [...next])) {
            showError(t('workspace.historySaveFailed'));
            return;
          }
          hidden = next;
          render();
          ui.showNotice(t('workspace.removed'), { level: 'success' });
          search.input.focus();
        };
        row.append(remove);
      }
      list.append(row);
    }
    if (!visible.length) list.append(ui.element('div', 'ui-empty', query ? t('workspace.noMatch') : t('workspace.noHistory')));
    more.hidden = !!query || matches.length <= limit;
    more.textContent = expanded ? t('workspace.collapseHistory') : t('workspace.expandAllCount', { n: matches.length });
    more.setAttribute('aria-expanded', String(expanded));
  }

  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  view.close.onclick = () => { if (!busy) dialog.close(); };
  input.addEventListener('input', () => { clearPrepared(); scheduleBrowse(); });
  dialog.addEventListener('close', () => {
    clearTimeout(browseTimer);
    browseVersion++;
    view.back.remove();
    trigger?.focus({ preventScroll: true });
  }, { once: true });
  view.open();
  const loading = ui.element('div', 'ui-loading', t('history.reading'));
  loading.setAttribute('role', 'status');
  list.append(loading);
  void appData.read('dirs').then(data => {
    if (!dialog.open) return;
    const known = new Map(data.dirs.map(entry => [entry.dir, entry]));
    for (const dir of data.suggestions || []) {
      if (!known.has(dir)) known.set(dir, { dir, label: dir.split('/').filter(Boolean).at(-1) || dir });
    }
    entries = [...known.values()].sort((a, b) => Number(b.id === currentWorkspaceId) - Number(a.id === currentWorkspaceId));
    render();
  }).catch(error => {
    if (!dialog.open) return;
    const failure = ui.element('div', 'ui-error');
    const message = ui.element('p', '', `${t('history.readFailed')} ${error.message}`);
    message.setAttribute('role', 'alert');
    failure.append(message, c.button(t('common.retry'), {
      onClick: () => {
        dialog.close();
        openWorkspacePicker({ ui, request: chatFetch, data: appData, currentWorkspaceId, workspacePage, closeNav, trigger });
      },
    }));
    list.replaceChildren(failure);
  });
}
