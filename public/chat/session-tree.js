
(() => {
const {escape:esc, attribute:attr} = PiUI;

function treeInitialHistory(nodes) {
  const first = nodes.find(n => n.parent === null);
  if (!first) return { first: null, hidden: [], boundary: null };
  const children = new Map();
  for (const n of nodes) { if (!children.has(n.parent)) children.set(n.parent, []); children.get(n.parent).push(n); }
  const hidden = [];
  let cursor = first;
  while (true) {
    const next = children.get(cursor.id) || [];
    if (next.length > 1) return { first, hidden, boundary: cursor };
    if (!next.length) return { first, hidden, boundary: null };
    cursor = next[0];
    if ((children.get(cursor.id) || []).length > 1) return { first, hidden, boundary: cursor };
    hidden.push(cursor);
  }
}

function treeBranchStyles(nodes) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const children = new Map();
  const levels = new Map();
  const tones = ['sage', 'amber', 'violet', 'slate', 'rose'];
  for (const n of nodes) { if (!children.has(n.parent)) children.set(n.parent, []); children.get(n.parent).push(n); }
  function level(id) {
    if (levels.has(id)) return levels.get(id);
    const n = byId.get(id);
    const depth = n && byId.has(n.parent) ? level(n.parent) + ((children.get(n.parent) || []).length > 1 ? 1 : 0) : 0;
    levels.set(id, depth); return depth;
  }
  return new Map(nodes.map(n => {
    const depth = level(n.id);
    const childCount = (children.get(n.id) || []).length;
    const branchEntry = (children.get(n.parent) || []).length > 1;
    return [n.id, {branchDepth:depth, color:depth ? tones[(depth - 1) % tones.length] : 'neutral', foldable:childCount > 1 || (branchEntry && childCount > 0)}];
  }));
}

  function create({ bridge:panelBridge, request:chatFetch, chat, stream, input, sendBtn, session, follow, reload:loadState, status:setStatus, resizeInput, treeHost, triggerAnchor}) {

  const trigger = document.createElement('button');
  trigger.className = 'ghost';
  trigger.id = 'treePreviewToggle';
  trigger.title = trigger.ariaLabel = t('tree.title');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', 'treePreview');
  trigger.innerHTML = PiUI.icons.tree;
  triggerAnchor.before(trigger);
  const panel = document.createElement('aside');
  panel.id = 'treePreview';
  panel.hidden = true;
  panel.setAttribute('aria-labelledby', 'treeTitle');
  panel.innerHTML = `<div class="tree-width-handle" role="separator" aria-label="${attr(t('tree.resize'))}" aria-orientation="vertical" tabindex="0"></div>
    <div class="tree-head"><h2 id="treeTitle">${esc(t('tree.title'))}</h2><button type="button" class="ui-icon tree-close" aria-label="${attr(t('tree.close'))}">${PiUI.icons.close}</button></div>
    <div class="tree-search"></div>
    <div class="tree-scroll">
      <h3 class="tree-section-title" id="treeHistoryTitle" hidden>${esc(t('tree.nodes'))}</h3>
      <div class="tree-nodes ui-card" role="group" aria-labelledby="treeHistoryTitle"></div>
      <div class="tree-notice" role="status" hidden><span class="tree-notice-icon" aria-hidden="true"></span><p class="tree-notice-title"></p><p class="tree-notice-detail" hidden></p></div>
    </div>
    <div class="tree-actions"><button type="button" class="ui-button tree-return" disabled>${esc(t('tree.returnCurrent'))}</button><button type="button" class="ui-button ui-primary tree-continue" disabled>${esc(t('tree.continueHere'))}</button></div>`;

  const notice = panel.querySelector('.tree-notice');
  const noticeIcons = {empty:PiUI.icons.tree, search:PiUI.icons.search, loading:PiUI.icons.tree, error:PiUI.icons.alert};
  function showNotice(kind, title, detail = '') {
    if (notice.dataset.kind !== kind) {
      notice.dataset.kind = kind;
      notice.querySelector('.tree-notice-icon').innerHTML = noticeIcons[kind];
    }
    notice.querySelector('.tree-notice-title').textContent = title;
    const description = notice.querySelector('.tree-notice-detail');
    description.textContent = detail;
    description.hidden = !detail;
    notice.hidden = false;
  }
  const search = PiUI.components.search({label:t('tree.search'),placeholder:t('tree.searchPlaceholder')});
  panel.querySelector('.tree-search').append(search.root);
  const chatPane = treeHost;
  const chatBody = document.createElement('div');
  chatBody.className = 'chat-body';
  chatBody.append(...chatPane.childNodes);
  const backdrop = document.createElement('button');
  backdrop.type = 'button';
  backdrop.className = 'tree-backdrop';
  backdrop.hidden = true;
  backdrop.tabIndex = -1;
  backdrop.setAttribute('aria-label', t('tree.close'));
  chatPane.append(chatBody, backdrop, panel);
  chatPane.classList.add('chat-with-tree');
  let nodes = [];
  let treeSessionId = null;
  let loadVersion = 0, treeLoading = false;
  let treeSignature = "";
  let navigating = false;
  let browseVersion = 0;
  async function browse(id) {
    const version = ++browseVersion, sessionId = session.id();
    const current = () => version === browseVersion && !panel.hidden && session.id() === sessionId;
    if (treeSessionId !== sessionId) return;
    try {
      const snapshot = await loadState({entryId:id, sessionId});
      if (!current() || !snapshot || snapshot.sessionId !== sessionId || !snapshot.preview || !session.browsing()) return;
      const target = [...stream.querySelectorAll('[data-entry-id], [data-tree-entry]')].find(el => el.dataset.treeEntry === id || el.dataset.entryId === id);
      if (target) {
        follow(false);
        const location = target.classList.contains('tree-message-anchor') ? target.nextElementSibling || target.parentElement : target;
        const top = location.getBoundingClientRect().top - chat.getBoundingClientRect().top + chat.scrollTop;
        chat.scrollTop = Math.max(0, top - 40);
        const highlight = target.classList.contains('tree-message-anchor') ? target.parentElement : target;
        highlight.classList.add('tree-location-highlight');
        setTimeout(() => highlight.classList.remove('tree-location-highlight'), 1400);
      }
      setStatus('notice', t('tree.viewingRoute'));
      panel.querySelector('.tree-return').disabled = false;
    } catch (e) { if (current()) setStatus('error', e.message); }
  }

  const syncReturn = () => {
    panel.querySelector('.tree-return').disabled = !session.browsing();
  };
  panel.querySelector('.tree-return').addEventListener('click', async () => {
    const version = ++browseVersion, sessionId = session.id();
    const current = () => version === browseVersion && !panel.hidden && session.id() === sessionId;
    try {
      const snapshot = await loadState({followBottom:true});
      if (!current() || !snapshot || snapshot.sessionId !== sessionId || snapshot.preview || session.browsing()) return;
      selected = null;
      initialHistoryCollapsed = false; collapsed.clear();
      treeSignature = '';
      await loadTree();
      if (!current() || session.browsing()) return;
      list.querySelector(`[data-id="${selected}"]`)?.scrollIntoView({block:'nearest'});
      syncReturn();
    } catch (e) { if (current()) setStatus('error', e.message); }
  });
  async function loadTree() {
    if (treeLoading) return;
    treeLoading = true;
    const requestedSession = session.id();
    if (!nodes.length && !treeSignature) showNotice('loading', t('tree.loading'));
    const version = ++loadVersion;
    try {
      const response = await chatFetch("/api/tree");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t('tree.loadFailed'));
      if (version !== loadVersion || panel.hidden || (requestedSession && requestedSession !== session.id())) return;
      const signature = JSON.stringify(data);
      if (signature === treeSignature) { renderNotice(); return; }
      treeSignature = signature;
      if (treeSessionId !== data.sessionId) { collapsed.clear(); initialHistoryCollapsed = false; selected = null; }
      treeSessionId = data.sessionId;
      const styles = treeBranchStyles(data.nodes);
      const mapped = new Map();
      nodes = data.nodes.map(n => {
        const parent = mapped.get(n.parent);
        const item = { ...n, ...styles.get(n.id), depth: parent ? parent.depth + 1 : 0, content: n.content ?? n.text,
          time: n.time ? new Date(n.time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) : '' };
        mapped.set(item.id, item); return item;
      });
      if (!nodes.some(n => n.id === selected)) selected = nodes.some(n => n.id === data.leafId) ? data.leafId : nodes.at(-1)?.id;
      render();
      panel.querySelector('.tree-continue').disabled = session.archived() || navigating || data.streaming || !selected || nodes.find(n => n.id === selected)?.current;
    } catch (e) {
      showNotice('error', t('tree.loadFailed'), t('tree.loadFailedDetail', { message: e.message }));
    } finally { treeLoading = false; }
  }
  panel.querySelector('.tree-continue').addEventListener('click', async () => {
    if (session.archived()) return;
    if (navigating || !selected) return;
    const sessionId = session.id(), entryId = selected;
    if (treeSessionId !== sessionId) return;
    navigating = true;
    const version = ++browseVersion;
    const sameSession = () => session.id() === sessionId;
    const current = () => version === browseVersion && !panel.hidden && sameSession();
    const button = panel.querySelector('.tree-continue'); button.disabled = true;
    try {
      session.setBranchMutation(true);
      const response = await chatFetch("/api/tree", {method:'POST', headers:{'Content-Type':'application/json','x-session-id':sessionId}, body:JSON.stringify({sessionId, entryId})});
      const result = await response.json();
      if (!sameSession()) return;
      if (!response.ok) throw new Error(result.error || t('session.switchFailed'));
      // Closing the tree cancels its UI feedback, not the committed branch change.
      const snapshot = await loadState({reason:'tree-continue'});
      if (!snapshot || snapshot.sessionId !== sessionId || !sameSession() || snapshot.preview || session.browsing()) return;
      if (result.editorText && !input.value.trim()) { input.value = result.editorText; resizeInput(); }
      if (current()) setStatus('notice', result.editorText ? t('tree.backBeforePrompt') : t('tree.switched'));
    } catch (e) { if (sameSession()) setStatus('error', e.message); }
    finally {
      session.setBranchMutation(false); navigating = false;

      select(selected);
      if (!panel.hidden && sameSession()) { treeSignature = ''; await loadTree(); }
    }
  });
  const list = panel.querySelector('.tree-nodes');
  const sectionTitle = panel.querySelector('.tree-section-title');
  const collapsed = new Set();
  let initialHistoryCollapsed = false;
  let selected = null;
  let query = '';
  const descendants = id => nodes.filter(n => {
    let p = n.parent;
    while (p !== null) { if (p === id) return true; p = nodes.find(n => n.id === p)?.parent ?? null; }
    return false;
  });
  function select(id) {
    selected = id;
    const item = nodes.find(n => n.id === id);
    if (!item) return;
    panel.querySelector('.tree-continue').disabled = session.archived() || navigating || session.streaming() || item.current;
    list.querySelectorAll('.tree-message').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === id)));

  }
  function renderNotice() {
    const hasResults = list.children.length > 0;
    sectionTitle.hidden = !hasResults;
    if (hasResults) notice.hidden = true;
    else if (nodes.length) showNotice('search', t('tree.noResults'), t('tree.noResultsDetail'));
    else showNotice('empty', t('tree.empty'), t('tree.emptyDetail'));
  }
  function render() {
    const matches = new Set();
    if (query) nodes.filter(n => n.content.includes(query)).forEach(n => {
      matches.add(n.id); let p = n.parent;
      while (p !== null) { matches.add(p); p = nodes.find(n => n.id === p)?.parent ?? null; }
    });
    list.replaceChildren();
    const initial = treeInitialHistory(nodes);
    function visit(n) {
      if (query && !matches.has(n.id)) return;
      const children = nodes.filter(child => child.parent === n.id);
      const row = document.createElement('div');
      row.className = 'tree-node tree-tone-' + n.color;
      row.style.setProperty('--depth', Math.min(n.branchDepth, 5));
      const isInitial = n.id === initial.first?.id;
      if (isInitial || n.foldable) {
        const toggle = document.createElement('button');
        toggle.className = 'tree-disclosure' + (isInitial ? ' tree-initial-disclosure' : '');
        const isCollapsed = isInitial ? initialHistoryCollapsed : collapsed.has(n.id);
        toggle.disabled = isInitial && initial.hidden.length === 0;
        toggle.title = isInitial ? t('tree.collapseShared') : t('tree.collapseBranch');
        toggle.setAttribute('aria-expanded', String(query ? true : !isCollapsed));
        toggle.setAttribute('aria-label', t(isCollapsed ? 'tree.expandLabel' : 'tree.collapseLabel', { part: isInitial ? t('tree.sharedHistory') : t('tree.branch'), text: n.text }));
        toggle.innerHTML = PiUI.icons.disclosure;
        toggle.addEventListener('click', () => {
          if (query) return;
          if (isInitial) {
            initialHistoryCollapsed = !initialHistoryCollapsed;
            if (initialHistoryCollapsed && initial.hidden.some(item => item.id === selected)) select(n.id);
            render();
            list.querySelector('.tree-initial-disclosure')?.focus({preventScroll:true});
            return;
          }
          const closing = !collapsed.has(n.id);
          if (closing) { collapsed.add(n.id); if (descendants(n.id).some(d => d.id === selected)) select(n.id); }
          else collapsed.delete(n.id);
          render();
          list.querySelector(`.tree-message[data-id="${selected}"]`)?.focus({preventScroll:true});
        });
        row.append(toggle);
      } else {
        const dot = document.createElement('span');
        dot.className = 'tree-leaf-dot';
        dot.setAttribute('aria-hidden', 'true');
        row.append(dot);
      }
      const message = document.createElement('button');
      message.type = 'button'; message.className = 'tree-message'; message.dataset.id = n.id;
      const title = document.createElement('span'); title.className = 'tree-summary'; title.textContent = n.text; title.title = n.text;
      const meta = document.createElement('span'); meta.className = 'tree-meta';
      const role = document.createElement('span');
      role.textContent = n.who === 'ai' ? 'Pi' : n.who === 'you' ? t('tree.you') : t(['toolResult', 'bashExecution'].includes(n.role) ? 'tree.tool' : 'tree.record');
      meta.append(role);
      if (n.time) { const time = document.createElement('span'); time.className = 'tree-time'; time.textContent = n.time; meta.append(time); }
      if (n.current) { const badge = document.createElement('span'); badge.className = 'tree-current'; badge.textContent = t('tree.currentBadge'); meta.append(badge); }
      message.append(title, meta);
      message.addEventListener('click', () => { select(n.id); browse(n.id); message.focus({preventScroll:true}); });
      row.append(message); list.append(row);
      if (!query && isInitial && initialHistoryCollapsed) {
        const hint = document.createElement('span'); hint.className = 'tree-fold-hint';
        hint.textContent = t('tree.collapsed', { n: initial.hidden.length, current: initial.hidden.some(item => item.current) ? t('tree.includesCurrent') : '' });
        meta.append(hint);
        if (initial.boundary && initial.boundary.id !== n.id) visit(initial.boundary);
        else if (initial.boundary) children.forEach(visit);
      } else if (!query && collapsed.has(n.id)) {
        const hidden = descendants(n.id);
        const hint = document.createElement('span'); hint.className = 'tree-fold-hint';
        hint.textContent = t('tree.collapsed', { n: hidden.length, current: hidden.some(d => d.current) ? t('tree.includesCurrent') : '' });
        meta.append(hint);
      } else children.forEach(visit);
    }
    nodes.filter(n => n.parent === null).forEach(visit);
    renderNotice();
    select(selected);
  }
  let treeWidthInitialized = false;
  const open = (value, restoreFocus = true) => {
    if (value && !treeWidthInitialized) {
      panel.style.setProperty('--tree-width', `${.32 * 100}%`);
      treeWidthInitialized = true;
    }
    if (!value) ++browseVersion;
    panel.hidden = !value;
    backdrop.hidden = !value;
    document.body.classList.toggle('tree-preview-open', value);
    trigger.setAttribute('aria-expanded', String(value));
    if (!value) { if (restoreFocus) trigger.focus(); }
    else { syncReturn(); treeSignature = ''; loadTree(); const active = list.querySelector(`[data-id="${selected}"]`); active?.focus({preventScroll:true}); active?.scrollIntoView({block:'nearest'}); }
  };

  const refresh = () => { if (!panel.hidden && !navigating) void loadTree(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  panelBridge.handle('tree-toggle', () => open(panel.hidden));
  trigger.addEventListener('click', () => {
    open(panel.hidden);
  });
  backdrop.addEventListener('click', () => open(false));
  panel.querySelector('.tree-close').addEventListener('click', () => open(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) open(false); });
  search.input.addEventListener('input', () => { query = search.input.value.trim(); render(); });
  document.addEventListener('keydown', e => {
    if (panel.hidden || !['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key)) return;
    if (e.target.closest('input, textarea, select, [contenteditable="true"], [role="separator"]')) return;
    const visible = [...list.querySelectorAll('.tree-message')];
    if (!visible.length) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!query) {
        const initial = treeInitialHistory(nodes);
        if (selected === initial.first?.id) initialHistoryCollapsed = e.key === 'ArrowLeft' && initial.hidden.length > 0;
        else if (e.key === 'ArrowRight') collapsed.delete(selected);
        else if (nodes.find(n => n.id === selected)?.foldable && !collapsed.has(selected)) collapsed.add(selected);
        else if (nodes.find(n => n.id === selected)?.parent !== null) {
          let parent = nodes.find(n => n.id === selected)?.parent;
          while (parent && !visible.some(b => b.dataset.id === parent)) parent = nodes.find(n => n.id === parent)?.parent;
          if (parent) selected = parent;
        }
        render();
      }
    } else {
      const index = visible.findIndex(b => b.dataset.id === selected);
      const next = visible[Math.max(0, Math.min(visible.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))];
      select(next.dataset.id); browse(next.dataset.id);
    }
    const active = list.querySelector(`[data-id="${selected}"]`);
    active?.focus({preventScroll:true}); active?.scrollIntoView({block:'nearest'});
  });
  let width = chatPane.getBoundingClientRect().width * .32;
  function resize(axis, value) {
    if (axis === 'width') {
      const available = chatPane.getBoundingClientRect().width;
      width = Math.max(available * .22, Math.min(available * .4, value));
      panel.style.setProperty('--tree-width', `${width / available * 100}%`);
    }
    const handle = panel.querySelector('.tree-width-handle');
    handle.setAttribute('aria-valuenow', Math.round(width));
  }
  for (const axis of ['width']) {
    const handle = panel.querySelector('.tree-width-handle');
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      const start = e.clientX;
      const initial = panel.getBoundingClientRect().width;
      const move = ev => resize(axis, initial + start - ev.clientX);
      const finish = () => {
        handle.removeEventListener('pointermove', move);
        document.body.classList.remove('tree-resizing');
      };
      document.body.classList.add('tree-resizing');
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', finish, {once:true});
      handle.addEventListener('lostpointercapture', finish, {once:true});
    });
    handle.addEventListener('keydown', e => {
      const keys = ['ArrowLeft', 'ArrowRight'];
      if (!keys.includes(e.key)) return;
      e.preventDefault(); resize(axis, panel.offsetWidth + (e.key === keys[0] ? 20 : -20));
    });
  }
  render();

    return {open:()=>open(true),syncReturn,refresh};
  }
  window.PiSessionTree = {create, initialHistory:treeInitialHistory, branchStyles:treeBranchStyles};
})();
