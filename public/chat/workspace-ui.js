import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { anchorMenu, createSessionRowBuilder } from './session-row.js';
import { createSidebarShell } from './sidebar-shell.js';
import { openWorkspacePicker } from './workspace-picker.js';
import { createWorkspaceSettings } from './workspace-settings.js';
import { openArchivedSessions } from './archived-sessions.js';
import { restoreFocus } from '../core/overlay.js';

export const PiWorkspaceUI = { create };

function create({ui, request, data, panelId, capabilities, onArchive, onSessionAction, onTrustChange, status,
  listDrafts, currentSession, currentDraft = () => false, currentWorkspaceId, recoverableDrafts, recoverDraft, createSession}) {
  const $ = selector => document.querySelector(selector);
  const sessionList = $('#sessions');
  const workspaceInfo = $('#workspace-info');
  let workspace = null, workspaceSettings = null, archivedSessions = null;
  let summaryVersion = 0;
  let recoveringDraft = false;
  const hiddenDirectories = new Set();

  function closeSessionMenus() {
    sessionList.querySelectorAll('.session-menu:popover-open').forEach(menu => menu.hidePopover());
  }
  const { closeNav, openDrawer } = createSidebarShell({
    openButton: $('#nav'),
    closeButton: $('#sideToggle'),
    backdrop: $('#backdrop'),
    side: $('#side'),
    onCloseNav: closeSessionMenus,
  });

  async function chooseDraft(choices) {
    const title = t('draft.expired');
    const verify = t('draft.recover');
    const warning = choices.some(choice => choice.state === 'unknown') ? t('draft.recoverUncertain') : '';
    const hint = t('draft.recoverHint');
    const labelFor = choice => {
      const state = {unsent:'draft.label', failed:'msg.sendFailed', unknown:'msg.sendUnknown'}[choice.state];
      const preview = choice.text.replace(/\s+/g, ' ').trim().slice(0, 60) || t('att.image');
      return t(state) + ' · ' + preview;
    };
    if (choices.length === 1) {
      const choice = choices[0];
      return await ui.confirmText([labelFor(choice), hint, warning].filter(Boolean).join('\n'), {title, okText:verify})
        ? choice : null;
    }
    return new Promise(resolve => {
      const {body, foot, dialog, back, open} = ui.components.modal({title, footer:true});
      const select = ui.components.select({
        label:t('draft.recoverChoice'),
        options:choices.map((choice, index) => ({
          value:String(index), text:labelFor(choice) + ' · ' + new Date(choice.timestamp).toLocaleString(),
        })),
      });
      body.append(ui.element('p', 'tip', hint));
      if (warning) body.append(ui.element('p', 'tip', warning));
      body.append(select);
      let choice = null;
      foot.append(ui.components.toolbar(ui.components.button(verify, {kind:'primary', onClick:() => {
        choice = choices[Number(select.value)];
        dialog.close();
      }})));
      dialog.addEventListener('close', () => { back.remove(); resolve(choice); }, {once:true});
      open();
    });
  }

  async function openSession(session) {
    const source = {sessionId:session.id, workspaceId:session.workspaceId};
    const before = currentSession();
    try {
      await expectApiJson(await request('/api/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({id:session.id}),
      }), {fallback:'session.switchFailed', validate:apiAcknowledged});
      archivedSessions?.dialog.close();
      closeNav();
      if (session.archived) restoreFocus($('.archive-readonly'), true);
      return true;
    } catch (error) {
      if (error.status !== 404) return status('error', error.message);
      if (recoveringDraft) return;
      const choices = recoverableDrafts(source);
      if (!choices.length) return status('error', error.message);
      recoveringDraft = true;
      try {
        const choice = await chooseDraft(choices);
        if (!choice || currentWorkspaceId() !== source.workspaceId || currentSession() !== before) return;
        const target = await createSession(source.workspaceId);
        if (target.sessionId !== currentSession() || !recoverDraft(source, target, choice)) {
          return status('warning', t('draft.notMoved'));
        }
        closeNav();
        await refreshSessions();
      } catch (failure) { status('error', failure.message); }
      finally { recoveringDraft = false; }
    }
  }

  const sessionRow = createSessionRowBuilder({
    ui, request, openSession, onArchive,
    onSessionAction(action, row, trigger) {
      if (row.current && (action === 'settings' || action === 'compact')) closeNav();
      return onSessionAction(action, row, trigger);
    },
    refreshAll: () => Promise.all([refreshSessions(), refreshHistory()]),
    setStatus: status,
  });
  const recentHeader = ui.element('div', 'sidebar-section-header');
  const recentTrigger = ui.element('button', 'ui-icon sidebar-recent-more');
  recentTrigger.type = 'button';
  recentTrigger.id = 'recentActions';
  recentTrigger.title = recentTrigger.ariaLabel = t('sidebar.recentActions');
  recentTrigger.innerHTML = ui.icons.more;
  const recentMenu = ui.element('div', 'session-menu');
  recentMenu.setAttribute('popover', 'auto');
  anchorMenu(recentTrigger, recentMenu);
  const importFile = ui.element('input');
  importFile.type = 'file';
  importFile.accept = '.jsonl,application/x-ndjson';
  importFile.hidden = true;
  let importWorkspace = null;
  function chooseImport() {
    if (!workspace) return;
    importWorkspace = workspace.id;
    importFile.click();
  }
  importFile.onchange = async () => {
    const file = importFile.files[0], workspaceId = importWorkspace;
    importFile.value = '';
    if (!file || !workspaceId) return;
    try {
      const response = await request('/api/session-import?' + new URLSearchParams({workspace:workspaceId}), {
        method:'POST', headers:{'content-type':'application/x-ndjson'}, body:file,
      });
      await expectApiJson(response, {validate:apiAcknowledged});
      await refreshSessions();
      status('notice', t('session.imported'));
    } catch (error) { status('error', error.message); }
  };
  for (const [id, label, icon, action] of [
    ['historyManage', t('sidebar.historyManage'), ui.icons.history, openHistory],
    ['batchArchive', t('sidebar.batchArchive'), ui.icons.archive, batchArchive],
    ['sessionImport', t('session.import'), ui.icons.file, chooseImport],
  ]) {
    const button = ui.components.button('', {onClick:() => {
      recentMenu.hidePopover();
      restoreFocus(recentTrigger);
      void action(button);
    }});
    button.id = id;
    button.className = '';
    button.innerHTML = icon;
    button.append(ui.element('span', '', label));
    recentMenu.append(button);
  }
  recentHeader.append(ui.element('h2', 'sidebar-section-title', t('sidebar.recent')), recentTrigger, recentMenu, importFile);

  const head = ui.element('div', 'workspace-identity');
  const name = ui.element('h2', 'name ui-panel-title');
  const path = ui.element('span', 'dir-path');
  const switcher = ui.element('button', 'ghost workspace-switch');
  switcher.type = 'button';
  switcher.innerHTML = ui.icons.workspaceSwitch;
  switcher.title = switcher.ariaLabel = t('workspace.switch');
  switcher.setAttribute('aria-haspopup', 'dialog');
  switcher.onclick = () => {
    if (!workspace) return;
    closeSessionMenus();
    openWorkspacePicker({ui, request, data, workspace, closeNav, trigger:switcher, hiddenDirectories});
  };
  const settings = ui.element('button', 'ghost workspace-settings-trigger');
  settings.type = 'button';
  settings.innerHTML = ui.icons.workspaceSettings;
  settings.title = settings.ariaLabel = t('workspace.settings');
  settings.setAttribute('aria-haspopup', 'dialog');
  function prepareWorkspaceSettings() {
    if (workspaceSettings) return workspaceSettings;
    const selected = workspace;
    const isCurrent = () => workspace?.id === selected?.id && currentWorkspaceId() === selected?.id;
    if (!selected || !isCurrent()) return null;
    const prepared = workspaceSettings = createWorkspaceSettings({
      ui, request, data, workspace:selected, isCurrent, trigger:settings, refreshSessions, onTrustChange,
    });
    prepared.addEventListener('close', () => {
      if (workspaceSettings === prepared) workspaceSettings = null;
    }, {once:true});
    return prepared;
  }
  settings.onclick = () => {
    closeSessionMenus();
    prepareWorkspaceSettings()?.openSettings();
  };
  head.append(name, switcher, settings, path);

  function appendGroup(container, label, sessions, empty) {
    const group = ui.element('section', 'dir-group');
    group.append(label === 'sidebar.recent' ? recentHeader : ui.element('h2', 'sidebar-section-title', t(label)));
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
    let sessions = workspace.sessions || [];
    const drafts = new Map(listDrafts(workspace.id).map(item => [item.id, item]));
    const selected = currentSession();
    if (selected && workspace.id === currentWorkspaceId() && currentDraft() && !sessions.some(row => row.id === selected)) {
      sessions = [{id:selected, workspaceId:workspace.id, title:t('session.untitled'), draft:true, current:true,
        modified:Date.now(), messageCount:0}, ...sessions];
    }
    sessions = sessions.map(row => {
      const local = drafts.get(row.id);
      return local ? {...row, hasDraft:true, title:row.draft && !row.named && local.title || row.title} : row;
    });
    const localOnly = (workspace.localDraftIds ?? []).map(id => drafts.get(id))
      .filter(item => item && !sessions.some(row => row.id === item.id))
      .map(item => ({...item, current:item.id === currentSession(), title:item.title || t('session.untitled')}));
    const starred = sessions.filter(session => session.starred);
    const focused = document.activeElement;
    const inRecentMenu = recentHeader.contains(focused);
    const focusId = focused?.closest('.session-row')?.querySelector('.sess')?.getAttribute('data-session-id');
    if (starred.length) appendGroup(groups, 'sidebar.starred', starred);
    const empty = sessions.length || localOnly.length ? null : 'workspace.noChats';
    appendGroup(groups, 'sidebar.recent', sessions.filter(session => !session.starred), empty);
    if (localOnly.length) appendGroup(groups, 'draft.localSection', localOnly);
    if (workspace.nextOffset != null) {
      const more = ui.components.button(t('sidebar.loadMore'), {onClick:() => loadMore(more)});
      more.classList.add('history-more');
      groups.append(more);
    }
    sessionList.replaceChildren(groups);
    if (inRecentMenu) restoreFocus(recentTrigger);
    else if (focusId) {
      const button = sessionList.querySelector(`.sess[data-session-id="${CSS.escape(focusId)}"]`);
      const more = button?.closest('.session-row')?.querySelector('.session-more');
      if (!restoreFocus(focused === focused.closest('.sess') ? button : more || button)) restoreFocus(recentTrigger);
    }
  }

  function includeLocalDrafts(params, workspaceId) {
    if (workspaceId) {
      const ids = new Set(listDrafts(workspaceId).map(item => item.id));
      for (const id of [...ids].slice(0, 100)) params.append('draft', id);
    }
    return params;
  }

  async function loadMore(button) {
    if (!workspace || workspace.nextOffset == null || button.disabled) return;
    const version = summaryVersion;
    const source = workspace;
    button.disabled = true;
    try {
      const params = new URLSearchParams({workspace:source.id, offset:String(source.nextOffset)});
      includeLocalDrafts(params, source.id);
      const result = await data.read('dirs', {url:'/api/dirs?' + params});
      if (version !== summaryVersion || workspace !== source) return;
      const current = result.dirs.find(dir => dir.current && dir.id === source.id);
      if (!current) return;
      const existing = new Map(source.sessions.map(session => [session.id, session]));
      const firstNew = current.sessions.find(session => !existing.has(session.id));
      for (const session of current.sessions) existing.set(session.id, session);
      workspace = {...current, sessions:[...existing.values()]};
      const focused = document.activeElement === button || document.activeElement === document.body;
      paintSessionList();
      if (focused) {
        const newRow = [...sessionList.querySelectorAll('.sess')].find(row => row.dataset.sessionId === firstNew?.id);
        restoreFocus(newRow || sessionList.querySelector('.history-more') || recentTrigger);
      }
    } catch (error) {
      if (version === summaryVersion && error.name !== 'AbortError') status('error', error.message);
    } finally { button.disabled = false; }
  }

  function refreshHistory() {
    return archivedSessions?.refresh() ?? Promise.resolve();
  }

  function openHistory() {
    if (!workspace || archivedSessions) return;
    archivedSessions = openArchivedSessions({
      ui, data, workspaceId:workspace.id, trigger:recentTrigger, sessionRow,
    });
    archivedSessions.dialog.addEventListener('close', () => { archivedSessions = null; }, {once:true});
  }

  async function batchArchive(button) {
    if (!workspace || button.disabled) return;
    const workspaceId = workspace.id;
    const isCurrent = () => workspace?.id === workspaceId && currentWorkspaceId() === workspaceId;
    button.disabled = true;
    try {
      const input = await ui.prompt(t('session.batchPrompt'), '0');
      if (input === null || !isCurrent()) return;
      const keep = Number(input);
      if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(keep)) {
        status('error', t('session.batchInvalid'));
        return;
      }
      const route = '/api/session/archive-batch?' + new URLSearchParams({workspace:workspaceId});
      const plan = await expectApiJson(await request(route + '&keep=' + keep), {
        validate:value => Number.isSafeInteger(value.total) && typeof value.revision === 'string',
      });
      if (!isCurrent()) return;
      if (!plan.total) { status('notice', t(plan.skipped ? 'session.batchBusy' : 'session.batchEmpty')); return; }
      const skipped = plan.skipped ? '\n' + t('session.batchSkipped', {n:plan.skipped}) : '';
      if (!await ui.confirmText(t('session.batchConfirm', {keep, total:plan.total}) + skipped) || !isCurrent()) return;
      const result = await expectApiJson(await request(route, {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({keep, revision:plan.revision}),
      }), {fallback:'session.archiveFailed', validate:value => apiAcknowledged(value) && Number.isSafeInteger(value.archived)});
      status('notice', t('session.archivedCount', {n:result.archived}));
      data.invalidate(['dirs']);
      await Promise.all([refreshSessions(), refreshHistory()]);
    } catch (error) { status('error', error.message); }
    finally { button.disabled = false; }
  }

  function refreshSessions() {
    if (!capabilities.workspaces) return Promise.resolve();
    return data.run('dirs', panelId, renderSessions);
  }

  $('#newChat').onclick = async event => {
    const button = event.currentTarget;
    if (button.disabled || !workspace) return;
    button.disabled = true;
    try {
      await createSession(workspace.id);
      closeNav();
      await refreshSessions();
    } catch (error) { status('error', error.message); }
    finally { button.disabled = false; }
  };

  async function renderSessions() {
    const version = ++summaryVersion;
    let result;
    const params = new URLSearchParams();
    const depth = workspace?.nextOffset ?? workspace?.sessions.filter(session => !session.starred).length;
    if (depth > PiChatRules.sessionListLimit) params.set('limit', String(depth));
    includeLocalDrafts(params, currentWorkspaceId());
    try { result = params.size ? await data.read('dirs', {url:'/api/dirs?' + params}) : await data.read('dirs'); }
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
      if (workspaceSettings?.open) workspaceSettings.close();
      workspaceSettings = null;
      archivedSessions?.dialog.close();
    }
    workspace = current;
    if (!workspace) {
      workspaceInfo.replaceChildren();
      sessionList.replaceChildren();
      return;
    }
    paintSessionList();

    name.textContent = name.title = workspace.label;
    path.textContent = ui.shortPath(workspace.dir);
    path.title = workspace.dir;
    if (!head.isConnected) workspaceInfo.replaceChildren(head);
  }

  return {refresh:refreshSessions, refreshHistory, closeNav, openDrawer, openSession,
    searchSettings:workspaceId => workspaceId && workspace?.id === workspaceId ?
      (prepareWorkspaceSettings()?.searchEntries() ?? []) : []};
}
