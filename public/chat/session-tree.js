import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiUI } from '../core/ui-common.js';
import { activateDrawer, restoreFocus } from '../core/overlay.js';

const branchTones = ['sage', 'amber', 'violet', 'slate', 'rose'];

export function createSessionTree({trigger, host, session, scope, request, randomId, seedDraft, status, unavailable,
  preview, reveal, returnCurrent}) {
  const body = PiUI.element('div', 'chat-body');
  body.append(...host.childNodes);
  host.append(body);
  host.classList.add('chat-with-tree');
  let width = null;
  const collapsed = new Set();
  let searchValue = '';
  let panel, active, changing = false;
  const current = target => target?.sessionId === session.id() && target.workspaceId === session.workspaceId() && target.scope === scope();
  const blocked = () => changing || session.loading() || session.switching() || unavailable();

  function snapshot(data) {
    if (active?.sessionId !== data.sessionId) collapsed.clear();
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
    const backdrop = PiUI.element('div', 'tree-backdrop workbench-drawer-backdrop');
    backdrop.setAttribute('aria-hidden', 'true');
    const back = PiUI.element('aside', 'chat-tree workbench-panel');
    back.id = 'treePreview';
    back.setAttribute('aria-labelledby', 'chatTreeTitle');
    back.innerHTML = `<div class="tree-width-handle" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${PiUI.attribute(t('tree.resize'))}"></div>
      <div class="tree-head workbench-panel-head">
        <h2 class="ui-panel-title" id="chatTreeTitle">${esc(t('tree.title'))}</h2>
        <button type="button" class="ghost ui-touch tree-close" aria-label="${PiUI.attribute(t('tree.close'))}">${icons.close}</button>
      </div>
      <div class="tree-search"></div>
      <p class="tree-guide">${esc(t('tree.previewGuide'))}</p>
      <div class="tree-scroll">
          <div class="tree-origin">${esc(t('tree.origin'))} <span>${esc(t('tree.originNote'))}</span></div>
          <p class="tree-root-status" hidden>${esc(t('tree.atRoot'))}</p>
          <div class="tree-nodes" role="group" aria-label="${PiUI.attribute(t('tree.nodes'))}"></div>
          <p class="tree-no-results" role="status"></p>
      </div>
      <p class="tree-note foot-note" role="status"></p>
      <div class="tree-actions">
        <button type="button" class="ui-button ui-touch tree-view-preview" hidden>${esc(t('tree.viewPreview'))}</button>
        <button type="button" class="ui-button ui-touch tree-return" disabled>${esc(t('tree.returnCurrent'))}</button>
        <button type="button" class="ui-button ui-touch ui-primary tree-continue" disabled>${esc(t('tree.continueHere'))}</button>
      </div>`;
    const list = back.querySelector('.tree-nodes');
    const listStatus = back.querySelector('.tree-no-results');
    const rootStatus = /** @type {HTMLElement} */ (back.querySelector('.tree-root-status'));
    const note = back.querySelector('.foot-note');
    const proceed = /** @type {HTMLButtonElement} */ (back.querySelector('.tree-continue'));
    const restore = /** @type {HTMLButtonElement} */ (back.querySelector('.tree-return'));
    const viewPreview = /** @type {HTMLButtonElement} */ (back.querySelector('.tree-view-preview'));
    const search = PiUI.components.searchField({label:t('tree.search'), value:searchValue});
    back.querySelector('.tree-search').append(search.root);
    const closeButton = back.querySelector('.tree-close');
    host.append(backdrop, back);
    trigger.setAttribute('aria-expanded', 'true');
    let data, selected = preview()?.entryId, listRequest, searchTimer, loadedSearch, dismissDrawer;
    let collapsible = new Set();
    const layoutObserver = new ResizeObserver(syncLayout);
    layoutObserver.observe(host);
    const handle = back.querySelector('.tree-width-handle');

    function syncLayout() {
      const covering = getComputedStyle(backdrop).display !== 'none';
      if (covering && !dismissDrawer) {
        trigger.setAttribute('aria-haspopup', 'dialog');
        dismissDrawer = activateDrawer(back, {backdrop, focus:closeButton, invoker:trigger, fallback:host, requestClose:close});
      } else if (!covering && dismissDrawer) {
        trigger.removeAttribute('aria-haspopup');
        dismissDrawer({restore:false});
        dismissDrawer = null;
      }
      syncPreviewAction();
      applyWidth();
    }

    function syncPreviewAction() {
      const hidden = !dismissDrawer || !preview();
      if (hidden && document.activeElement === viewPreview) restoreFocus(closeButton);
      viewPreview.hidden = hidden;
    }

    function bounds() {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const cap = host.getBoundingClientRect().width * 0.4;
      return {min:Math.min(18 * rem, cap), max:Math.min(32 * rem, cap)};
    }

    function applyWidth() {
      const {min, max} = bounds();
      if (width !== null) back.style.setProperty('--tree-width', `${Math.max(min, Math.min(width, max))}px`);
      else back.style.removeProperty('--tree-width');
      handle.setAttribute('aria-valuemin', String(Math.round(min)));
      handle.setAttribute('aria-valuemax', String(Math.round(max)));
      handle.setAttribute('aria-valuenow', String(Math.round(back.getBoundingClientRect().width)));
    }

    function close(restore = true, destination = null) {
      const returnToTrigger = !destination && (restore || back.contains(document.activeElement));
      clearTimeout(searchTimer);
      listRequest?.abort();
      layoutObserver.disconnect();
      document.body.classList.remove('tree-resizing');
      panel = null;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-haspopup');
      back.remove();
      backdrop.remove();
      if (dismissDrawer) dismissDrawer({restore:returnToTrigger});
      else if (returnToTrigger && !restoreFocus(trigger)) restoreFocus(host, true);
      if (destination && !restoreFocus(destination, true)) restoreFocus(trigger);
      window.dispatchEvent(new Event('workbenchresize'));
      return true;
    }

    function syncActions() {
      const node = data?.nodes.find(node => node.id === selected);
      const locked = data?.archived || session.archived();
      const busy = data?.busy || session.streaming();
      const disabled = blocked() || locked || busy || !node;
      proceed.disabled = disabled || selected === data?.currentId && node?.role !== 'user';
      restore.disabled = !preview() || blocked();
      syncPreviewAction();
      const viewed = preview()?.entryId;
      note.textContent = locked ? t('chat.archivedReadonly') : busy ? t('tree.busy') : '';
      for (const button of list.querySelectorAll('.tree-message')) {
        button.querySelector('.tree-preview-badge').hidden = !viewed || button.getAttribute('data-id') !== viewed;
      }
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
      for (const button of list.querySelectorAll('.tree-message')) button.setAttribute('aria-pressed', String(button.getAttribute('data-id') === id));
      syncActions();
      try { await reveal({id:target.sessionId, workspaceId:target.workspaceId, entryId:id}); }
      catch (error) { if (current(target) && error.name !== 'AbortError') status('error', error.message); }
      if (panel?.target === target) syncActions();
    }

    function render() {
      if (!data) return;
      const focused = document.activeElement;
      const focusedMessage = list.contains(focused) ? focused?.closest('.tree-node')?.querySelector('.tree-message') : null;
      const focusedId = focusedMessage?.getAttribute('data-id');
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
      const roots = groups.get(null) ?? [];
      const first = roots[0];
      const commonHistory = [];
      let boundary = first;
      while (boundary && groups.get(boundary.id)?.length === 1) {
        boundary = groups.get(boundary.id)[0];
        if (groups.get(boundary.id)?.length > 1) break;
        commonHistory.push(boundary);
      }
      const sharedBoundary = groups.get(boundary?.id)?.length > 1 ? boundary : null;

      function hiddenNodes(node, children) {
        if (node === first) return commonHistory;
        const hidden = [];
        const remaining = [...children];
        while (remaining.length) {
          const child = remaining.pop();
          hidden.push(child);
          for (const item of groups.get(child.id) ?? []) remaining.push(item);
        }
        return hidden;
      }

      collapsible = new Set();
      const stack = roots.map(node => ({node, depth:0})).reverse();
      const fragment = document.createDocumentFragment();
      while (stack.length) {
        const {node, depth} = stack.pop();
        if (query && !matches.has(node.id)) continue;
        const children = groups.get(node.id) ?? [];
        const siblings = groups.get(node.parent) ?? [];
        const canFold = node === first ? commonHistory.length > 0 : children.length > 1 || siblings.length > 1 && children.length > 0;
        if (canFold) collapsible.add(node.id);
        const row = document.createElement('div');
        row.className = 'tree-node' + (depth ? ' tree-tone-' + branchTones[(depth - 1) % branchTones.length] : '');
        row.style.setProperty('--depth', String(Math.min(depth, 5)));
        row.toggleAttribute('data-active', node.active);
        const folded = !query && canFold && collapsed.has(node.id);
        if (node === first || canFold) {
          const fold = document.createElement('button');
          fold.type = 'button';
          fold.className = 'tree-disclosure' + (node === first ? ' tree-initial-disclosure' : '');
          fold.disabled = !canFold || !!query;
          fold.title = t(node === first ? 'tree.collapseShared' : 'tree.collapseBranch');
          fold.setAttribute('aria-expanded', String(!folded));
          fold.setAttribute('aria-label', t(folded ? 'tree.expand' : 'tree.collapse', {text:node.text}));
          fold.innerHTML = icons.disclosure;
          fold.onclick = () => {
            if (folded) collapsed.delete(node.id);
            else {
              collapsed.add(node.id);
              if (hiddenNodes(node, children).some(item => item.id === selected)) selected = node.id;
            }
            render();
            const disclosure = messageFor(node.id)?.previousElementSibling;
            if (disclosure instanceof HTMLElement) disclosure.focus({preventScroll:true});
            syncActions();
          };
          row.append(fold);
        } else row.append(PiUI.element('span', 'tree-leaf-dot tree-marker-empty'));

        const button = document.createElement('button');
        button.className = 'tree-message';
        button.type = 'button';
        button.dataset.id = node.id;
        button.setAttribute('aria-pressed', String(node.id === selected));
        const role = node.role === 'user' ? 'user' : node.role === 'assistant' ? 'ai' : 'tool';
        const label = PiUI.element('span', `tree-role tree-role-${role}`);
        label.innerHTML = icons[role === 'user' ? 'treeUser' : role];
        label.title = label.ariaLabel = role === 'ai' ? 'AI' : t(role === 'user' ? 'tree.you' : 'tree.tool');
        const text = PiUI.element('span', 'tree-summary', node.text);
        text.title = node.text;
        button.append(label, text);
        if (data.currentId === node.id) {
          button.setAttribute('aria-current', 'location');
          const badge = PiUI.element('span', 'tree-current', t('tree.current'));
          badge.title = t('tree.currentTitle');
          button.append(badge);
        }
        const previewBadge = PiUI.element('span', 'tree-preview-badge', t('tree.preview'));
        previewBadge.hidden = node.id !== preview()?.entryId;
        button.append(previewBadge);
        button.onclick = () => { void select(node.id); };
        row.append(button);
        fragment.append(row);
        if (folded) {
          const hidden = hiddenNodes(node, children);
          const currentText = hidden.some(item => item.id === data.currentId) ? t('tree.includesCurrent') : '';
          button.append(PiUI.element('span', 'tree-fold-hint', t(node === first ? 'tree.collapsed' : 'tree.collapsedShort', {
            n:hidden.length, current:currentText,
          })));
        }
        const next = folded ? node === first && sharedBoundary ? [sharedBoundary] : [] : children;
        for (let i = next.length - 1; i >= 0; i--) stack.push({node:next[i], depth:depth + (children.length > 1 ? 1 : 0)});
      }
      list.replaceChildren(fragment);
      listStatus.textContent = list.children.length ? '' : t(query !== loadedSearch ? 'tree.loading' : query ? 'tree.noResults' : 'tree.empty');
      rootStatus.hidden = !!data.currentId || !data.nodes.length;
      if (focusedId) {
        const next = messageFor(focusedId);
        if (!restoreFocus(focused === focusedMessage ? next : next?.previousElementSibling) && !restoreFocus(next)) {
          restoreFocus(search.input);
        }
      }
    }

    function messageFor(id) {
      return /** @type {HTMLButtonElement|null} */ (list.querySelector(`.tree-message[data-id="${CSS.escape(id)}"]`));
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
        if (selected) {
          const activeMessage = messageFor(selected);
          if (changed || previous !== selected) activeMessage?.scrollIntoView({block:'nearest'});
        }
      } catch (error) {
        if (!controller.signal.aborted && current(target)) listStatus.textContent = error.message;
      }
    }

    panel = {target, close, refresh, syncActions};
    closeButton.addEventListener('click', () => close());
    search.input.maxLength = 160;
    search.input.addEventListener('input', () => {
      searchValue = search.input.value;
      render();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { void refresh(); }, 120);
    });
    back.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(event.key) ||
          event.target instanceof Element && event.target.closest('input,[role="separator"]')) return;
      const nodes = [...list.querySelectorAll('[data-id]')];
      const focused = nodes.indexOf(document.activeElement);
      const index = focused < 0 ? nodes.findIndex(node => node.getAttribute('data-id') === selected) : focused;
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
      if (collapsible.has(id) && (event.key === 'ArrowRight' || !collapsed.has(id))) {
        if (event.key === 'ArrowRight') collapsed.delete(id);
        else collapsed.add(id);
        render();
      } else if (event.key === 'ArrowLeft' && node?.parent) {
        const parent = messageFor(node.parent);
        if (parent instanceof HTMLElement) { parent.focus(); void select(node.parent); }
      }
    });
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const {min, max} = bounds();
      if (event.key === 'Home') width = min;
      else if (event.key === 'End') width = max;
      else width = back.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 16 : -16);
      applyWidth();
      window.dispatchEvent(new Event('workbenchresize'));
    });
    handle.addEventListener('dblclick', () => {
      width = null;
      applyWidth();
      window.dispatchEvent(new Event('workbenchresize'));
    });
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = event.clientX, initial = back.getBoundingClientRect().width;
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add('tree-resizing');
      const move = event => { width = initial + start - event.clientX; applyWidth(); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', () => {
        handle.removeEventListener('pointermove', move);
        document.body.classList.remove('tree-resizing');
        window.dispatchEvent(new Event('workbenchresize'));
      }, {once:true});
    });
    viewPreview.onclick = () => close(false, body.querySelector('.tree-preview-return'));
    proceed.onclick = () => { if (selected && !proceed.disabled) void change(target, selected, false); };
    restore.onclick = async () => {
      try {
        await returnCurrent();
        if (panel?.target !== target) return;
        collapsed.clear();
        render();
        syncActions();
        if (selected) messageFor(selected)?.scrollIntoView({block:'nearest'});
      } catch (error) { if (current(target)) status('error', error.message); }
    };
    syncLayout();
    if (!dismissDrawer) restoreFocus(closeButton);
    window.dispatchEvent(new Event('workbenchresize'));
    void refresh();
  }

  trigger.addEventListener('click', open);
  return {open, close:() => panel?.close(false) ?? false, snapshot, update, retry:entryId => change(active, entryId, true)};
}
