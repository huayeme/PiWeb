import { apiAcknowledged, expectApiJson, readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function openWorkspacePicker({ ui, request: chatFetch, data: appData, workspace, closeNav, trigger, hiddenDirectories }) {
  const currentWorkspaceId = workspace.id;
  const { shortPath } = ui;
  const c = ui.components;
  let busy = false, entries = null, prepared = null, expanded = false, defaultWorkspaceId = null;
  const view = c.modal({
    title: t('workspace.switch'), className: 'workspace-picker', sheet: false,
    onClose: () => { if (!busy) view.dialog.close(); },
  });
  const { dialog } = view;

  const list = ui.element('div', 'workspace-picker-list');
  const history = c.section(t('workspace.history'));
  const search = c.searchField({
    label:t('workspace.searchLabel'),
    placeholder:t('workspace.searchPlaceholder'),
    onChange:() => { if (entries) render(); },
  });
  search.root.classList.add('workspace-picker-search');
  const more = c.button('', {onClick:() => { expanded = !expanded; render(); more.focus(); }});
  more.classList.add('workspace-picker-more');
  more.hidden = true;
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
    browseVersion++;
    browseTimer = window.setTimeout(() => { void loadBrowse(input.value); }, 100);
  };

  function openTab(entry, retry = false) {
    const url = new URL('/', location.origin);
    url.searchParams.set('new', '1');
    url.searchParams.set('workspace', entry.id);
    const target = window.open(url.href, '_blank');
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
          validate: data => apiAcknowledged(data) && typeof data.workspaceId === 'string' && !!data.workspaceId && typeof data.dir === 'string',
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
    appData.invalidate(['dirs']);
    hiddenDirectories.delete(result.dir);
    openTab({ dir, id: result.workspaceId, action });
  }

  async function hideWorkspace(entry, button) {
    if (busy) return;
    setBusy(true);
    try {
      const accepted = await ui.confirmText(t('workspace.hideConfirm', {label:entry.label}), {
        title:t('workspace.hide'), okText:t('workspace.hide'),
      });
      if (!accepted || !dialog.open) return;
      hiddenDirectories.add(entry.dir);
      setBusy(false);
      render();
      ui.showNotice(t('workspace.hiddenInTab'), {level:'success'});
      search.input.focus({preventScroll:true});
    } finally {
      if (dialog.open) {
        setBusy(false);
        if (button.isConnected) button.focus({preventScroll:true});
      }
    }
  }

  async function changeWorkspace(entry, action) {
    if (busy) return;
    setBusy(true);
    try {
      if (action === 'remove' && !await ui.confirmText(t('workspace.removeConfirm', {label:entry.label}), {
        title:t('workspace.remove'), okText:t('workspace.remove'), danger:true,
      })) return;
      const response = await chatFetch('/api/dirs/' + action, {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({workspaceId:entry.id, ...(action === 'star' ? {starred:!entry.starred} : {})})});
      const result = await expectApiJson(response, {validate:apiAcknowledged});
      if (action === 'remove') entries = entries.filter(item => item.id !== entry.id);
      else entry.starred = result.starred;
      appData.invalidate(['dirs']);
      setBusy(false);
      render();
      search.input.focus({preventScroll:true});
    } catch (error) { showError(error.message); }
    finally { setBusy(false); }
  }

  function render() {
    if (prepared && prepared.action !== open) clearPrepared();
    const query = search.input.value.trim().toLocaleLowerCase();
    const matches = entries.filter(entry => (entry.id === currentWorkspaceId || !hiddenDirectories.has(entry.dir)) &&
      (!query || `${entry.label} ${entry.dir} ${shortPath(entry.dir)}`.toLocaleLowerCase().includes(query)))
      .sort((a, b) => Number(!!b.starred) - Number(!!a.starred) || (b.lastUsed || 0) - (a.lastUsed || 0) ||
        Number(b.id === currentWorkspaceId) - Number(a.id === currentWorkspaceId));
    const limit = PiChatRules.workspaceHistoryPreview;
    const visible = query || expanded ? matches : matches.slice(0, limit);
    list.replaceChildren();
    for (const entry of visible) {
      const row = ui.element('div', 'workspace-picker-row');
      const select = c.button('', { disabled: busy, onClick: event => {
        const action = event.currentTarget;
        void openWorkspace(entry.dir, action);
      }});
      select.classList.add('workspace-picker-open', 'ui-nav-row');
      const icon = ui.element('span', 'ui-icon');
      icon.innerHTML = ui.icons.folder;
      const text = ui.element('span', 'workspace-picker-text');
      text.append(ui.element('span', 'workspace-picker-name', entry.label), ui.element('span', 'workspace-picker-path', shortPath(entry.dir)));
      select.append(icon, text);
      row.append(select);
      const actions = ui.element('div', 'workspace-picker-actions');
      if (entry.id) {
        const star = c.button('', {disabled:busy, onClick:() => void changeWorkspace(entry, 'star')});
        star.className = 'ui-icon workspace-picker-star';
        star.title = star.ariaLabel = t(entry.starred ? 'workspace.unstar' : 'workspace.star');
        star.setAttribute('aria-pressed', String(!!entry.starred));
        star.innerHTML = ui.icons.star;
        actions.append(star);
      }
      if (entry.id === currentWorkspaceId) {
        select.setAttribute('aria-current', 'true');
        const current = ui.element('span', 'ui-icon workspace-picker-current');
        current.innerHTML = ui.icons.check;
        current.setAttribute('aria-hidden', 'true');
        actions.append(current);
      } else {
        const hide = ui.element('button', 'ui-icon workspace-picker-hide');
        hide.type = 'button';
        hide.title = hide.ariaLabel = t('workspace.hide');
        hide.disabled = busy;
        hide.innerHTML = ui.icons.close;
        hide.onclick = () => void hideWorkspace(entry, hide);
        actions.append(hide);
        if (entry.id && entry.id !== defaultWorkspaceId) {
          const remove = c.button('', {disabled:busy, onClick:() => void changeWorkspace(entry, 'remove')});
          remove.className = 'ui-icon workspace-picker-remove';
          remove.title = remove.ariaLabel = t('workspace.remove');
          remove.innerHTML = ui.icons.archive;
          actions.append(remove);
        }
      }
      row.append(actions);
      list.append(row);
    }
    if (!visible.length) list.append(ui.element('div', 'ui-empty', query ? t('workspace.noMatch') : t('workspace.noHistory')));
    more.hidden = !!query || matches.length <= limit;
    more.textContent = expanded ? t('workspace.collapseHistory') : t('workspace.expandAllCount', {n:matches.length});
    more.setAttribute('aria-expanded', String(expanded));
  }

  input.addEventListener('input', () => { clearPrepared(); scheduleBrowse(); });
  dialog.addEventListener('close', () => {
    clearTimeout(browseTimer);
    browseVersion++;
    view.back.remove();
    const focus = trigger?.isConnected ? trigger : document.querySelector('.workspace-switch');
    focus?.focus({ preventScroll: true });
  }, { once: true });
  view.open();
  void loadHistory();

  async function loadHistory() {
    const loading = ui.element('div', 'ui-loading', t('history.reading'));
    loading.setAttribute('role', 'status');
    list.replaceChildren(loading);
    try {
      let data;
      while (dialog.open) {
        const revision = appData.revision('dirs');
        try {
          data = await appData.read('dirs');
          break;
        } catch (error) {
          if (error.name !== 'AbortError' || appData.revision('dirs') === revision) throw error;
        }
      }
      if (!dialog.open) return;
      const known = new Map(data.dirs.map(entry => [entry.dir, entry]));
      for (const dir of data.suggestions || []) {
        if (!known.has(dir)) known.set(dir, { dir, label: dir.split(/[\\/]/).filter(Boolean).at(-1) || dir });
      }
      defaultWorkspaceId = data.defaultWorkspaceId;
      entries = [...known.values()];
      render();
    } catch (error) {
      if (!dialog.open) return;
      const failure = ui.element('div', 'ui-error');
      const message = ui.element('p', '', `${t('history.readFailed')} ${error.message}`);
      message.setAttribute('role', 'alert');
      failure.append(message, c.button(t('common.retry'), {onClick: () => {
        search.input.focus();
        void loadHistory();
      }}));
      list.replaceChildren(failure);
    }
  }
}
