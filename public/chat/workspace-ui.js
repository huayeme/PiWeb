import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { PiPromptSettings } from '../settings/prompt-settings.js';
import { anchorMenu, createSessionRowBuilder } from './session-row.js';
import { createSidebarShell } from './sidebar-shell.js';
import { openWorkspacePicker } from './workspace-picker.js';

export const PiWorkspaceUI = (() => {
  function create({ui, request:chatFetch, data:appData, bridge:panelBridge, panelId:chatPanelId, capabilities, onArchive, onSessionSettings, onSessionCompact, onSessionExport, status:setStatus, error:systemError}) {
    const $ = selector => document.querySelector(selector);
    const {shortPath} = ui;

    let currentWorkspaceId = '';
    let lastDir = null;
    const hiddenDirectories = new Set();
    const workspacePage = (id, sessionId) => {
      const url = new URL('/', location.origin);
      url.searchParams.set('workspace', id);
      if (sessionId) url.searchParams.set('session', sessionId);
      return url.href;
    };
    const sessionList = $('#sessions');
    const closeSessionMenus = () => sessionList.querySelectorAll('.session-menu:popover-open').forEach(menu => menu.hidePopover());
    window.addEventListener('resize', closeSessionMenus);
    window.visualViewport?.addEventListener('resize', closeSessionMenus);
    window.visualViewport?.addEventListener('scroll', closeSessionMenus);
    sessionList.addEventListener('scroll', closeSessionMenus, {passive:true});
    let historyDialog = null;
    let historyVersion = 0;
    function renderHistory(dialog, data, append = false) {
      const list = dialog.querySelector('.history-list');
      const rows = document.createDocumentFragment();
      const current = data.dirs.find(dir => dir.current);
      const sessions = current?.sessions || [];
      const existing = new Set(append ? [...list.querySelectorAll('[data-history-id]')].map(row => row.dataset.historyId) : []);
      for (const session of sessions) {
        if (existing.has(session.id)) continue;
        const row = sessEl(session);
        row.dataset.historyId = session.id;
        rows.append(row);
      }
      if (!append && !sessions.length) rows.append(document.createTextNode(t('history.noneArchived')));
      if (append) {
        list.querySelector('.history-more')?.remove();
        list.append(rows);
      } else list.replaceChildren(rows);
      if (current?.nextOffset != null) {
        const more = ui.components.button(t('history.loadMore'), {onClick:async () => {
          more.disabled = true;
          const version = historyVersion;
          try {
            const url = '/api/dirs?archived=1&offset=' + current.nextOffset;
            const page = await appData.read('dirs', {url});
            if (dialog === historyDialog && dialog.open && version === historyVersion) renderHistory(dialog, page, true);
          } catch (error) { setStatus('error', error.message); }
          finally { more.disabled = false; }
        }});
        more.classList.add('history-more');
        list.append(more);
      }
    }
    async function refreshHistory() {
      if (!capabilities.workspaces || !historyDialog?.open) return;
      const dialog = historyDialog, version = ++historyVersion;
      try {
        const data = await appData.read('dirs', {url:'/api/dirs?archived=1'});
        if (dialog !== historyDialog || !dialog.open || version !== historyVersion) return;
        renderHistory(dialog, data);
      } catch(error) { if (version === historyVersion && dialog.open) setStatus('error',error.message); }
    }
    async function openHistory(button) {
      if (historyDialog?.open || button.disabled) return;
      button.disabled = true; button.setAttribute('aria-busy','true');
      button.title = t('history.reading');
      setStatus('notice', t('history.reading'));
      try {
        const data = await appData.read('dirs', {url:'/api/dirs?archived=1'});
        const view = ui.components.modal({title:t('history.title'),label:t('history.title'),className:'history-dialog ui-dialog', sheet:false});
        const dialog = view.dialog;
        view.body.classList.add('ui-stack');
        view.body.append(ui.element('div','history-list'));
        renderHistory(dialog,data);
        historyDialog = dialog;
        dialog.addEventListener('close', () => { historyVersion++; if (historyDialog === dialog) historyDialog = null; dialog.remove(); });
        view.open();
      } catch(error) {setStatus('error',error.message);}
      finally {button.disabled=false;button.removeAttribute('aria-busy');button.title=t('sidebar.historyManage');}
    }
    async function openSession(s) {
      const workspace = currentWorkspaceId || new URLSearchParams(location.search).get('workspace');
      if (workspace && s.workspaceId !== workspace) {
        const target = window.open('about:blank', '_blank');
        if (!target) { setStatus('error', t('workspace.popupBlocked')); return false; }
        target.opener = null;
        target.location.replace(workspacePage(s.workspaceId, s.id));
      } else {
        try {
          const response = await chatFetch('/api/session', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({id:s.id})});
          await expectApiJson(response, {fallback:'session.switchFailed', validate:apiAcknowledged});
        } catch (error) { setStatus('error', error.message); return false; }
      }
      historyDialog?.close(); closeNav();
      return true;
    }
    const { closeNav } = createSidebarShell({
      openButton: $('#nav'),
      closeButton: $('#sideToggle'),
      backdrop: $('#backdrop'),
      side: $('#side'),
      onCloseNav: closeSessionMenus,
    });
    const sessEl = createSessionRowBuilder({
      ui,
      request: chatFetch,
      openSession,
      closeNav,
      onArchive,
      onSessionSettings,
      onSessionCompact,
      onSessionExport,
      refreshAll: () => Promise.all([refreshSessions(), refreshHistory()]),
      setStatus,
    });

    const recentHeader = ui.element('div', 'sidebar-section-header');
    const recentTitle = ui.element('h2', 'sidebar-section-title', t('sidebar.recent'));
    const recentTrigger = ui.element('button', 'ui-icon sidebar-recent-more');
    recentTrigger.id = 'recentActions';
    recentTrigger.type = 'button';
    recentTrigger.title = recentTrigger.ariaLabel = t('sidebar.recentActions');
    recentTrigger.innerHTML = ui.icons.more;
    const recentMenu = ui.element('div', 'session-menu');
    recentMenu.setAttribute('popover', 'auto');
    anchorMenu(recentTrigger, recentMenu);
    for (const [id, key, icon, run] of [
      ['historyManage', 'sidebar.historyManage', 'history', openHistory],
      ['batchArchive', 'sidebar.batchArchive', 'archive', batchArchive],
    ]) {
      const button = ui.element('button');
      button.id = id;
      button.type = 'button';
      button.innerHTML = ui.icons[icon];
      button.append(ui.element('span', '', t(key)));
      button.onclick = () => {recentMenu.hidePopover(); void run(button);};
      recentMenu.append(button);
    }
    recentHeader.append(recentTitle, recentTrigger, recentMenu);

    function paintSessionList() {
      const sessions = lastDir?.sessions || [];
      const groups = document.createDocumentFragment();
      for (const [key, entries] of [['sidebar.starred', sessions.filter(s => s.starred)], ['sidebar.recent', sessions.filter(s => !s.starred)]]) {
        if (key === 'sidebar.starred' && !entries.length) continue;
        const group = ui.element('section', 'dir-group');
        group.append(key === 'sidebar.recent' ? recentHeader : ui.element('h2', 'sidebar-section-title', t(key)));
        if (entries.length) {
          const list = ui.element('div', 'dir-list');
          list.append(...entries.map(sessEl));
          group.append(list);
        } else if (!sessions.length) group.append(ui.element('div', 'dir-empty', t('workspace.noChats')));
        groups.append(group);
      }
      sessionList.replaceChildren(groups);
    }

    function refreshSessions() {
      
      if (new URLSearchParams(location.search).has('chatOnly')) return Promise.resolve();
      return appData.run('dirs', chatPanelId, renderSessions);
    }
    $('#newChat').onclick = async event => {
      const button = event.currentTarget;
      if (button.disabled || !currentWorkspaceId) return;
      button.disabled = true;
      try {
        const response = await chatFetch('/api/new', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:currentWorkspaceId})});
        await expectApiJson(response, {fallback:'session.createFailed', validate:apiAcknowledged});
        closeNav();
        await refreshSessions();
      } catch (error) { setStatus('error', error.message); }
      finally { button.disabled = false; }
    };
    async function batchArchive(button) {
      if (button.disabled) return;
      const d = lastDir;
      if (!d) return;
      const input = await PiUI.prompt(t('session.batchPrompt'), String(0));
      if (input === null) return;
      const value = input.trim();
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) { setStatus('error', t('session.batchInvalid')); return; }
      button.disabled = true;
      try {
        const route = '/api/session/archive-batch';
        const plan = await expectApiJson(await chatFetch(`${route}?keep=${Number(value)}`), {
          validate:data => Number.isInteger(data.total) && typeof data.revision === 'string',
        });
        if (!plan.total) { setStatus('notice', t(plan.skipped ? 'session.batchBusy' : 'session.batchEmpty')); return; }
        const prompt = t('session.batchConfirm', { keep:Number(value), total:plan.total });
        const skipped = plan.skipped ? '\n' + t('session.batchSkipped', { n:plan.skipped }) : '';
        if (!await PiUI.confirmText(prompt + skipped)) return;
        const response = await chatFetch(route, {
          method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({keep:Number(value), revision:plan.revision}),
        });
        const result = await expectApiJson(response, {fallback:'session.archiveFailed', validate:apiAcknowledged});
        setStatus('notice', t('session.archivedCount', { n:result.archived }));
      } catch (error) { setStatus('error', error.message); }
      finally {
        button.disabled = false;
        await Promise.all([refreshSessions(), refreshHistory()]);
      }
    }
    async function renderSessions() {
      if (!capabilities.workspaces) return;
      let data;
      try { data = await appData.read('dirs'); } catch (error) {
        if (error.name === 'AbortError' || lastDir) return;
        const message = ui.element('p', '', t('sidebar.loadFailed'));
        message.setAttribute('role', 'alert');
        const retry = ui.components.button(t('common.retry'), {onClick:async () => {
          retry.disabled = true;
          await refreshSessions();
          if (retry.isConnected) retry.disabled = false;
        }});
        const box = ui.element('div', 'ui-error');
        box.append(message, retry);
        sessionList.replaceChildren(box);
        return;
      }
      const shown = data.dirs.filter(d => d.current);
      currentWorkspaceId = data.current;
      $("#workspace-info").replaceChildren();
      lastDir = shown[0] || null;
      paintSessionList();

      for (const d of shown) {
        const head = document.createElement('div');
        head.className = 'workspace-identity';
        const name = ui.element('span','name',d.label);
        name.title = d.label;
        const switcher = ui.element('button','ghost workspace-switch');
        switcher.type = 'button';
        switcher.innerHTML = ui.icons.workspaceSwitch;
        switcher.title = switcher.ariaLabel = t('workspace.switch');
        switcher.setAttribute('aria-haspopup','dialog');
        switcher.onclick = () => {closeSessionMenus(); openDirDialog(switcher);};
        const path = ui.element('span','dir-path',shortPath(d.dir)); path.title = d.dir;
        const settings = ui.element('button','ghost workspace-settings-trigger');
        settings.type = 'button'; settings.innerHTML = ui.icons.workspaceSettings;
        settings.title = settings.ariaLabel = t('workspace.settings');
        settings.setAttribute('aria-haspopup','dialog');
        settings.onclick = () => {closeSessionMenus(); void openWorkspaceSettings(d);};
        head.append(name,switcher,settings,path);
        $("#workspace-info").append(head);
      }
      window.dispatchEvent(new CustomEvent("workspace-list-rendered", {detail:data}));
    }

    function openWorkspaceSettings(d) {
      const c = ui.components;
      const general = c.section(t('workspace.general'));
      const name = c.input({label:t('workspace.name'),value:d.label});
      name.maxLength = PiChatRules.workspaceNameLength;
      const directory = ui.element('div','workspace-directory',d.dir);
      const copy = ui.element('button','ui-icon workspace-copy');
      copy.type = 'button'; copy.title = copy.ariaLabel = t('workspace.copyPath'); copy.innerHTML = ui.icons.copy;
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(d.dir);
          ui.showNotice(t('common.copied'), { level: 'success' });
        } catch {
          const range = document.createRange(); range.selectNodeContents(directory);
          const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
          ui.showNotice(t('workspace.copyManually'));
        }
      };
      let baseline = d.label, busy = false;
      const dirty = () => name.value.trim() !== baseline;
      const form = ui.element('form','workspace-name-form');
      const save = c.button(t('workspace.saveName'),{type:'submit',disabled:true});
      name.oninput = () => { save.disabled = busy || !dirty(); };
      form.onsubmit = async event => {
        event.preventDefault();
        if (busy || !dirty()) return;
        busy = name.disabled = save.disabled = true;
        const value = name.value.trim();
        try {
          const response = await chatFetch('/api/dirs/rename',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:d.id,name:value})});
          await expectApiJson(response, {fallback:'workspace.renameFailed', validate:apiAcknowledged});
          appData.invalidate?.(['dirs']);
          await refreshSessions();
          baseline = lastDir?.id === d.id ? lastDir.label : value;
          name.value = baseline;
          ui.showNotice(t('workspace.nameSaved'), { level: 'success' });
        } catch (error) { ui.showNotice(error.message, { level: 'error' }); }
        finally {busy = name.disabled = false; save.disabled = !dirty();}
      };
      form.append(name,save);
      const path = ui.element('div','workspace-directory-row'); path.append(directory,copy);
      general.append(c.group(
        c.field(t('workspace.fieldName'),{control:form,inline:true}).item,
        c.field(t('workspace.fieldPath'),{control:path,inline:true}).item,
        c.field(t('workspace.fieldChats'),{control:ui.element('span','',String((d.sessions || []).length)),inline:true}).item,
      ));
      return PiPromptSettings.open({request:chatFetch,scope:'project',general,extraDirty:dirty,extraBusy:()=>busy,
        restoreFocus:()=>$('.workspace-settings-trigger')});
    }

    function openDirDialog(trigger) {
      openWorkspacePicker({ ui, request: chatFetch, data: appData, currentWorkspaceId, workspacePage, closeNav, trigger, hiddenDirectories });
    }

    return {refresh:refreshSessions, refreshHistory, row:sessEl, closeNav, openSession};
  }
  return {create};
})();
