import { apiAcknowledged, expectApiJson, readApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from './chat-rules.js';
import { PiPromptSettings } from '../settings/prompt-settings.js';

export const PiWorkspaceUI = (() => {
  function create({ui, request:chatFetch, data:appData, bridge:panelBridge, panelId:chatPanelId, capabilities, onArchive, onSessionSettings, onSessionCompact, onSessionExport, status:setStatus, error:systemError}) {
    const $ = selector => document.querySelector(selector);
    const {escape:esc,shortPath} = ui;
    
    const rel = (stamp) => {
      const d = (Date.now() - stamp) / 1000;
      if (d < 60) return t('time.justNow');
      if (d < 3600) return t('time.minutesAgo', { n: Math.floor(d / 60) });
      if (d < 86400) return t('time.hoursAgo', { n: Math.floor(d / 3600) });
      if (d < 7 * 86400) return t('time.daysAgo', { n: Math.floor(d / 86400) });
      return new Date(stamp).toLocaleDateString(PiI18n.locale, {month:'numeric', day:'numeric'});
    };

    let currentWorkspaceId = '';
    let lastDir = null;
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
    function renderHistory(dialog, data) {
      const list = dialog.querySelector('.history-list');
      const rows = document.createDocumentFragment();
      const sessions = data.dirs.flatMap(d => d.sessions || []).sort((a,b) => b.modified - a.modified);
      for (const session of sessions) rows.append(sessEl(session));
      if (!sessions.length) rows.append(document.createTextNode(t('history.noneArchived')));
      list.replaceChildren(rows);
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
    const sessEl = (s) => {
      const b = document.createElement("button");
      b.className = "sess ui-nav-row";
      b.dataset.sessionId = s.id;
      b.title = s.title || t('session.untitled');
      if (s.current) b.setAttribute("aria-current", "true");
      b.innerHTML = `<div class="t"><span class="session-title">${esc(s.title || t('session.untitled'))}</span></div>
        <div class="s"><span>${esc(rel(s.modified))}</span><i>·</i><span>${esc(t('session.messageCount', { n: s.messageCount }))}</span></div>`;
      const select = () => openSession(s);
      b.onclick = select;
      const row = document.createElement('div'); row.className = 'session-row'; row.append(b);
      if (s.running) {
        const indicator = ui.element('span', 'session-busy');
        indicator.setAttribute('role', 'img');
        indicator.ariaLabel = t('session.running');
        row.append(indicator);
        return row;
      }
      const action = document.createElement('button'); action.type = 'button'; action.className = 'session-archive-action ui-icon';
      action.title = action.ariaLabel = s.archived ? t('session.unarchive') : t('session.archive');
      action.innerHTML = s.archived ? ui.icons.restore : ui.icons.archive;
      action.disabled = !!s.running;
      action.onclick = async () => {
        action.disabled = true;
        try {
          const response = await chatFetch('/api/session/archive', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:s.id,archived:!s.archived})});
          await expectApiJson(response, {fallback:'session.archiveFailed', validate:apiAcknowledged});
          onArchive(s.id, !s.archived);
          await Promise.all([refreshSessions(), refreshHistory()]);
        } catch(error) { action.disabled = !!s.running; setStatus('error', error.message); }
      };
      if (s.archived) { row.append(action); return row; }
      const star = document.createElement('button');
      star.type = 'button'; star.className = 'session-star-action ui-icon';
      const paintStar = () => {
        star.title = star.ariaLabel = s.starred ? t('session.unstar') : t('session.star');
        star.setAttribute('aria-pressed', String(!!s.starred));
      };
      star.innerHTML = ui.icons.star;
      paintStar();
      star.onclick = async () => {
        star.disabled = true;
        try {
          const response = await chatFetch('/api/session/star', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:s.id,starred:!s.starred})});
          const result = await expectApiJson(response, {fallback:'session.starFailed', validate:data => apiAcknowledged(data) && typeof data.starred === 'boolean'});
          s.starred = result.starred; paintStar();
          await Promise.all([refreshSessions(), refreshHistory()]);
        } catch(error) { setStatus('error',error.message); }
        finally { star.disabled = false; }
      };
      const rename = document.createElement('button');
      rename.type = 'button'; rename.className = 'session-rename-action ui-icon';
      rename.title = rename.ariaLabel = t('session.rename');
      rename.innerHTML = ui.icons.rename;
      rename.onclick = async () => {
        const input = await PiUI.prompt(t('session.newName'), s.title || '');
        if (input === null) return;
        const name = input.trim();
        if (!name || name.length > PiChatRules.sessionNameLength) { setStatus('error',t('common.nameError', { limit: PiChatRules.sessionNameLength })); return; }
        rename.disabled = true;
        try {
          const response = await chatFetch('/api/session/rename', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:s.id,name})});
          await expectApiJson(response, {fallback:'session.renameFailed', validate:apiAcknowledged});
          await Promise.all([refreshSessions(), refreshHistory()]);
        } catch(error) { setStatus('error',error.message); }
        finally { rename.disabled = false; }
      };
      const menu = document.createElement('div');
      menu.className = 'session-menu';
      menu.setAttribute('popover', 'auto');
      const trigger = ui.element('button', 'session-more ui-icon');
      trigger.type = 'button';
      trigger.title = trigger.ariaLabel = t('sidebar.sessionActions', {title:s.title || t('session.untitled')});
      trigger.innerHTML = ui.icons.more;
      const settings = ui.element('button', 'session-settings-action');
      settings.type = 'button'; settings.title = settings.ariaLabel = t('sidebar.sessionSettings');
      settings.innerHTML = ui.icons.workspaceSettings;
      settings.onclick = async () => {
        if (s.current) closeNav();
        if (s.current || await select()) onSessionSettings?.(s.id, trigger);
      };
      const compact = ui.element('button', 'session-compact-action');
      compact.type = 'button'; compact.title = compact.ariaLabel = t('manage.compact');
      compact.innerHTML = ui.icons.compact;
      compact.onclick = async () => {
        if (s.current) closeNav();
        if (s.current || await select()) await onSessionCompact?.(s.id);
      };
      const makeExport = (format, labelKey) => {
        const btn = ui.element('button', `session-export-${format}-action`);
        btn.type = 'button'; btn.title = btn.ariaLabel = t(labelKey);
        btn.innerHTML = ui.icons.download;
        btn.onclick = async () => {
          if (s.current) closeNav();
          if (s.current || await select()) await onSessionExport?.(s.id, format, s.title || '');
        };
        return btn;
      };
      const exportMd = makeExport('md', 'manage.exportMd');
      const exportJson = makeExport('json', 'manage.exportJson');
      for (const item of [settings, rename, star, null, compact, exportMd, exportJson, null, action]) {
        if (!item) {
          const sep = ui.element('div', 'session-menu-sep');
          sep.setAttribute('role', 'separator');
          menu.append(sep);
          continue;
        }
        const label = ui.element('span', '', item.title);
        item.classList.remove('ui-icon');
        item.append(label);
        item.addEventListener('click', () => menu.hidePopover(), {capture:true});
        menu.append(item);
      }
      anchorMenu(trigger, menu);
      row.append(trigger, menu);
      return row;
    };

    function positionActionMenu(trigger, menu) {
      const anchor = trigger.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
      const gap = 6, margin = 8;
      const below = top + height - anchor.bottom - gap - margin;
      const above = anchor.top - top - gap - margin;
      const openBelow = below >= 280 || below >= above;
      const coords = {
        left: anchor.left,
        'view-left': left + margin,
        'view-right': left + width - margin,
        'view-width': Math.max(0, width - margin * 2),
        top: openBelow ? anchor.bottom + gap : null,
        bottom: openBelow ? null : innerHeight - anchor.top + gap,
        space: Math.max(0, openBelow ? below : above),
      };
      for (const [name, value] of Object.entries(coords)) menu.style.setProperty(`--action-menu-${name}`, value === null ? 'auto' : `${value}px`);
    }

    function anchorMenu(trigger, menu) {
      trigger.popoverTargetElement = menu;
      menu.addEventListener('beforetoggle', event => {
        if (event.newState === 'open') positionActionMenu(trigger, menu);
      });
    }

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
      const sessions = [...(d.sessions || [])];
      const targets = sessions.slice(Number(value)).filter(session => !session.starred);
      if (!targets.length) { setStatus('error', t('session.batchEmpty')); return; }
      if (!await PiUI.confirmText(t('session.batchConfirm', { keep: Number(value), total: targets.length }))) return;
      button.disabled = true;
      let archived = 0;
      try {
        for (const session of targets) {
          const response = await chatFetch('/api/session/archive', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:session.id,archived:true})});
          await expectApiJson(response, {fallback:'session.archiveFailed', validate:apiAcknowledged});
          archived++;
          onArchive(session.id, true);
        }
        setStatus('notice', t('session.archivedCount', { n: archived }));
      } catch (error) { setStatus('error', t('session.archivedStopped', { n: archived, message: error.message })); }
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
      const feedback = ui.element('span','foot-note'); feedback.setAttribute('role','status');
      const directory = ui.element('div','workspace-directory',d.dir);
      const copy = ui.element('button','ui-icon workspace-copy');
      copy.type = 'button'; copy.title = copy.ariaLabel = t('workspace.copyPath'); copy.innerHTML = ui.icons.copy;
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(d.dir);
          ui.showNotice(t('common.copied'));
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
      name.oninput = () => {feedback.textContent = ''; save.disabled = busy || !dirty();};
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
          name.value = baseline; feedback.textContent = t('workspace.nameSaved');
        } catch (error) {feedback.textContent = error.message;}
        finally {busy = name.disabled = false; save.disabled = !dirty();}
      };
      form.append(name,save,feedback);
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
      const c = ui.components;
      const view = c.modal({title:t('workspace.switch'), className:'workspace-picker ui-dialog'});
      const {dialog} = view;
      let busy = false, expanded = false, entries = [], prepared = null;
      const storageKey = 'pi-workspace-hidden-history';
      let hidden;
      try { const saved = JSON.parse(localStorage.getItem(storageKey) || '[]'); hidden = new Set(Array.isArray(saved) ? saved : []); }
      catch { hidden = new Set(); }
      const list = ui.element('div','workspace-picker-list');
      const history = c.section(t('workspace.history'));
      const more = c.button(t('workspace.expandAll'), {onClick:() => { expanded = !expanded; render(); more.focus(); }});
      const search = c.searchField({label:t('workspace.searchLabel'),placeholder:t('workspace.searchPlaceholder'),onChange:() => render()});
      search.root.classList.add('workspace-picker-search');
      history.append(search.root,list,more);

      const input = c.input({label:t('workspace.pathLabel'),placeholder:t('workspace.pathPlaceholder')});
      input.spellcheck = false;
      const manualTitle = t('workspace.openOther');
      const manual = c.section(manualTitle);
      const form = ui.element('form','workspace-picker-form');
      form.setAttribute('aria-label',manualTitle);
      const open = c.button('',{kind:'primary',type:'submit'});
      const openLabel = ui.element('span','',t('common.open'));
      open.append(openLabel);
      form.append(input,open);
      const browse = ui.element('div','workspace-browse');
      const browseHead = ui.element('div','workspace-browse-head');
      const browseBase = ui.element('span','workspace-browse-base');
      const browseUp = ui.element('button','workspace-browse-up');
      browseUp.type = 'button';
      browseUp.hidden = true;
      const upIcon = ui.element('span','ui-icon');
      upIcon.innerHTML = ui.icons.chevronLeft;
      browseUp.append(upIcon, ui.element('span','',t('workspace.parentDir')));
      browseHead.append(browseBase, browseUp);
      const browseList = ui.element('div','workspace-browse-list');
      browse.append(browseHead, browseList);
      manual.append(c.group(form, browse));
      form.addEventListener('submit',event => {event.preventDefault();void openWorkspace(input.value,open);});
      view.body.classList.add('ui-preferences');
      view.body.append(history,manual);
      const setBusy = value => {
        busy=value; dialog.setAttribute('aria-busy',String(value));
        for(const button of dialog.querySelectorAll('button'))button.disabled=value;
        input.disabled=value; search.input.disabled=value;
      };
      const showError = text => ui.showNotice(text, {level:'error'});
      const clearPrepared = () => { prepared = null; openLabel.textContent = t('common.open'); };
      let browseVersion = 0, browseTimer = 0, browseParent = null;
      const renderBrowse = data => {
        browseParent = data.parent || null;
        browseBase.textContent = shortPath(data.base || '');
        browseBase.title = data.base || '';
        browseUp.hidden = !browseParent;
        browseList.replaceChildren();
        for (const entry of data.entries || []) {
          const item = ui.element('button','workspace-browse-item ui-nav-row');
          item.type = 'button';
          item.disabled = busy;
          const icon = ui.element('span','ui-icon');
          icon.innerHTML = ui.icons.folder;
          const label = ui.element('span','workspace-browse-name',entry.name);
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
        if (!(data.entries || []).length) {
          const emptyKey = !data.exists && input.value.trim() ? 'workspace.newDirHint' : 'workspace.noSubdirs';
          browseList.append(ui.element('div','workspace-browse-empty',t(emptyKey)));
        }
      };
      async function loadBrowse(rawPath) {
        const version = ++browseVersion;
        try {
          const url = `/api/dirs/browse?path=${encodeURIComponent(rawPath || '')}`;
          const response = await chatFetch(url);
          const data = await expectApiJson(response, {fallback:'workspace.openFailed'});
          if (!dialog.open || version !== browseVersion) return;
          renderBrowse(data);
        } catch {
          if (!dialog.open || version !== browseVersion) return;
          browseList.replaceChildren();
        }
      }
      const scheduleBrowse = () => {
        clearTimeout(browseTimer);
        browseTimer = setTimeout(() => { void loadBrowse(input.value); }, 120);
      };
      browseUp.onclick = () => {
        if (busy || !browseParent) return;
        clearPrepared();
        input.value = browseParent;
        input.focus();
        void loadBrowse(browseParent);
      };
      function openTab(entry, retry = false) {
        const target = window.open(workspacePage(entry.id), '_blank');
        if (!target) {
          prepared = entry;
          const manual = entry.action === open;
          if (manual) openLabel.textContent = t('workspace.openTab');
          entry.action.focus();
          showError(t(retry ? 'workspace.popupBlocked' : manual ? 'workspace.popupRetry' : 'workspace.popupRetryHistory'));
          return;
        }
        target.opener = null;
        dialog.close(); closeNav();
        if (hidden.delete(entry.dir)) {
          try { localStorage.setItem(storageKey, JSON.stringify([...hidden])); }
          catch { showError(t('workspace.historySaveFailed')); }
        }
      }
      async function openWorkspace(value, action, { create = false } = {}) {
        if (busy) return;
        const dir = value.trim();
        if (!create && prepared?.action === action && prepared.dir === dir) { openTab(prepared,true); return; }
        clearPrepared();
        if (!dir) { showError(t('workspace.needPath')); input.focus(); return; }
        setBusy(true);
        if (action === open) openLabel.textContent = t(create ? 'workspace.creating' : 'workspace.checking');
        let result, error, missingPath = null;
        try {
          // History entries can disappear too. Registration validates the directory before returning its ID.
          const response = await chatFetch('/api/dirs/add', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(create ? {dir, create:true} : {dir})});
          if (!response.ok && action === open && !create) {
            const data = await readApiJson(response, {fallback:'workspace.openFailed'});
            if (data.code === 'DIR_NOT_FOUND') missingPath = data.path || dir;
            else error = data.error || t('workspace.openFailed');
          } else {
            result = await expectApiJson(response, {fallback:'workspace.openFailed',
              validate:data => apiAcknowledged(data) && typeof data.workspaceId === 'string' && !!data.workspaceId});
          }
        } catch (failure) { error = failure.message; }
        if (!dialog.open) return;
        setBusy(false);
        clearPrepared();
        if (missingPath) {
          const confirmed = await ui.confirmText(
            t('workspace.createConfirm', { path: shortPath(missingPath) }),
            { title: t('workspace.createTitle'), okText: t('workspace.createOk') }
          );
          if (!dialog.open) return;
          if (confirmed) return openWorkspace(dir, action, { create: true });
          input.focus();
          return;
        }
        if (error) { showError(error); (action === open ? input : action).focus(); return; }
        openTab({dir, id:result.workspaceId, action});
      }
      function render() {
        if (prepared && prepared.action !== open) clearPrepared();
        const query=search.input.value.trim().toLocaleLowerCase();
        const matches=entries.filter(entry => ((entry.id && entry.id===currentWorkspaceId) || !hidden.has(entry.dir)) &&
          (!query || `${entry.label} ${entry.dir} ${shortPath(entry.dir)}`.toLocaleLowerCase().includes(query)));
        const limit=PiChatRules.workspaceHistoryPreview;
        const visible=query || expanded ? matches : matches.slice(0,limit);
        list.replaceChildren();
        for(const entry of visible){
          const row=ui.element('div','workspace-picker-row');
          const select=c.button('',{disabled:busy,onClick:event => openWorkspace(entry.dir,event.currentTarget)});
          select.classList.add('workspace-picker-open','ui-nav-row');
          const icon=ui.element('span','ui-icon');icon.innerHTML=ui.icons.folder;
          const text=ui.element('span','workspace-picker-text');
          text.append(ui.element('span','workspace-picker-name',entry.label),ui.element('span','workspace-picker-path',shortPath(entry.dir)));
          select.append(icon,text);
          row.append(select);
          if (entry.id && entry.id === currentWorkspaceId) {
            select.setAttribute('aria-current','true');
            const current=ui.element('span','ui-icon workspace-picker-current');
            current.innerHTML=ui.icons.check;
            current.setAttribute('aria-hidden','true');
            row.append(current);
          } else {
            const remove=ui.element('button','ui-icon');
            remove.type='button';
            remove.disabled=busy;
            remove.title=remove.ariaLabel=t('workspace.removeHistory');
            remove.innerHTML=ui.icons.close;
            remove.onclick=async () => {
              if(!await ui.confirmText(t('workspace.removeConfirm', { label: entry.label }),{title:t('workspace.removeHistory'),okText:t('workspace.removeHistory')}))return;
              try {
                const next=new Set(hidden);next.add(entry.dir);
                localStorage.setItem(storageKey,JSON.stringify([...next]));hidden=next;
                render();ui.showNotice(t('workspace.removed'));search.input.focus();
              }catch{showError(t('workspace.historySaveFailed'));}
            };
            row.append(remove);
          }
          list.append(row);
        }
        if(!visible.length)list.append(ui.element('div','ui-empty',query?t('workspace.noMatch'):t('workspace.noHistory')));
        more.hidden=!!query || matches.length<=limit;
        more.textContent=expanded?t('workspace.collapseHistory'):t('workspace.expandAllCount', { n: matches.length });
        more.setAttribute('aria-expanded',String(expanded));
      }
      dialog.addEventListener('cancel',event => {if(busy)event.preventDefault();});
      view.close.onclick=() => {if(!busy)dialog.close();};
      input.addEventListener('input', () => { clearPrepared(); scheduleBrowse(); });
      dialog.addEventListener('close',() => {clearTimeout(browseTimer);browseVersion++;view.back.remove();trigger?.focus({preventScroll:true});},{once:true});
      view.open();
      void loadBrowse('');
      const loading = ui.element('div','ui-loading',t('history.reading'));
      loading.setAttribute('role','status');
      list.append(loading);
      void appData.read('dirs').then(data => {
        if(!dialog.open)return;
        const known=new Map(data.dirs.map(entry => [entry.dir,entry]));
        for(const dir of data.suggestions || [])if(!known.has(dir))known.set(dir,{dir,label:dir.split('/').filter(Boolean).at(-1) || dir});
        entries=[...known.values()].sort((a,b) => Number(b.id===currentWorkspaceId)-Number(a.id===currentWorkspaceId));
        render();
      }).catch(error => {
        if(!dialog.open)return;
        const failure = ui.element('div','ui-error');
        const message = ui.element('p','',`${t('history.readFailed')} ${error.message}`);
        message.setAttribute('role','alert');
        failure.append(message,c.button(t('common.retry'),{onClick:() => {dialog.close();openDirDialog(trigger);}}));
        list.replaceChildren(failure);
      });
    };

    const closeNav = () => { closeSessionMenus(); document.body.classList.remove('nav'); syncNav(); };

    const narrow = matchMedia('(max-width: 820px)');
    let rail = localStorage.getItem('pi-rail') === "1";
    function syncRailHandle() {
      const handle = document.getElementById('side-resizer');
      if (!handle) return;
      handle.title = rail ? t('sidebar.expandHint') : t('sidebar.resizeHint');
      handle.setAttribute('aria-label', rail ? t('sidebar.expand') : t('sidebar.resize'));
    }
    const openSide = $("#nav"), closeSide = $("#sideToggle");
    function syncNav() {
      const expanded = narrow.matches ? document.body.classList.contains('nav') : !rail;
      openSide.setAttribute('aria-expanded', String(expanded));
      openSide.title = openSide.ariaLabel = t('sidebar.expand');
    }
    function applyRail() {
      document.body.classList.toggle('rail', rail);
      if (!narrow.matches) closeNav();
      syncNav();
      syncRailHandle();
    }
    const setRail = value => { rail = value; localStorage.setItem('pi-rail', value ? "1" : "0"); applyRail(); };
    applyRail();
    narrow.addEventListener("change", applyRail);

    openSide.onclick = () => {
      if (narrow.matches) { document.body.classList.add('nav'); syncNav(); }
      else setRail(false);
      closeSide.focus({preventScroll:true});
    };
    closeSide.onclick = () => {
      if (narrow.matches) closeNav();
      else setRail(true);
      openSide.focus({preventScroll:true});
    };
    $("#backdrop").onclick = closeNav;

    (() => {
      const side = $("#side"), handle = document.createElement("div");
      handle.id = "side-resizer"; handle.tabIndex = 0;
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-label", t('sidebar.resize'));
      handle.setAttribute("aria-orientation", "vertical");
      handle.title = t('sidebar.resizeHint');
      side.append(handle);
      let width = Number(localStorage.getItem('pi-sidebar-ratio')) || null, drag = null;
      const desktop = matchMedia('(min-width:821px)');
      const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const minimum = () => 18 * rem();
      const maximum = () => 22.5 * rem();
      const clampWidth = value => Math.max(minimum(), Math.min(maximum(), value));
      function apply() {
        if (width) document.documentElement.style.setProperty("--sidebar-width", `${clampWidth(width * innerWidth)}px`);
        else document.documentElement.style.removeProperty("--sidebar-width");
        handle.setAttribute("aria-valuemin", String(Math.round(minimum())));
        handle.setAttribute("aria-valuemax", String(maximum()));
        handle.setAttribute("aria-valuenow", String(Math.round(side.getBoundingClientRect().width)));
        dispatchEvent(new Event("workbenchresize"));
      }
      function save(value) {
        width = clampWidth(value) / innerWidth; apply();
        localStorage.setItem('pi-sidebar-ratio', String(width));
      }
      syncRailHandle();
      handle.addEventListener("pointerdown", event => {
        if (document.body.classList.contains("rail")) { if (event.button === 0) { event.preventDefault(); setRail(false); } return; }
        if (event.button !== 0 || !desktop.matches) return;
        event.preventDefault();
        drag = { id:event.pointerId, x:event.clientX, width:side.getBoundingClientRect().width };
        handle.setPointerCapture(event.pointerId); document.body.classList.add("side-dragging");
      });
      handle.addEventListener("pointermove", event => {
        if (drag?.id === event.pointerId) save(drag.width + event.clientX - drag.x);
      });
      const finish = () => { drag = null; document.body.classList.remove("side-dragging"); };
      for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(name, finish);
      handle.addEventListener("dblclick", () => { width = null; localStorage.removeItem('pi-sidebar-ratio'); apply(); });
      handle.addEventListener("keydown", event => {
        if (document.body.classList.contains("rail")) { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setRail(false); } return; }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        save(event.key === "Home" ? minimum() : event.key === "End" ? maximum() : side.getBoundingClientRect().width + (event.key === "ArrowLeft" ? -16 : 16));
      });
      addEventListener("resize", () => { if (!desktop.matches) finish(); apply(); });
      apply();
    })();

    return {refresh:refreshSessions, refreshHistory, row:sessEl, closeNav, openSession};
  }
  return {create};
})();
