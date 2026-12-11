import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { PiPromptSettings } from './prompt-settings.js';
import { PiSettingsPresentation } from './settings-presentation.js';
import { PiCustomProviders } from './custom-providers.js';
import { appendAccountSettings } from './account-settings.js';
import { appendMemoryLimitSettings, appendSiteSecuritySettings, appendUpdateSettings } from './site-security-settings.js';

export const PiSettingsUI = (() => {
  function create({ui, appearanceRows = () => [], request:chatFetch, data:appData, accounts, getModels, status:setStatus, reloadModels:loadModels, reloadCommands:loadCommands, updateInputDeviceSetting, updateThinkingVisibility, updateToolPanelDefault = () => {}}) {
    const $ = selector => document.querySelector(selector);
    const {icons:ICON,confirm:askConfirm} = ui;
    const pretty = model=>model.name || model.id;
    const {pages, groups, decorate} = PiSettingsPresentation;
    const pageById = new Map(pages.map(page => [page.id, page]));
    const compact = matchMedia('(max-width:760px)');
    
    let SET = null, draft = {}, sheet = null, rebuildAllSettings = null, pageHost = null, dismissSettingsOverlay = null;
    let closing = false, saving = false, syncNavSelection = null;
    compact.addEventListener('change', () => syncNavSelection?.());
    const pendingSettings = () => SET?.settings.filter(s => !sameV(draft[s.key], SET.saved[s.key])) ?? [];
    const isEmpty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
    const norm = (v) => (isEmpty(v) ? undefined : v);
    const sameV = (a, b) => JSON.stringify(norm(a) ?? null) === JSON.stringify(norm(b) ?? null);
    const eff = (s) => { const v = norm(draft[s.key]); return v === undefined ? s.default : v; };
    const isSet = (s) => norm(draft[s.key]) !== undefined;
    
    const optLabel = (s, o) => s.labels?.[String(o)] ?? String(o);

    function buildRow(s, rebuildAll) {
      const inline = ['switch', 'number', 'model', 'provider', 'select'].includes(s.type);
      const description = ['list', 'json', 'text', 'path'].includes(s.type) ? undefined : s.desc;
      const {item,head,control:ctl}=ui.components.field(s.label,{inline,description});
      if (inline) {
        const copy = ui.element('div', 'settings-row-copy');
        copy.append(head.firstElementChild);
        const desc = item.querySelector('.set-desc');
        if (desc) copy.append(desc);
        head.prepend(copy);
        item.classList.add('settings-inline-row');
      }
      item.dataset.key = s.key;

      const rebuild = () => {
        draft[s.key] = norm(draft[s.key]);
        const restoreFocus = ctl.contains(document.activeElement);
        ctl.innerHTML = "";
        ctl.appendChild(control(s, rebuild));
        if (restoreFocus) (ctl.querySelector('[role="radio"][tabindex="0"]') || ctl.querySelector('button,input,textarea'))?.focus({preventScroll:true});
        rebuildAll();
      };

      ctl.appendChild(control(s, rebuild));
      return item;
    }

    const mkSelect = ui.createSelectManager();

    function guidedField(s, input) {
      return ui.components.guidedField(input, {id:`setting-${s.key}-hint`, hint:s.desc, example:s.example});
    }

    function control(s, rebuild) {
      const v = eff(s);
      const set = (val) => { draft[s.key] = norm(val); rebuild(); };

      switch (s.type) {
        case "switch": {
          return ui.components.toggle({label:s.label,checked:!!v,onChange:set});
        }
        case "select": {
          const base = s.options || [];
          
          const opts = base.slice();
          if (isSet(s) && !opts.some((o) => String(o) === String(v))) opts.push(v);
          const custom = (o) => !base.some((x) => String(x) === String(o));
          const text = (o) => optLabel(s, o) + (custom(o) ? t('settings.customSuffix') : "");
          if (ui.components.canSegment(opts.map(o=>({text:text(o)})))) {
            return ui.components.segmented({label:s.label,options:opts.map(o=>({value:o,text:text(o)})),value:v,onChange:set});
          }
          return mkSelect({
            label: s.label,
            options: [{ value: undefined, text: t('ui.notSet') }, ...opts.map((o) => ({ value: o, text: text(o) }))],
            value: isSet(s) ? opts.find((o) => String(o) === String(v)) : undefined,
            onChange: (val) => set(val),
          });
        }
        case "number": {
          return ui.components.stepper({label:s.label,value:v,min:s.min,max:s.max,step:s.step||1,fallback:s.default||s.min||0,onChange:set});
        }
        case "list":
        case "tools": {
          if (s.type === "tools") {
            return ui.components.chips({label:s.label,options:SET.toolChoices||[],values:norm(draft[s.key])||[],onChange:set});
          }
          const ta = document.createElement("textarea");
          ta.className = "ta mono";
          ta.rows = 3;
          ta.spellcheck = false;
          ta.setAttribute("aria-label", s.label);
          ta.value = (norm(draft[s.key]) || []).join("\n");
          ta.onchange = () => set(ta.value.split("\n").map((x) => x.trim()).filter(Boolean));
          return guidedField(s, ta);
        }
        case "json": {
          const shape = s.valueType || "text";
          const ta = document.createElement("textarea");
          ta.className = "ta mono";
          ta.rows = 4;
          ta.spellcheck = false;
          ta.setAttribute("aria-label", s.label);
          const raw = norm(draft[s.key]);
          const asText = (v) => (typeof v === "string" ? v : JSON.stringify(v));
          if (shape === "array") ta.value = raw === undefined ? "" : JSON.stringify(raw, null, 2);
          else ta.value = raw === undefined ? "" : Object.entries(raw).map(([k, v]) => `${k}=${asText(v)}`).join("\n");
          const err = document.createElement("div");
          err.className = "set-err";
          err.id = `setting-${s.key}-error`;
          err.setAttribute('role', 'alert');
          err.hidden = true;
          ta.setAttribute('aria-describedby', err.id);
          const parseValue = (text, line) => {
            if (shape === "number") {
              if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error(t('settings.error.lineNumber', { line }));
              return Number(text);
            }
            if (shape === "object") {
              if (!text.startsWith("{") && !text.startsWith("[")) throw new Error(t('settings.error.lineObject', { line }));
              try { return JSON.parse(text); }
              catch { throw new Error(t('settings.error.lineIncomplete', { line })); }
            }
            return text;
          };
          const parse = (text) => {
            if (shape === "array") {
              let value;
              try { value = JSON.parse(text); }
              catch { throw new Error(t('settings.error.jsonArray')); }
              if (!Array.isArray(value)) throw new Error(t('settings.error.jsonArray'));
              return value.length ? value : undefined;
            }
            const out = {};
            for (const [index, line] of text.split("\n").entries()) {
              const value = line.trim();
              if (!value) continue;
              const at = value.indexOf("=");
              if (at <= 0) throw new Error(t('settings.error.missingEquals', { line: index + 1 }));
              const name = value.slice(0, at).trim(), rawValue = value.slice(at + 1).trim();
              if (!name || !rawValue) throw new Error(t('settings.error.partialKeyValue', { line: index + 1 }));
              out[name] = parseValue(rawValue, index + 1);
            }
            return Object.keys(out).length ? out : undefined;
          };
          ta.onchange = () => {
            ta.removeAttribute('aria-invalid');
            const text = ta.value.trim();
            if (!text) { err.hidden = true; return set(undefined); }
            try {
              const value = parse(text);
              err.hidden = true;
              set(value);
            } catch (e) {
              ta.setAttribute('aria-invalid', 'true');
              err.hidden = false;
              err.textContent = e.message;
            }
          };
          const box = document.createElement("div");
          box.className = "stack";
          box.append(guidedField(s, ta), err);
          return box;
        }
        default: {
          const inp = document.createElement("input");
          inp.type = "text";
          inp.className = "txt" + (s.type === "path" ? " mono" : "");
          inp.spellcheck = false;
          inp.autocomplete = "off";
          if (!s.desc && !s.example) inp.placeholder = t('ui.notSet');
          inp.setAttribute("aria-label", s.label);
          inp.value = v === undefined ? "" : String(v);
          if (s.type === "model" || s.type === "provider") {
            
            const cur = v === undefined ? "" : String(v);
            const items = [];
            if (s.type === "provider") {
              const providers = new Map(getModels().filter(m => m.provider).map(m => [m.provider, m.providerName || m.provider]));
              if (cur && !providers.has(cur)) items.push({value:cur, text:cur});
              for (const [value, text] of providers) items.push({value, text});
            } else {
              const want = norm(draft.defaultProvider);
              let ms = getModels().filter((m) => m.id);
              if (want) ms = ms.filter((m) => m.provider === want);
              if (!ms.length) ms = getModels().filter((m) => m.id);
              for (const m of ms) if (!items.some((o) => o.value === m.id)) items.push({ value: m.id, text: pretty(m) });
              if (cur && !items.some((o) => o.value === cur)) items.unshift({ value: cur, text: cur + t('settings.unavailableSuffix') });
            }
            return mkSelect({
              label: s.label,
              options: [{ value: undefined, text: s.key === "defaultProvider" ? t('settings.autoProvider') : t('settings.autoModel') }, ...items],
              value: v === undefined ? undefined : cur,
              onChange: (val) => {
                set(typeof val === "string" ? val.trim() : val);
                if (s.type === "provider") rebuildAllSettings?.(); 
              },
            });
          }
          inp.onchange = () => set(inp.value.trim());
          if (s.key === 'shellPath') { inp.placeholder = s.example; return inp; }
          return guidedField(s, inp);
        }
      }
    }

    function createPageHost(root) {
      const stack = [];
      const behind = () => [...root.children].filter((node) => !node.classList.contains("sheet-page"));
      const setBehind = (on) => { for (const node of behind()) node.inert = on; };

      function push({ title, search, onBack, onClose, instant = false }) {
        const page = document.createElement("section");
        page.className = instant ? "sheet-page settings-subpage sheet-page-instant" : "sheet-page settings-subpage";
        page.setAttribute("role", "dialog");
        page.setAttribute("aria-label", title || "");
        const head = document.createElement("div");
        head.className = "sheet-head";
        const back = document.createElement("button");
        back.type = "button";
        back.className = "back";
        back.title = t('common.back');
        back.setAttribute("aria-label", t('common.back'));
        back.innerHTML = ui.icons.chevronLeft;
        const name = document.createElement("h2");
        name.className = "sheet-title";
        name.tabIndex = -1;
        name.textContent = title || "";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "x ui-icon";
        close.title = t('ui.close');
        close.setAttribute("aria-label", t('ui.close'));
        close.innerHTML = ui.icons.close;
        head.append(back, name, close);
        const body = document.createElement("div");
        body.className = "sheet-body";
        page.append(head);
        if (search) page.append(search);
        page.append(body);
        const entry = { el: page, body, returnFocus: document.activeElement, removed: false, onBack, onClose, instant };
        root.append(page);
        if (!instant) {
          void page.offsetWidth;
          page.classList.add("in");
        }
        const previous = stack.at(-1);
        if (previous) previous.el.inert = true;
        if (!stack.length) setBehind(true);
        stack.push(entry);
        back.onclick = () => { if (entry.removed) return; entry.onBack?.(); pop(); };
        close.onclick = () => { if (entry.removed) return; stack[stack.length - 1].onClose?.(); removeAll(); };
        page.addEventListener("keydown", (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          back.click();
        });
        name.focus({ preventScroll: true });
        return entry;
      }

      function pop() {
        const entry = stack[stack.length - 1];
        if (!entry) return;
        stack.pop();
        entry.removed = true;
        entry.el.classList.remove("in");
        const restore = () => {
          entry.el.remove();
          if (stack.length) {
            stack.at(-1).el.inert = false;
            if (entry.returnFocus?.isConnected) entry.returnFocus.focus({ preventScroll: true });
            else stack[stack.length - 1].el.querySelector(".back")?.focus({ preventScroll: true });
            return;
          }
          setBehind(false);
          if (entry.returnFocus?.isConnected) entry.returnFocus.focus({ preventScroll: true });
        };
        if (entry.instant) restore();
        else setTimeout(restore, 320);
      }

      function removeAll() {
        if (!stack.length) return;
        const first = stack[0];
        for (const entry of stack) { entry.removed = true; entry.el.remove(); }
        stack.length = 0;
        setBehind(false);
        if (first.returnFocus?.isConnected) first.returnFocus.focus({ preventScroll: true });
      }

      return { push, removeAll, get depth() { return stack.length; } };
    }

    async function requestCloseSettings() {
      if (!sheet || closing || saving) return;
      const changes = pendingSettings();
      if (!changes.length) { closeSettings(); return; }
      closing = true;
      try {
        const abandon = await ui.confirmText(t('settings.unsavedItems', {items:changes.map(s => `• ${s.label}`).join('\n')}), {
          title:t('manage.discardTitle'), okText:t('manage.discardOk'), cancelText:t('common.keepEditing'), danger:true,
        });
        if (abandon) closeSettings();
      } finally { closing = false; }
    }

    function closeSettings() {
      accounts.close(true);
      pageHost = null;
      syncNavSelection = null;
      dismissSettingsOverlay?.(true);
      dismissSettingsOverlay = null;
      sheet = null;
      SET = null;
      draft = {};
      rebuildAllSettings = null;
    }

    function settingsLoading() {
      const node = ui.element('div', 'settings-loading');
      const status = ui.element('span', 'ui-skeleton-status', t('common.loading'));
      status.setAttribute('role', 'status');
      const shape = ui.element('div', 'ui-skeleton');
      shape.setAttribute('aria-hidden', 'true');
      shape.innerHTML = '<span class="ui-skeleton-bar settings-skeleton-heading"></span>' +
        '<div class="settings-skeleton-row"><div><span class="ui-skeleton-bar"></span><span class="ui-skeleton-bar"></span></div><span class="ui-skeleton-bar settings-skeleton-control"></span></div>'.repeat(4);
      node.append(status, shape);
      return node;
    }

    function openSettings(target) {
      if (sheet) return;

      const {back, sheet:windowEl, body, foot, search, open}=ui.components.sheet({title:t('settings.title'),search:true,onClose:requestCloseSettings,className:'settings-sheet'});
      const head = windowEl.querySelector('.sheet-head');
      const backButton = ui.components.button(t('common.back'));
      backButton.className = 'ui-icon settings-back';
      backButton.innerHTML = ICON.chevronLeft;
      backButton.setAttribute('aria-label', t('common.back'));
      head.prepend(backButton);
      const title = head.querySelector('.sheet-title');
      const windowTitle = ui.element('span', 'settings-window-title', title.textContent);
      const detailTitle = ui.element('span', 'settings-detail-title');
      windowTitle.tabIndex = detailTitle.tabIndex = -1;
      title.replaceChildren(windowTitle, detailTitle);
      const layout = ui.element('div', 'settings-layout');
      const sidebar = ui.element('div', 'settings-sidebar');
      const nav = ui.element('nav', 'settings-nav');
      nav.setAttribute('aria-label', t('settings.categories'));
      sidebar.append(windowEl.querySelector('.sheet-search'), nav);
      layout.append(sidebar, body);
      head.after(layout);
      const content = ui.element('div', 'ui-preferences settings-content');
      const searchHeading = ui.element('h2', 'settings-heading', t('settings.searchResults'));
      searchHeading.hidden = true;
      content.append(searchHeading);
      body.append(content);

      const note = ui.element('div', 'foot-note');
      note.setAttribute('role', 'status');
      const reset = ui.components.button(t('settings.resetDefault'), {kind:'danger', disabled:true});
      const save = ui.components.button(t('common.save'),{kind:'primary',disabled:true});
      foot.append(note,save);
      foot.hidden = true;

      const loading = settingsLoading();
      const none = ui.element('div', 'ui-empty', t('settings.noMatch'));
      const sections = [];
      const rowGroups = new Map();
      for (const [id, [titleKey, pageId]] of Object.entries(groups)) {
        const groupTitle = titleKey ? t(titleKey) : '';
        const section = ui.components.section(groupTitle);
        const rows = ui.components.group();
        section.append(rows);
        content.append(section);
        sections.push({section, page:pageById.get(pageId), groupTitle, head:section.querySelector('.set-sec-head')});
        rowGroups.set(id, rows);
      }
      content.append(loading, none);
      let selected = pages[0];
      const buttons = new Map();
      const searchResults = () => search.value.trim().toLowerCase();
      const applySearch = () => {
        const q = searchResults();
        layout.classList.toggle('settings-searching', !!q);
        searchHeading.hidden = !q;
        detailTitle.textContent = t(selected.title);
        const pending = loading.isConnected;
        let visible = 0;
        for (const {section, page, groupTitle, head} of sections) {
          const category = t(page.title);
          const groupHit = !!q && [groupTitle, category].some(text => text.toLowerCase().includes(q));
          head.hidden = !q && !groupTitle;
          head.firstElementChild.textContent = q
            ? (groupTitle ? t('settings.searchPath', {category,group:groupTitle}) : category)
            : groupTitle;
          let shown = false;
          for (const row of section.querySelectorAll('.set-item')) {
            const providers = [...row.querySelectorAll('.acc-row .an')].map(node => node.textContent);
            const hit = !q || groupHit || [row.dataset.text, ...providers].join(' ').toLowerCase().includes(q);
            row.toggleAttribute('data-search-hidden', !hit);
            if (hit && !row.hidden) shown = true;
          }
          section.hidden = pending || !shown || (!q && page !== selected);
          if (!section.hidden) visible++;
        }
        none.hidden = pending || !q || visible > 0;
      };
      function syncCurrentPage() {
        const current = !compact.matches || layout.classList.contains('settings-detail') ? selected.id : null;
        for (const [id, button] of buttons) {
          if (id === current) button.setAttribute('aria-current', 'page');
          else button.removeAttribute('aria-current');
        }
      }
      function select(page, {focus = true} = {}) {
        selected = page;
        layout.classList.add('settings-detail');
        syncCurrentPage();
        if (search.value) {
          search.value = '';
          search.dispatchEvent(new Event('input', {bubbles:true}));
        } else applySearch();
        body.scrollTop = 0;
        if (focus && compact.matches) detailTitle.focus({preventScroll:true});
      }
      for (const page of pages) {
        if (page.startsGroup) {
          const divider = ui.element('div', 'settings-nav-divider');
          divider.setAttribute('aria-hidden', 'true');
          nav.append(divider);
        }
        const button = ui.element('button', 'settings-nav-item ui-nav-row');
        button.type = 'button';
        const icon = ui.element('span', 'settings-nav-icon');
        icon.innerHTML = ICON[page.icon];
        const arrow = ui.element('span', 'settings-nav-arrow');
        arrow.innerHTML = ICON.chevronRight;
        button.append(icon, ui.element('span', '', t(page.title)), arrow);
        button.onclick = () => select(page);
        nav.append(button);
        buttons.set(page.id, button);
      }
      syncNavSelection = syncCurrentPage;
      syncCurrentPage();
      backButton.onclick = () => {
        layout.classList.remove('settings-detail');
        syncCurrentPage();
        buttons.get(selected.id).focus({preventScroll:true});
      };
      search.oninput = () => { applySearch(); body.scrollTop = 0; };
      windowEl.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (search.value) {
          search.value = '';
          search.dispatchEvent(new Event('input', {bubbles:true}));
          search.focus();
        } else if (compact.matches && layout.classList.contains('settings-detail')) backButton.click();
        else return;
        event.preventDefault();
        event.stopPropagation();
      });
      sheet = back;
      pageHost = createPageHost(windowEl);
      accounts.attachHost(pageHost);

      rowGroups.get('display').append(...appearanceRows());
      appendAccountSettings(rowGroups.get('account'), { ui, request: chatFetch });
      accounts.append(rowGroups.get('accounts'), {onListChange:applySearch});
      PiCustomProviders.append(rowGroups.get('customProviders'), {ui, request:chatFetch, onListChange:applySearch, reloadModels:async () => { await loadModels(); if (sheet === back) rebuildAllSettings?.(); }});
      rowGroups.get('prompts').append(PiPromptSettings.systemRow({request:chatFetch}));
      appendSiteSecuritySettings(rowGroups.get('security'), { ui, request: chatFetch, getPageHost: () => pageHost });
      appendMemoryLimitSettings(rowGroups.get('system'), { ui, request: chatFetch, onVisibilityChange: applySearch });
      appendUpdateSettings(rowGroups.get('updates'), { ui, request: chatFetch });
      const {item:resetRow} = ui.components.field(t('settings.resetScope'), {
        inline:true, control:reset,
      });
      resetRow.dataset.text = [t('settings.resetScope'), reset.textContent].join(' ');
      const resetStatus = ui.element('p', 'set-desc settings-reset-status', t('common.loading'));
      resetStatus.setAttribute('role', 'status');
      const resetList = ui.element('ul', 'settings-reset-list');
      resetList.hidden = true;
      resetRow.append(resetStatus, resetList);
      rowGroups.get('reset').append(resetRow);
      if (target?.page && pageById.has(target.page)) select(pageById.get(target.page), {focus:false});
      else applySearch();
      const initialFocus = compact.matches ? (target?.page ? detailTitle : windowTitle) : buttons.get(selected.id);
      dismissSettingsOverlay = open({focus:initialFocus, fallback:()=>$('#nav')});

      (async () => {
        let data;
        try { data = decorate(await appData.read('settings')); }
        catch (e) { data = { error: t('settings.readFailed') + e.message }; }
        if (sheet !== back) return;
        loading.remove();
        if (data.error) {
          resetStatus.textContent = t('settings.resetUnavailable');
          note.textContent = data.error;
          note.classList.add('ui-error');
          note.setAttribute('role','alert');
          foot.hidden = false;
          save.hidden = true;
          applySearch();
          return;
        }
        fillSettings(data, {rowGroups, reset, resetStatus, resetList, foot, note, save, applySearch});
        if (target?.key && selected.id === target.page && !search.value && document.activeElement === initialFocus) {
          const row = [...content.querySelectorAll('[data-key]')].find(node => node.dataset.key === target.key);
          if (row) {
            row.tabIndex = -1;
            row.focus({preventScroll:true});
            row.scrollIntoView({block:'center'});
          }
        }
      })();
    }

    function fillSettings(data, {rowGroups, reset, resetStatus, resetList, foot, note:footNote, save:okBtn, applySearch}) {
      updateInputDeviceSetting(data.flat?.detectInputDevice ?? data.values?.detectInputDevice);
      updateThinkingVisibility(data.flat?.showThinking ?? data.values?.showThinking);
      updateToolPanelDefault(data.flat?.toolPanelDefault ?? data.values?.toolPanelDefault);
      SET = data;
      SET.saved = JSON.parse(JSON.stringify(data.flat || {}));
      draft = JSON.parse(JSON.stringify(SET.saved));

      const affected = () => SET.settings.filter(s => norm(SET.saved[s.key]) !== undefined || isSet(s));
      const refreshReset = () => {
        const settings = affected();
        reset.disabled = saving || !settings.length;
        resetStatus.textContent = !settings.length ? t('settings.resetNone')
          : t('settings.resetAffected', {n:settings.length});
        resetList.replaceChildren(...settings.map(s => {
          const category = t(pageById.get(groups[s.group][1]).title);
          return ui.element('li', '', t('settings.searchPath', {category,group:s.label}));
        }));
        resetList.hidden = !settings.length;
      };
      const refreshFoot = () => {
        refreshReset();
        const n = pendingSettings().length;
        okBtn.disabled = saving || n === 0;
        okBtn.textContent = n ? t('settings.saveCount', { n }) : t('common.save');
        foot.hidden = n === 0;
        footNote.textContent = "";
        footNote.classList.remove("err");
      };

      const renderRows = () => {
        for (const rows of rowGroups.values()) {
          for (const row of rows.querySelectorAll(':scope > [data-key]')) row.remove();
        }
        for (const s of SET.settings) {
          const row = buildRow(s, refreshFoot);
          row.dataset.text = [s.label, s.desc, s.example, s.key].filter(Boolean).join(' ');
          rowGroups.get(s.group).append(row);
        }
        applySearch();
      };
      rebuildAllSettings = renderRows;

      reset.onclick = async () => {
        const targets = affected();
        if (saving || !targets.length) return;
        const yes = await askConfirm(
          t('settings.resetDefault'),
          `${t('settings.resetConfirm', { n: targets.length })} ${t('settings.resetScopeDesc')}`,
          t('settings.resetDefault'),
          {danger:true},
        );
        if (!yes || !reset.isConnected || saving) return;
        const remove = targets.filter(s => norm(SET.saved[s.key]) !== undefined).map(s => s.key);
        if (!remove.length) {
          for (const s of SET.settings) draft[s.key] = undefined;
          renderRows();
          refreshFoot();
          ui.showNotice(t('settings.resetDone'), { level: 'success' });
          return;
        }
        saving = true;
        reset.disabled = true;
        okBtn.disabled = true;
        let r;
        try {
          r = await expectApiJson(await chatFetch("/api/settings", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ patch: {}, remove }),
          }), {validate:apiAcknowledged});
        } catch (e) {
          r = { error: e.message };
        }
        saving = false;
        if (!reset.isConnected) return;
        if (r.error) {
          refreshFoot();
          ui.showNotice(r.error, { level: 'error' });
          return;
        }
        updateInputDeviceSetting(r.values?.detectInputDevice);
        updateThinkingVisibility(r.values?.showThinking);
        updateToolPanelDefault(r.values?.toolPanelDefault);
        for (const key of remove) delete SET.saved[key];
        for (const s of SET.settings) draft[s.key] = undefined;
        renderRows();
        refreshFoot();
        ui.showNotice(t('settings.resetDone'), { level: 'success' });
        await loadModels();
        await loadCommands();
      };

      renderRows();
      refreshFoot();

      okBtn.onclick = async () => {
        const changes = pendingSettings();
        if (saving || !changes.length) return;
        saving = true;
        const patch = {}, remove = [];
        for (const s of changes) {
          const v = norm(draft[s.key]);
          if (v === undefined) remove.push(s.key);
          else patch[s.key] = v;
        }
        okBtn.disabled = true;
        okBtn.textContent = t('settings.saving');
        let r;
        try {
          r = await expectApiJson(await chatFetch("/api/settings", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ patch, remove }),
          }), {validate:apiAcknowledged});
        } catch (e) {
          r = { error: e.message };
        }
        saving = false;
        if (!okBtn.isConnected) return;
        if (r.error) {
          refreshFoot();
          ui.showNotice(r.error, { level: 'error' });
          footNote.classList.add("err");
          return;
        }
        updateInputDeviceSetting(r.values?.detectInputDevice);
        updateThinkingVisibility(r.values?.showThinking);
        updateToolPanelDefault(r.values?.toolPanelDefault);
        Object.assign(SET.saved, patch);
        for (const key of remove) delete SET.saved[key];
        if (pendingSettings().length) refreshFoot();
        else closeSettings();
        ui.showNotice(t('settings.saved'), { level: 'success' });
        await loadModels();
        await loadCommands();
      };
    }

    $("#settings").onclick = () => openSettings();
    const logout = $("#siteLogout");
    logout.onclick = () => logoutFromSite(logout);
    async function logoutFromSite(button) {
      if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
      button.disabled = true;
      try {
        const result = await chatFetch('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
      } catch { setStatus('notice', t('site.tryAgain')); button.disabled = false; }
    }
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") accounts.close(true); });

    return {open:openSettings, close:requestCloseSettings, get opened(){return !!sheet;}};
  }
  return {create};
})();
