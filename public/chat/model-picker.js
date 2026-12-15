import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { nextChoice } from '../core/choice-navigation.js';

export function createModelPicker({view, request, appData, dataScope, canSelect, panels, closeCommands, switching, openModelSettings}) {
  const $ = selector => document.querySelector(selector);
  const {icons:ICON, escape:esc} = PiUI;
  const {place:placePanel, forget:forgetPanel} = panels;
  let models = [], currentModel = null, currentProvider = null, currentModelName = null, unavailableModel = null;
  const isCurrentModel = m => m.id === currentModel && (!currentProvider || m.provider === currentProvider);
  let modelSelectionVersion = 0;
  let loadedScope, loadedRevision, loadError = false;
  const catalogCurrent = () => loadedScope === dataScope() && loadedRevision === appData.revision('models');

  function applySelectedModel(model, sessionId, unavailable = null) {
    if (sessionId !== view.id) return false;
    const id = model?.id ?? null;
    const provider = model?.provider ?? null;
    const sameModel = id === currentModel && provider === currentProvider;
    const name = model?.name ?? (sameModel ? currentModelName : null);
    const selectionChanged = !sameModel || unavailable?.id !== unavailableModel?.id ||
      unavailable?.provider !== unavailableModel?.provider;
    if (!selectionChanged && name === currentModelName) return false;
    modelSelectionVersion++;
    currentModel = id;
    currentProvider = provider;
    currentModelName = name;
    unavailableModel = unavailable;
    if (model && catalogCurrent()) {
      const index = models.findIndex(m => m.id === id && m.provider === provider);
      if (index >= 0) models[index] = {...models[index], ...model};
    }
    paintModelLabel();
    renderModelMenu();
    return selectionChanged;
  }

  const pretty = (m) => m.name || m.id;
  const modelLabel = () => {
    if (currentModel) return pretty((catalogCurrent() && models.find(isCurrentModel)) || {id:currentModel, name:currentModelName});
    return unavailableModel ? t('model.unavailableShort', { model:unavailableModel.id }) : t('model.none');
  };
  function paintModelLabel() {
    const label = modelLabel();
    $("#modelName").textContent = label;
    $("#model").title = `${t('chat.modelPicker')} · ${label}`;
  }
  const shortCtx = (n) => (!n ? "" : n >= 1000000 ? `${(n / 1000000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

  const trigger = $('#model'), picker = $('#picker'), menu = $('#modelMenu');
  const list = PiUI.element('div', 'list');
  list.id = 'modelOptions';
  list.setAttribute('aria-label', t('chat.modelPicker'));
  let modelQuery = '', search = null;
  menu.append(list);

  function renderModelMenu() {
    const hasModels = catalogCurrent() && models.length;
    const restore = menu.contains(document.activeElement);
    if (hasModels && !search) {
      search = PiUI.components.searchField({label:t('model.search'), placeholder:t('model.searchPlaceholder'), value:modelQuery,
        onChange:value => {
          modelQuery = value;
          renderModelList();
          if (picker.classList.contains('open')) placePanel(menu, trigger, {above:true, matchWidth:true, align:'end'});
        }});
      search.root.classList.add('model-search');
      search.input.setAttribute('aria-controls', list.id);
      list.before(search.root);
    } else if (!hasModels && search) {
      search.root.remove();
      search = null;
    }
    renderModelList();
    if (picker.classList.contains('open')) {
      placePanel(menu, trigger, {above:true, matchWidth:true, align:'end'});
      if (restore && !menu.contains(document.activeElement)) {
        (search?.input || list.querySelector('button') || menu).focus({preventScroll:true});
      }
    }
  }

  function renderModelList() {
    const focused = document.activeElement?.closest('.model-option');
    list.replaceChildren();
    list.removeAttribute('role');
    if (!catalogCurrent()) {
      const status = PiUI.element('div', 'none');
      status.setAttribute('role', 'status');
      status.textContent = t(loadError ? 'model.loadFailed' : 'model.loading');
      list.append(status);
      if (loadError) list.append(PiUI.components.button(t('common.retry'), {onClick:() => { void loadModels(); }}));
      return;
    }
    if (!models.length) {
      const d = document.createElement("div");
      d.className = "none";
      d.textContent = t('model.empty');
      const go = PiUI.components.button(t('model.openSettings'), {touch:true, onClick:() => { closeMenu(true); openModelSettings(); }});
      go.classList.add('model-empty-action');
      list.append(d, go);
      return;
    }
    const q = modelQuery.trim().toLowerCase();
    const hit = !q ? models : models.filter((m) => `${m.providerName || m.provider || ""}/${m.id} ${pretty(m)}`.toLowerCase().includes(q));
    if (!hit.length) {
      const d = document.createElement("div");
      d.className = "none";
      d.textContent = t('model.noMatch', { query: modelQuery });
      d.setAttribute('role', 'status');
      list.appendChild(d);
      return;
    }
    list.setAttribute('role', 'listbox');
    const groups = new Map();
    const catalogScope = loadedScope, catalogRevision = loadedRevision;
    for (const m of hit) {
      const key = m.provider;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    for (const [provider, items] of groups) {
      const group = PiUI.element('div');
      const label = items[0].providerName || provider || t('model.otherProvider');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      const h = PiUI.element('div', 'group', label);
      h.setAttribute('aria-hidden', 'true');
      group.append(h);
      list.append(group);
      for (const m of items) {
        const b = document.createElement("button");
        b.type = 'button';
        b.className = 'item model-option';
        b.tabIndex = -1;
        b.dataset.modelKey = JSON.stringify([m.provider, m.id]);
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(isCurrentModel(m)));
        b.innerHTML = `${ICON.tick}
          <span class="label">${esc(pretty(m))}</span>
          <span class="meta">${m.reasoning ? esc(t('chat.thinking') + ' · ') : ''}${shortCtx(m.contextWindow)}</span>`;
        b.onclick = async () => {
          if (!b.isConnected || view.archived || switching() || catalogScope !== dataScope() || catalogRevision !== appData.revision('models')) return;
          closeMenu(true);
          const sessionId = view.id, scope = view.scope;
          const selectionVersion=++modelSelectionVersion;
          try {
            const response = await request("/api/model", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: m.id, provider: m.provider }) });
            const result = await expectApiJson(response, {fallback:'model.switchFailed',
              validate:data => apiAcknowledged(data) && typeof data.model === 'string' && typeof data.provider === 'string'});

            if (scope === view.scope && selectionVersion === modelSelectionVersion) {
              applySelectedModel({...m,id:result.model,provider:result.provider},sessionId);
            }
          } catch(error) {
            if (view.scope === scope) PiUI.showNotice(error.message || t('model.switchFailed'), { level: 'error' });
          }
        };
        group.append(b);
      }
    }
    if (focused instanceof HTMLButtonElement) {
      const same = [...list.querySelectorAll('.model-option')].find(item => item.dataset.modelKey === focused.dataset.modelKey);
      (same || search?.input)?.focus({preventScroll:true});
    }
  }

  const openMenu = async (query, focus = Boolean(query)) => {
    if (!canSelect || view.archived || !view.id || switching()) return;
    closeCommands();
    modelQuery = query || '';
    if (search) { search.input.value = modelQuery; search.clear.hidden = !modelQuery; }
    picker.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
    renderModelMenu();
    if (focus) (search?.input || list.querySelector('button') || menu).focus({preventScroll:true});
    if (!catalogCurrent()) await loadModels();
  };
  const closeMenu = (restore = false) => {
    if (!picker.classList.contains('open')) return false;
    const returnFocus = restore || menu.contains(document.activeElement);
    forgetPanel(menu);
    picker.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus({preventScroll:true});
    return true;
  };
  trigger.onclick = event => {
    event.stopPropagation();
    if (!closeMenu()) void openMenu(undefined, event.detail === 0);
  };
  trigger.onkeydown = event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || nextChoice(event, -1, 1) === null) return;
    event.preventDefault();
    if (picker.classList.contains('open')) (search?.input || list.querySelector('button') || menu).focus({preventScroll:true});
    else void openMenu(undefined, true);
  };
  menu.addEventListener('focusout', event => {
    const target = event.relatedTarget;
    if (target && target !== trigger && !menu.contains(target)) closeMenu();
  });
  menu.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (search?.input.value) { search.clearValue(); search.input.focus(); }
      else closeMenu(true);
      return;
    }
    const fromSearch = document.activeElement === search?.input;
    const options = [...list.querySelectorAll('.model-option')];
    const current = options.indexOf(document.activeElement);
    if (!fromSearch && current < 0) return;
    const next = nextChoice(event, current, options.length, {textInput:fromSearch});
    if (next !== null) {
      event.preventDefault();
      options[next].focus();
    } else if (fromSearch && event.key === 'Enter' && options.length && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      (options.find(item => item.getAttribute('aria-selected') === 'true') || options[0]).click();
    }
  };

  function loadModels() {
    return appData.run('models', dataScope(), renderModels);
  }
  async function renderModels() {
    if (!canSelect) return;
    const scope = dataScope(), revision = appData.revision('models'), selectionVersion = modelSelectionVersion;
    const isLatest = () => scope === dataScope() && revision === appData.revision('models');
    loadError = false;
    if (!catalogCurrent()) renderModelMenu();
    try {
      const d = await appData.read('models', {scope});
      if (!isLatest()) return;
      loadedScope = scope;
      loadedRevision = revision;
      models = d.models || [];

      if(selectionVersion===modelSelectionVersion) {
        if (d.current !== currentModel || d.currentProvider !== currentProvider) currentModelName = null;
        currentModel = d.current || null;
        currentProvider = d.currentProvider || null;
        unavailableModel = d.unavailableModel || null;
      }
      paintModelLabel();
      renderModelMenu();
    } catch (error) {
      if (isLatest() && error.name !== 'AbortError') {
        loadError = true;
        renderModelMenu();
      }
    }
  }


  function snapshot(state) {
    modelSelectionVersion++;
    if (!catalogCurrent()) loadError = false;
    if (state.model !== currentModel || state.modelProvider !== currentProvider) currentModelName = null;
    currentModel = state.model || null;
    currentProvider = state.modelProvider || null;
    unavailableModel = state.unavailableModel || null;
    paintModelLabel();
    renderModelMenu();
    if (canSelect && view.id && !catalogCurrent()) void loadModels();
  }

  return {open:openMenu, close:closeMenu, load:loadModels, selected:() => currentModel, snapshot, applySelectedModel};
}
