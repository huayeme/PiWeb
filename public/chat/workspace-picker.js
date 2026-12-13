import { apiAcknowledged, expectApiJson, readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function openWorkspacePicker({ ui, request: chatFetch, data: appData, workspace, closeNav, trigger, refreshSessions, onTrustChange }) {
  const currentWorkspaceId = workspace.id;
  const { shortPath } = ui;
  const c = ui.components;
  const view = c.modal({ title: t('workspace.switch'), className: 'workspace-picker ui-dialog' });
  const { dialog } = view;
  let busy = false, entries = [], prepared = null;

  const list = ui.element('div', 'workspace-picker-list');
  const history = c.section(t('workspace.history'));
  const search = c.searchField({ label: t('workspace.searchLabel'), placeholder: t('workspace.searchPlaceholder'), onChange: () => render() });
  search.root.classList.add('workspace-picker-search');
  history.append(search.root, list);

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
  const current = c.section(t('workspace.trustTitle'));
  current.classList.add('workspace-trust');
  const trust = c.group();
  current.append(trust);
  view.body.append(history, manual, current);

  const trustRoute = '/api/workspace/pi-resources';
  async function loadTrust() {
    trust.replaceChildren(ui.element('div', 'ui-loading', t('common.loading')));
    try {
      const data = await expectApiJson(await chatFetch(trustRoute), {
        validate: value => typeof value.trusted === 'boolean',
      });
      if (!dialog.open) return;
      const choices = [[true, 'resources.trust'], [false, 'resources.block'], [null, 'resources.inherit']];
      const buttons = choices.filter(([value]) => value !== data.trustOverride).map(([value, label]) => {
        const button = c.button(t(label), {disabled:busy, onClick:() => saveTrust(value)});
        button.dataset.trust = value === null ? 'inherit' : String(value);
        return button;
      });
      trust.replaceChildren(c.field(t(data.trusted ? 'resources.trusted' : 'resources.blocked'), {
        control:c.toolbar(...buttons),
      }).item);
      if (data.inheritedOverrides) trust.append(ui.element('p', 'ui-note', t('workspace.legacyOverrides')));
    } catch (error) {
      if (dialog.open) trust.replaceChildren(ui.element('p', 'ui-error', error.message),
        c.button(t('common.retry'), {disabled:busy, onClick:loadTrust}));
    }
  }

  async function saveTrust(value) {
    if (busy) return;
    setBusy(true);
    try {
      if (value === true && !await ui.confirmText(t('resources.trustConfirm'), {
        title:t('workspace.trustTitle'), okText:t('resources.trust'),
      })) return;
      await expectApiJson(await chatFetch(trustRoute, {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({action:'trust', value}),
      }), {validate:apiAcknowledged});
      void onTrustChange();
      if (dialog.open) await loadTrust();
    } catch (error) { showError(error.message); }
    finally { setBusy(false); }
  }

  async function renameWorkspace() {
    if (busy) return;
    const current = entries.find(entry => entry.id === currentWorkspaceId);
    if (!current) return;
    const value = await ui.prompt(t('workspace.name'), current.label);
    if (value === null || !dialog.open) return;
    const name = value.trim();
    if (name === current.label) return;
    if (!name || name.length > PiChatRules.workspaceNameLength) {
      showError(t('common.nameError', {limit:PiChatRules.workspaceNameLength}));
      return;
    }
    setBusy(true);
    try {
      await expectApiJson(await chatFetch('/api/dirs/rename', {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({workspaceId:currentWorkspaceId, name}),
      }), {fallback:'workspace.renameFailed', validate:apiAcknowledged});
      current.label = name;
      await refreshSessions();
    } catch (error) { showError(error.message); }
    finally { setBusy(false); render(); }
  }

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
    browseTimer = window.setTimeout(() => { void loadBrowse(input.value); }, 100);
  };

  function openTab(entry, retry = false) {
    const url = new URL('/', location.origin);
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
    openTab({ dir, id: result.workspaceId, action });
  }

  function render() {
    if (prepared && prepared.action !== open) clearPrepared();
    const query = search.input.value.trim().toLocaleLowerCase();
    const matches = entries.filter(entry => !query ||
      `${entry.label} ${entry.dir} ${shortPath(entry.dir)}`.toLocaleLowerCase().includes(query));
    list.replaceChildren();
    for (const entry of matches) {
      const row = ui.element('div', 'workspace-picker-row');
      const select = c.button('', { disabled: busy, onClick: event => {
        if (entry.id === currentWorkspaceId) { dialog.close(); return; }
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
      if (entry.id && entry.id === currentWorkspaceId) {
        select.setAttribute('aria-current', 'true');
        const rename = ui.element('button', 'ui-icon workspace-rename');
        rename.type = 'button';
        rename.disabled = busy;
        rename.title = rename.ariaLabel = t('workspace.rename');
        rename.innerHTML = ui.icons.rename;
        rename.onclick = renameWorkspace;
        row.append(rename);
      }
      list.append(row);
    }
    if (!matches.length) list.append(ui.element('div', 'ui-empty', query ? t('workspace.noMatch') : t('workspace.noHistory')));
  }

  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  view.close.onclick = () => { if (!busy) dialog.close(); };
  input.addEventListener('input', () => { clearPrepared(); scheduleBrowse(); });
  dialog.addEventListener('close', () => {
    clearTimeout(browseTimer);
    browseVersion++;
    view.back.remove();
    const focus = trigger?.isConnected ? trigger : document.querySelector('.workspace-switch');
    focus?.focus({ preventScroll: true });
  }, { once: true });
  view.open();
  void loadTrust();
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
        openWorkspacePicker({ ui, request: chatFetch, data: appData, workspace, closeNav, trigger, refreshSessions, onTrustChange });
      },
    }));
    list.replaceChildren(failure);
  });
}
