import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { createSessionRowBuilder } from './session-row.js';
import { createSidebarShell } from './sidebar-shell.js';
import { openWorkspacePicker } from './workspace-picker.js';

export const PiWorkspaceUI = { create };

function create({ui, request, data, panelId, capabilities, onArchive, onTrustChange, status}) {
  const $ = selector => document.querySelector(selector);
  const sessionList = $('#sessions');
  let workspace = null;
  let showArchived = false, pending = false, pageVersion = 0, summaryVersion = 0;
  let page = null, pageError = '', filterTimer;
  const query = () => filter.input.value.trim();

  function closeSessionMenus() {
    sessionList.querySelectorAll('.session-menu:popover-open').forEach(menu => menu.hidePopover());
  }
  window.addEventListener('resize', closeSessionMenus);
  window.visualViewport?.addEventListener('resize', closeSessionMenus);
  window.visualViewport?.addEventListener('scroll', closeSessionMenus);
  sessionList.addEventListener('scroll', closeSessionMenus, {passive:true});
  const { closeNav } = createSidebarShell({
    openButton: $('#nav'),
    closeButton: $('#sideToggle'),
    backdrop: $('#backdrop'),
    side: $('#side'),
    onCloseNav: closeSessionMenus,
  });

  async function openSession(session) {
    try {
      await expectApiJson(await request('/api/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({id:session.id}),
      }), {fallback:'session.switchFailed', validate:apiAcknowledged});
      closeNav();
    } catch (error) { status('error', error.message); }
  }

  const sessionRow = createSessionRowBuilder({
    ui, request, openSession, onArchive,
    refreshAll: () => Promise.all([refreshSessions(), refreshHistory()]),
    setStatus: status,
  });
  const filter = ui.components.searchField({placeholder:t('sidebar.filterByName'), onChange:filterChanged});
  filter.root.hidden = true;
  const archiveToggle = ui.components.button(t('history.title'), {onClick:toggleHistory});
  archiveToggle.classList.add('sidebar-archive-toggle');
  archiveToggle.hidden = true;
  archiveToggle.setAttribute('aria-controls', 'sessions');
  archiveToggle.setAttribute('aria-pressed', 'false');
  $('#newChat').after(filter.root, archiveToggle);

  function appendGroup(container, label, sessions, empty) {
    const group = ui.element('section', 'dir-group');
    group.append(ui.element('h2', 'sidebar-section-title', t(label)));
    if (sessions.length) {
      const list = ui.element('div', 'dir-list');
      list.append(...sessions.map(sessionRow));
      group.append(list);
    } else if (empty) {
      group.append(ui.element('div', 'dir-empty', t(empty)));
    }
    container.append(group);
  }

  function paintSessionList() {
    if (!workspace) return;
    const groups = document.createDocumentFragment();
    const sessions = page?.sessions ?? [];
    const muted = pending || pageError;
    if (showArchived) {
      appendGroup(groups, 'history.title', sessions, muted ? null : query() ? 'sidebar.noNameMatch' : 'history.noneArchived');
    } else {
      const starred = sessions.filter(session => session.starred);
      if (starred.length) appendGroup(groups, 'sidebar.starred', starred);
      const empty = muted || sessions.length ? null : query() ? 'sidebar.noNameMatch' : 'workspace.noChats';
      appendGroup(groups, 'sidebar.recent', sessions.filter(session => !session.starred), empty);
    }
    if (pageError) {
      const retry = ui.components.button(t('common.retry'), {onClick:() => loadPage()});
      retry.classList.add('history-more');
      groups.append(ui.element('div', 'dir-empty', pageError), retry);
    } else if (pending) {
      const loading = ui.element('div', 'dir-empty', t('history.reading'));
      loading.setAttribute('role', 'status');
      groups.append(loading);
    } else if (page?.nextOffset != null) {
      const more = ui.components.button(t('history.loadMore'), {onClick:() => loadPage(page.nextOffset)});
      more.classList.add('history-more');
      groups.append(more);
    }
    sessionList.replaceChildren(groups);
  }

  function preserveDepth(params) {
    if (!page) return params;
    const depth = page.nextOffset ?? page.sessions.filter(session => showArchived || !session.starred).length;
    if (depth > PiChatRules.sessionListLimit) params.set('limit', depth);
    return params;
  }

  async function loadPage(offset, {preserve = false} = {}) {
    if (!workspace) return;
    const version = ++pageVersion;
    const workspaceId = workspace.id;
    pending = true;
    pageError = '';
    paintSessionList();
    try {
      const params = new URLSearchParams();
      if (showArchived) params.set('archived', '1');
      if (query()) params.set('q', query());
      if (offset != null) params.set('offset', offset);
      if (preserve) preserveDepth(params);
      const result = await data.read('dirs', {url:params.size ? '/api/dirs?' + params : '/api/dirs'});
      if (version !== pageVersion || workspace?.id !== workspaceId) return;
      const current = result.dirs.find(dir => dir.current && dir.id === workspaceId);
      if (!current) return;
      const existing = new Map((offset == null ? [] : page?.sessions || []).map(session => [session.id, session]));
      for (const session of current.sessions) existing.set(session.id, session);
      page = {...current, sessions:[...existing.values()]};
    } catch (error) {
      if (version === pageVersion && error.name !== 'AbortError') pageError = error.message;
    } finally {
      if (version === pageVersion) { pending = false; paintSessionList(); }
    }
  }

  function filterChanged() {
    clearTimeout(filterTimer);
    pageVersion++;
    page = null;
    pending = true;
    pageError = '';
    paintSessionList();
    filterTimer = setTimeout(() => loadPage(), 160);
  }

  function refreshHistory() { return showArchived ? loadPage(undefined, {preserve:true}) : Promise.resolve(); }

  function toggleHistory() {
    clearTimeout(filterTimer);
    showArchived = !showArchived;
    archiveToggle.setAttribute('aria-pressed', String(showArchived));
    page = null;
    if (!showArchived && !query()) {
      pageVersion++;
      pending = false;
      pageError = '';
      page = workspace;
      paintSessionList();
      void refreshSessions();
    } else void loadPage();
  }

  function refreshSessions() {
    if (!capabilities.workspaces || new URLSearchParams(location.search).has('chatOnly')) return Promise.resolve();
    return data.run('dirs', panelId, renderSessions);
  }

  $('#newChat').onclick = async event => {
    const button = event.currentTarget;
    if (button.disabled || !workspace) return;
    button.disabled = true;
    try {
      await expectApiJson(await request('/api/new', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({workspaceId:workspace.id}),
      }), {fallback:'session.createFailed', validate:apiAcknowledged});
      closeNav();
      await refreshSessions();
    } catch (error) { status('error', error.message); }
    finally { button.disabled = false; }
  };

  async function renderSessions() {
    const version = ++summaryVersion;
    let result;
    const defaultList = !showArchived && !query();
    const params = defaultList ? preserveDepth(new URLSearchParams()) : null;
    try { result = params?.size ? await data.read('dirs', {url:'/api/dirs?' + params}) : await data.read('dirs'); }
    catch (error) {
      if (version !== summaryVersion || error.name === 'AbortError' || workspace) return;
      const message = ui.element('p', '', t('sidebar.loadFailed'));
      message.setAttribute('role', 'alert');
      const retry = ui.components.button(t('common.retry'), {onClick:async () => {
        retry.disabled = true;
        await refreshSessions();
        retry.disabled = false;
      }});
      const box = ui.element('div', 'ui-error');
      box.append(message, retry);
      sessionList.replaceChildren(box);
      return;
    }
    if (version !== summaryVersion) return;
    const current = result.dirs.find(dir => dir.current) || null;
    if (current?.id !== workspace?.id) {
      showArchived = false;
      pageVersion++;
      pending = false;
      pageError = '';
      page = null;
      clearTimeout(filterTimer);
      archiveToggle.setAttribute('aria-pressed', 'false');
      filter.clearValue();
      clearTimeout(filterTimer);
    }
    workspace = current;
    filter.root.hidden = archiveToggle.hidden = !workspace;
    if (!workspace) return;
    if (!showArchived && !query()) {
      pageVersion++;
      pending = false;
      pageError = '';
      page = workspace;
      paintSessionList();
    } else if (!showArchived) void loadPage(undefined, {preserve:true});

    const head = ui.element('div', 'workspace-identity');
    const name = ui.element('span', 'name', workspace.label);
    name.title = workspace.label;
    const switcher = ui.element('button', 'ghost workspace-switch');
    switcher.type = 'button';
    switcher.innerHTML = ui.icons.workspaceSwitch;
    switcher.title = switcher.ariaLabel = t('workspace.switch');
    switcher.setAttribute('aria-haspopup', 'dialog');
    switcher.onclick = () => {
      closeSessionMenus();
      openWorkspacePicker({ui, request, data, workspace, closeNav, trigger:switcher, refreshSessions, onTrustChange});
    };
    const path = ui.element('span', 'dir-path', ui.shortPath(workspace.dir));
    path.title = workspace.dir;
    head.append(name, switcher, path);
    $('#workspace-info').replaceChildren(head);
  }

  return {refresh:refreshSessions, refreshHistory, closeNav};
}
