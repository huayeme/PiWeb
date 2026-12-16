import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';

export function createModelPicker({view, request, appData, dataScope, canSelect, panels, closeCommands, switching}) {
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
    renderModelLabel();
    renderModelMenu();
    return selectionChanged;
  }

  const pretty = (m) => m.name || m.id;
  const modelLabel = () => {
    if (currentModel) return pretty((catalogCurrent() && models.find(isCurrentModel)) || {id:currentModel, name:currentModelName});
    return unavailableModel ? t('model.unavailableShort', { model:unavailableModel.id }) : t('model.none');
  };
  function renderModelLabel() {
    const label = modelLabel();
    $("#modelName").textContent = label;
    $("#model").title = label;
  }
  const shortCtx = (n) => (!n ? "" : n >= 1000000 ? `${(n / 1000000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

  let modelQuery = "";

  function renderModelMenu() {
    const menu = $("#modelMenu");
    menu.innerHTML = "";
    const hasModels = catalogCurrent() && models.length;
    if (hasModels) {
      const field = PiUI.components.searchField({label:t('model.search'),placeholder:t('model.searchPlaceholder'),value:modelQuery,
        onChange:value => { modelQuery = value; renderModelList(); }});
      field.root.classList.add('model-search');
      field.root.onclick = e => e.stopPropagation();
      field.input.onkeydown = e => { if (e.key === 'Escape') field.clearValue(); };
      menu.append(field.root);
    }
    const list = document.createElement("div");
    list.className = "list";
    menu.appendChild(list);
    renderModelList();
    if (!hasModels) return;
    const search = menu.querySelector('.model-search input');
    if (modelQuery) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }

  function renderModelList() {
    const list = $("#modelMenu .list");
    list.innerHTML = "";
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
      const go = PiUI.components.button(t('model.openSettings'), { onClick: () => { closeMenu(); $("#settings").click(); } });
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
      list.appendChild(d);
      return;
    }
    const groups = new Map();
    const catalogScope = loadedScope, catalogRevision = loadedRevision;
    for (const m of hit) {
      const key = m.provider;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    for (const [provider, items] of groups) {
      const h = document.createElement("div");
      h.className = "group";
      h.textContent = items[0].providerName || provider || t('model.otherProvider');
      list.appendChild(h);
      for (const m of items) {
        const b = document.createElement("button");
        b.className = "item";
        b.setAttribute("role", "option");
        b.setAttribute("aria-checked", String(isCurrentModel(m)));
        b.innerHTML = `${ICON.tick}
          <span class="label">${esc(pretty(m))}</span>
          <span class="meta">${m.reasoning ? esc(t('chat.thinking') + ' · ') : ""}${shortCtx(m.contextWindow)}</span>`;
        b.onclick = async () => {
          if (!b.isConnected || view.archived || switching() || catalogScope !== dataScope() || catalogRevision !== appData.revision('models')) return;
          closeMenu();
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
        list.appendChild(b);
      }
    }
  }

  const openMenu = async (query) => {
    if (!canSelect || view.archived || !view.id || switching() || $("#model").disabled) return;
    closeCommands();
    modelQuery = query || "";
    $("#picker").classList.add("open");
    renderModelMenu();
    placePanel($("#modelMenu"), $("#model"), { above: true, matchWidth: true });
    $("#model").setAttribute("aria-expanded", "true");

    if (!catalogCurrent()) await loadModels();
    if ($("#picker").classList.contains("open")) {
      placePanel($("#modelMenu"), $("#model"), { above: true, matchWidth: true });
    }
  };
  const closeMenu = () => {
    const menu = $("#modelMenu"), trigger = $("#model");
    const restoreFocus = menu.contains(document.activeElement);
    forgetPanel(menu);
    $("#picker").classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) trigger.focus({preventScroll:true});
  };
  $("#model").onclick = (e) => { e.stopPropagation(); $("#picker").classList.contains("open") ? closeMenu() : openMenu(); };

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
      renderModelLabel();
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
    renderModelLabel();
    renderModelMenu();
    if (canSelect && view.id && !catalogCurrent()) void loadModels();
  }

  return {open:openMenu, close:closeMenu, load:loadModels, selected:() => currentModel, snapshot, applySelectedModel};
}
