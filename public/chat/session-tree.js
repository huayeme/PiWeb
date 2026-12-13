import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiUI } from '../core/ui-common.js';

const roleLabel = role => t(({user:'tree.user', assistant:'tree.assistant', compaction:'tree.compaction',
  branch_summary:'tree.branchSummary', custom_message:'tree.extension', toolResult:'tree.tool',
  bashExecution:'tree.tool'})[role] ?? 'tree.record');

export function createSessionTree({trigger, host, session, scope, request, randomId, seedDraft, status, unavailable,
  preview, reveal, returnCurrent}) {
  const body = PiUI.element('div', 'chat-body');
  body.append(...host.childNodes);
  host.append(body);
  host.classList.add('chat-with-tree');
  const mobile = matchMedia('(max-width:760px)');
  let width = null;
  let panel, active, changing = false;
  const current = target => target?.sessionId === session.id() && target.workspaceId === session.workspaceId() && target.scope === scope();
  const blocked = () => changing || session.loading() || session.switching() || unavailable();

  function snapshot(data) {
    active = {sessionId:data.sessionId, workspaceId:session.workspaceId(), scope:scope(),
      leafId:data.treeLeafId, serverEpoch:data.serverEpoch};
    trigger.disabled = !active.sessionId;
    if (panel && !current(panel.target)) panel.close(false);
    panel?.refresh();
  }

  function update(event) {
    if (Object.hasOwn(event, 'treeLeafId') && current(active)) {
      active = {...active, leafId:event.treeLeafId, serverEpoch:event.serverEpoch};
    }
    panel?.refresh();
  }

  async function change(target, entryId, retry) {
    if (!current(target) || blocked() || session.archived()) return;
    if (session.streaming()) { status('notice', t('tree.busy')); return; }
    if (target.leafId === undefined || target.serverEpoch === undefined) return;
    const {sessionId, leafId, serverEpoch} = target;
    changing = true;
    panel?.syncActions();
    try {
      const response = await request(retry ? '/api/retry' : '/api/tree', {
        method:'POST', headers:{'content-type':'application/json', 'x-session-id':sessionId},
        body:JSON.stringify({sessionId, leafId, serverEpoch, entryId, ...(retry ? {requestId:randomId()} : {})}),
      });
      const result = await expectApiJson(response, {fallback:retry ? 'tree.retryFailed' : 'tree.switchFailed', validate:apiAcknowledged});
      if (!current(target)) return;
      if (retry) return;
      if (!result.draft) status('notice', t('tree.switched'));
      else if (!seedDraft(target, result.draft)) status('notice', t('tree.draftPreserved'));
      else status('notice', t('tree.prefilled'));
      if (mobile.matches) panel?.close();
    } catch (error) {
      if (!current(target)) return;
      const definite = error.name === 'AbortError' || (error.status >= 400 && error.status < 500 && error.status !== 408);
      status('error', definite ? error.message : t(retry ? 'tree.retryUncertain' : 'tree.switchUncertain'));
    } finally {
      changing = false;
      panel?.refresh();
    }
  }

  function open() {
    if (panel) { panel.close(); return; }
    if (blocked() || !current(active)) return;
    const target = {...active};
    const {escape:esc, icons} = PiUI;
    const backdrop = PiUI.element('button', 'tree-backdrop');
    backdrop.tabIndex = -1;
    backdrop.ariaLabel = t('ui.close');
    const back = PiUI.element('aside', 'chat-tree');
    back.id = 'chatTree';
    back.setAttribute('aria-labelledby', 'chatTreeTitle');
    back.innerHTML = `<div class="tree-width-handle" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${PiUI.attribute(t('tree.resize'))}"></div>
      <div class="tree-head">
        <h2 class="ui-panel-title" id="chatTreeTitle">${esc(t('tree.title'))}</h2>
        <button type="button" class="ghost tree-close" aria-label="${PiUI.attribute(t('ui.close'))}">${icons.close}</button>
      </div>
      <div class="tree-search"></div>
      <div class="tree-nav">
          <p class="tree-root-status" hidden>${esc(t('tree.atRoot'))}</p>
          <div class="tree-list" role="group" aria-label="${esc(t('tree.title'))}"></div>
          <p class="tree-list-status" role="status"></p>
      </div>
      <p class="tree-note foot-note" role="status"></p>
      <div class="tree-actions">
        <button type="button" class="ui-button tree-return" disabled>${esc(t('tree.returnCurrent'))}</button>
        <button type="button" class="ui-button ui-primary tree-continue" disabled>${esc(t('tree.continueHere'))}</button>
      </div>`;
    const list = back.querySelector('.tree-list');
    const listStatus = back.querySelector('.tree-list-status');
    const rootStatus = /** @type {HTMLElement} */ (back.querySelector('.tree-root-status'));
    const note = back.querySelector('.foot-note');
    const proceed = /** @type {HTMLButtonElement} */ (back.querySelector('.tree-continue'));
    const restore = /** @type {HTMLButtonElement} */ (back.querySelector('.tree-return'));
    const search = PiUI.components.searchField({label:t('tree.search')});
    back.querySelector('.tree-search').append(search.root);
    const closeButton = back.querySelector('.tree-close');
    host.append(backdrop, back);
    closeButton.focus({preventScroll:true});
    trigger.setAttribute('aria-expanded', 'true');
    let data, selected = preview()?.entryId, listRequest, searchTimer, loadedSearch;
    const collapsed = new Set();
    const heightObserver = new ResizeObserver(applyWidth);
    heightObserver.observe(host);
    const handle = /** @type {HTMLElement} */ (back.querySelector('.tree-width-handle'));

    function applyWidth() {
      const cap = host.clientWidth * 0.45;
      const min = Math.min(280, cap), max = Math.max(min, Math.min(512, cap));
      if (width !== null) back.style.setProperty('--tree-width', `${Math.max(min, Math.min(width, max))}px`);
      handle.setAttribute('aria-valuemin', String(Math.round(min)));
      handle.setAttribute('aria-valuemax', String(Math.round(max)));
      handle.setAttribute('aria-valuenow', String(Math.round(back.getBoundingClientRect().width)));
    }

    function close(restoreFocus = true) {
      clearTimeout(searchTimer);
      listRequest?.abort();
      heightObserver.disconnect();
      panel = null;
      trigger.setAttribute('aria-expanded', 'false');
      back.remove();
      backdrop.remove();
      window.dispatchEvent(new Event('workbenchresize'));
      if (restoreFocus && trigger.isConnected) trigger.focus({preventScroll:true});
    }

    function syncActions() {
      const node = data?.nodes.find(node => node.id === selected);
      const locked = data?.archived || session.archived();
      const busy = data?.busy || session.streaming();
      const disabled = blocked() || locked || busy || !node;
      proceed.disabled = disabled || selected === data?.currentId && node?.role !== 'user';
      restore.disabled = !preview() || blocked();
      note.textContent = locked ? t('chat.archivedReadonly') : busy ? t('tree.busy') : '';
    }

    async function query(controller, searchText = '') {
      const params = new URLSearchParams({sessionId:target.sessionId});
      if (searchText) params.set('q', searchText);
      const response = await request(`/api/tree?${params}`, {cache:'no-store', signal:controller.signal});
      return expectApiJson(response, {fallback:'tree.loadFailed', validate:value => value?.sessionId === target.sessionId &&
        Array.isArray(value.nodes)});
    }

    async function select(id) {
      selected = id;
      for (const button of list.querySelectorAll('.tree-node')) button.setAttribute('aria-pressed', String(button.getAttribute('data-id') === id));
      syncActions();
      if (mobile.matches) close();
      try { await reveal({id:target.sessionId, workspaceId:target.workspaceId, entryId:id}); }
      catch (error) { if (current(target) && error.name !== 'AbortError') status('error', error.message); }
      if (panel?.target === target) syncActions();
    }

    function render() {
      if (!data) return;
      const focused = list.contains(document.activeElement) && document.activeElement?.getAttribute('data-id');
      const query = search.input.value.trim().toLocaleLowerCase();
      const nodes = new Map(data.nodes.map(node => [node.id, node]));
      const matches = new Set();
      const groups = new Map();
      for (const node of data.nodes) {
        if (query && (loadedSearch === query && node.match || node.text.toLocaleLowerCase().includes(query))) {
          for (let match = node; match && !matches.has(match.id); match = nodes.get(match.parent)) matches.add(match.id);
        }
        if (!groups.has(node.parent)) groups.set(node.parent, []);
        groups.get(node.parent).push(node);
      }
      const stack = (groups.get(null) ?? []).map(node => ({node, depth:0})).reverse();
      const fragment = document.createDocumentFragment();
      while (stack.length) {
        const {node, depth} = stack.pop();
        if (query && !matches.has(node.id)) continue;
        const row = document.createElement('div');
        row.className = 'tree-row';
        row.style.setProperty('--tree-depth', String(Math.min(depth, 6)));
        row.toggleAttribute('data-active', node.active);
        const children = groups.get(node.id) ?? [];
        if (children.length && !query) {
          const fold = document.createElement('button');
          fold.type = 'button';
          fold.className = 'ghost tree-fold';
          fold.setAttribute('aria-expanded', String(!collapsed.has(node.id)));
          fold.setAttribute('aria-label', t(collapsed.has(node.id) ? 'tree.expand' : 'tree.collapse', {text:node.text}));
          fold.innerHTML = collapsed.has(node.id) ? icons.chevronRight : icons.chevronDown;
          fold.onclick = () => {
            if (collapsed.has(node.id)) collapsed.delete(node.id);
            else collapsed.add(node.id);
            render();
            list.querySelector(`.tree-node[data-id="${CSS.escape(node.id)}"]`)?.closest('.tree-row')?.querySelector('button')?.focus();
          };
          row.append(fold);
        }
        const button = document.createElement('button');
        button.className = 'tree-node';
        button.type = 'button';
        button.dataset.id = node.id;
        button.setAttribute('aria-pressed', String(node.id === selected));
        button.title = node.text;
        const label = document.createElement('span');
        label.className = 'tree-role';
        label.textContent = roleLabel(node.role);
        const text = document.createElement('span');
        text.className = 'tree-node-text';
        text.textContent = node.text;
        button.append(label, text);
        if (data.currentId === node.id) {
          const current = document.createElement('span');
          current.className = 'tree-current';
          current.textContent = t('tree.current');
          button.append(current);
        }
        button.onclick = () => { void select(node.id); };
        row.append(button);
        fragment.append(row);
        if (query || !collapsed.has(node.id)) {
          for (let i = children.length - 1; i >= 0; i--) stack.push({node:children[i], depth:depth + (children.length > 1 ? 1 : 0)});
        }
      }
      list.replaceChildren(fragment);
      listStatus.textContent = list.children.length ? '' : t(query !== loadedSearch ? 'tree.loading' : query ? 'tree.noResults' : 'tree.empty');
      rootStatus.hidden = !!data.currentId || !data.nodes.length;
      const focusTarget = focused && list.querySelector(`.tree-node[data-id="${CSS.escape(focused)}"]`);
      if (focusTarget instanceof HTMLElement) focusTarget.focus({preventScroll:true});
    }

    async function refresh() {
      if (!current(target)) { close(false); return; }
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      const searchText = search.input.value.trim().toLocaleLowerCase();
      if (!data) listStatus.textContent = t('tree.loading');
      try {
        const next = await query(controller, searchText);
        if (controller.signal.aborted || !current(target)) return;
        const previous = selected;
        const previewed = preview()?.entryId;
        const changed = data?.leafId !== next.leafId;
        loadedSearch = searchText;
        data = next;
        Object.assign(target, {leafId:data.leafId, serverEpoch:data.serverEpoch});
        selected = data.nodes.some(node => node.id === previewed) ? previewed : data.currentId ?? data.nodes.at(-1)?.id;
        render();
        syncActions();
        if ((changed || previous !== selected) && selected) {
          list.querySelector(`.tree-node[data-id="${CSS.escape(selected)}"]`)?.scrollIntoView({block:'nearest'});
        }
      } catch (error) {
        if (!controller.signal.aborted && current(target)) listStatus.textContent = error.message;
      }
    }

    panel = {target, close, refresh, syncActions};
    closeButton.addEventListener('click', () => close());
    backdrop.addEventListener('click', () => close());
    search.input.maxLength = 160;
    search.input.addEventListener('input', () => {
      render();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { void refresh(); }, 120);
    });
    list.addEventListener('keydown', event => {
      if (!(event instanceof KeyboardEvent)) return;
      if (!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(event.key)) return;
      const nodes = [...list.querySelectorAll('[data-id]')];
      const index = nodes.indexOf(document.activeElement);
      if (index < 0) return;
      event.preventDefault();
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const next = nodes[index + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next instanceof HTMLElement) { next.focus(); void select(next.dataset.id); }
        return;
      }
      if (search.input.value.trim()) return;
      const id = nodes[index].getAttribute('data-id');
      const node = data?.nodes.find(node => node.id === id);
      const hasChildren = data?.nodes.some(node => node.parent === id);
      if (hasChildren && (event.key === 'ArrowRight' || !collapsed.has(id))) {
        if (event.key === 'ArrowRight') collapsed.delete(id);
        else collapsed.add(id);
        render();
      } else if (event.key === 'ArrowLeft' && node?.parent) {
        const parent = list.querySelector(`[data-id="${CSS.escape(node.parent)}"]`);
        if (parent instanceof HTMLElement) { parent.focus(); void select(node.parent); }
      }
    });
    back.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      width = back.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 16 : -16);
      applyWidth();
      window.dispatchEvent(new Event('workbenchresize'));
    });
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = event.clientX, initial = back.getBoundingClientRect().width;
      handle.setPointerCapture(event.pointerId);
      const move = event => { width = initial + start - event.clientX; applyWidth(); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', () => {
        handle.removeEventListener('pointermove', move);
        window.dispatchEvent(new Event('workbenchresize'));
      }, {once:true});
    });
    proceed.onclick = () => { if (selected && !proceed.disabled) void change(target, selected, false); };
    restore.onclick = () => { void returnCurrent().catch(error => status('error', error.message)); };
    applyWidth();
    window.dispatchEvent(new Event('workbenchresize'));
    void refresh();
  }

  trigger.addEventListener('click', open);
  return {open, snapshot, update, retry:entryId => change(active, entryId, true)};
}
