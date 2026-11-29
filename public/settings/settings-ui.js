
(() => {
  function create({ui, request:chatFetch, data:appData, accounts, getModels, status:setStatus, reloadModels:loadModels, reloadCommands:loadCommands, updateInputDeviceSetting, updateThinkingVisibility}) {
    const $ = selector => document.querySelector(selector);
    const {icons:ICON,confirm:askConfirm} = ui;
    const pretty = model=>model.name || model.id;
    
    let SET = null, draft = {}, sheet = null, rebuildAllSettings = null, footNoteEl = null, footReset = null, footCancel = null, footSave = null, pageHost = null;
    const isEmpty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
    const norm = (v) => (isEmpty(v) ? undefined : v);
    const sameV = (a, b) => JSON.stringify(norm(a) ?? null) === JSON.stringify(norm(b) ?? null);
    const eff = (s) => { const v = norm(draft[s.key]); return v === undefined ? s.default : v; };
    const isSet = (s) => norm(draft[s.key]) !== undefined;
    
    const optLabel = (s, o) => s.labels?.[String(o)] ?? String(o);

    function buildRow(s, rebuildAll) {
      const {item,control:ctl}=ui.components.field(s.label,{
        inline:s.type === 'switch',description:s.desc
      });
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
            const wrap=ui.components.chips({label:s.label,options:SET.toolChoices||[],values:norm(draft[s.key])||[],onChange:set});
            const hint = document.createElement("div");
            hint.className = "set-note";
            hint.textContent = isSet(s) ? t('settings.onlySelectedTools') : t('settings.allTools');
            wrap.appendChild(hint);
            return wrap;
          }
          const ta = document.createElement("textarea");
          ta.className = "ta mono";
          ta.rows = 3;
          ta.spellcheck = false;
          ta.placeholder = s.placeholder || t('settings.oneLineEach');
          ta.title = ta.placeholder; ta.setAttribute("aria-label", s.label);
          ta.value = (norm(draft[s.key]) || []).join("\n");
          ta.onchange = () => set(ta.value.split("\n").map((x) => x.trim()).filter(Boolean));
          return ta;
        }
        case "json": {
          const shape = s.valueType || "text";
          const ta = document.createElement("textarea");
          ta.className = "ta mono";
          ta.rows = 4;
          ta.spellcheck = false;
          ta.placeholder = s.placeholder || (shape === "array" ? t('settings.jsonArrayExample') : t('settings.keyValueLines'));
          ta.title = ta.placeholder; ta.setAttribute("aria-label", s.label);
          const raw = norm(draft[s.key]);
          const asText = (v) => (typeof v === "string" ? v : JSON.stringify(v));
          if (shape === "array") ta.value = raw === undefined ? "" : JSON.stringify(raw, null, 2);
          else ta.value = raw === undefined ? "" : Object.entries(raw).map(([k, v]) => `${k}=${asText(v)}`).join("\n");
          const err = document.createElement("div");
          err.className = "set-err";
          err.hidden = true;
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
              catch { throw new Error(t('settings.jsonArrayExample')); }
              if (!Array.isArray(value)) throw new Error(t('settings.jsonArrayExample'));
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
            ta.classList.remove("bad");
            const text = ta.value.trim();
            if (!text) { err.hidden = true; return set(undefined); }
            try {
              const value = parse(text);
              err.hidden = true;
              set(value);
            } catch (e) {
              ta.classList.add("bad");
              err.hidden = false;
              err.textContent = e.message;
            }
          };
          const box = document.createElement("div");
          box.className = "stack";
          box.append(ta, err);
          return box;
        }
        default: {
          const inp = document.createElement("input");
          inp.type = "text";
          inp.className = "txt" + (s.type === "path" ? " mono" : "");
          inp.spellcheck = false;
          inp.autocomplete = "off";
          inp.placeholder = s.placeholder || t('ui.notSet');
          inp.title = inp.placeholder;
          inp.setAttribute("aria-label", s.label);
          inp.value = v === undefined ? "" : String(v);
          if (s.type === "model" || s.type === "provider") {
            
            const cur = v === undefined ? "" : String(v);
            const items = [];
            if (s.type === "provider") {
              const ps = [...new Set(getModels().map((m) => m.provider).filter(Boolean))];
              if (cur && !ps.includes(cur)) ps.unshift(cur);
              for (const p of ps) items.push({ value: p, text: p });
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
          return inp;
        }
      }
    }

    function createPageHost(root) {
      const stack = [];
      const behind = () => [...root.children].filter((node) => !node.classList.contains("sheet-page"));
      const setBehind = (on) => { for (const node of behind()) node.inert = on; };

      function push({ title, search, onBack, onClose, instant = false }) {
        const page = document.createElement("section");
        page.className = instant ? "sheet-page sheet-page-instant" : "sheet-page";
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
        const name = document.createElement("div");
        name.className = "sheet-title";
        name.textContent = title || "";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "x";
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
        if (instant && previous) previous.el.inert = true;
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
        back.focus({ preventScroll: true });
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
            if (entry.instant) stack.at(-1).el.inert = false;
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

    function closeSettings() {
      accounts.close(true);
      pageHost = null;
      sheet?.remove();
      sheet = null;
      rebuildAllSettings = null;
      document.body.classList.remove("sheet-open");
    }

    function elementLoading(){const node=document.createElement('div');node.className='set-loading';node.textContent=t('common.loading');return node;}

    function appendUpdates(group) {
      const title = t('update.title');
      const check = ui.components.button(t('update.check'), {disabled:true});
      const install = ui.components.button(t('update.install'), {kind:'primary'});
      const installed = ui.element('span', 'set-note');
      const notice = ui.element('div', 'update-status');
      const icon = ui.element('span', 'update-status-icon');
      const message = ui.element('span', 'update-status-text');
      const target = ui.element('span', 'update-status-target');
      notice.hidden = true;
      notice.setAttribute('role', 'status');
      icon.setAttribute('aria-hidden', 'true');
      notice.append(icon, message, target);
      install.hidden = true;
      const {item} = ui.components.field(title, {inline:true, control:ui.components.toolbar(installed, check, install)});
      item.dataset.text = [title, check.textContent, install.textContent].join(' ');
      item.append(notice);
      group.append(item);

      let selected = null;
      const stages = new Map([
        ['downloading', ['update.downloading', 'download']],
        ['verifying', ['update.verifying', 'shieldCheck']],
        ['installing', ['update.installing', 'package']],
        ['restarting', ['update.restarting', 'retry']],
      ]);
      const failureMessages = new Set(['update.failed', 'update.error', 'update.checkFailed', 'update.statusUnknown']);
      const say = (key, params, { symbol, tone, version } = {}) => {
        const failed = failureMessages.has(key);
        const success = key === 'update.success' || key === 'update.upToDate';
        const text = t(key, params);
        const targetText = version ? `v${version}` : '';
        symbol ??= failed ? 'alert' : success ? 'check' : key === 'update.checking' ? 'search' : 'info';
        tone ??= failed ? 'error' : success ? 'success' : key === 'update.checking' ? 'active' : 'neutral';
        if (icon.dataset.symbol !== symbol) { icon.dataset.symbol = symbol; icon.innerHTML = ui.icons[symbol]; }
        notice.dataset.tone = tone;
        if (message.textContent !== text) message.textContent = text;
        if (target.textContent !== targetText) target.textContent = targetText;
        target.hidden = !targetText;
        notice.hidden = false;
      };
      const showProgress = job => {
        const [key, symbol] = stages.get(job.step) || ['update.running', 'history'];
        say(key, {}, {symbol, tone:'active', version:job.version});
      };
      const showVersion = state => { installed.textContent = t('update.current', {version:state.version}); };
      const get = async (path = '/api/updates', options = {}) => {
        const response = await chatFetch(path, {cache:'no-store', ...options});
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).code || 'updateUnavailable');
        return response.json();
      };
      const pause = () => new Promise(resolve => setTimeout(resolve, 1000));
      const watch = async job => {
        check.disabled = true;
        install.hidden = true;
        showProgress(job);
        const version = job.version;
        const deadline = Date.now() + 36 * 60 * 1000;
        while (item.isConnected && Date.now() < deadline) {
          await pause();
          if (!item.isConnected) return;
          try {
            const state = await get('/api/updates', {signal:AbortSignal.timeout(5000)});
            if (!item.isConnected) return;
            if (state.job?.version !== version) continue;
            if (state.job.phase === 'failed') {
              showVersion(state);
              say('update.failed');
              check.disabled = false;
              return;
            }
            if (state.job.phase === 'succeeded' && state.version === version) {
              showVersion(state);
              say('update.success');
              await pause();
              if (item.isConnected) location.reload();
              return;
            }
            if (state.job.phase === 'updating') {
              job = state.job;
              showProgress(job);
            }
          } catch {
            if (item.isConnected && job.step !== 'restarting') {
              say('update.reconnecting', {}, {symbol:'connection', tone:'active', version});
            }
          }
        }
        if (item.isConnected) {
          say('update.statusUnknown');
          check.disabled = false;
        }
      };
      void get().then(state => {
        if (!item.isConnected) return;
        showVersion(state);
        if (state.job?.phase === 'updating') return watch(state.job);
        if (state.job?.phase === 'failed') say('update.failed');
        else if (!state.canInstall) say('update.manual');
        else if (state.job?.phase === 'succeeded' && state.job.version === state.version) say('update.success');
        check.disabled = false;
      }).catch(() => {
        say('update.error');
        check.disabled = false;
      });
      check.onclick = async () => {
        check.disabled = true;
        install.hidden = true;
        selected = null;
        say('update.checking');
        let watching = false;
        try {
          const state = await get('/api/updates/check');
          if (!item.isConnected) return;
          showVersion(state);
          if (state.job?.phase === 'updating') {
            watching = true;
            void watch(state.job);
          } else if (!state.latest) say('update.noRelease');
          else if (!state.newer) say('update.upToDate');
          else if (!state.canUpdate) say('update.noSignedPackage', {version:state.latest});
          else if (!state.canInstall) say('update.manualAvailable', {version:state.latest});
          else {
            selected = state.latest;
            say('update.available', {version:selected});
            install.hidden = false;
          }
        } catch { say('update.checkFailed'); }
        finally { if (!watching) check.disabled = false; }
      };
      install.onclick = async () => {
        const version = selected;
        if (!version) return;
        install.disabled = true;
        check.disabled = true;
        let watching = false;
        try {
          const yes = await ui.confirmText(t('update.confirm', {version}), {title:t('update.install'), okText:t('update.install')});
          if (!yes || !item.isConnected) return;
          const job = await get('/api/updates', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({version})});
          watching = true;
          void watch(job);
        } catch (error) {
          install.hidden = true;
          if (error.message === 'updateBusy') {
            const state = await get().catch(() => null);
            if (state?.job?.phase === 'updating') {
              watching = true;
              void watch(state.job);
            } else say('update.error');
          } else say(error.message === 'updateVersionChanged' ? 'update.checkAgain' : 'update.error');
        } finally {
          install.disabled = false;
          if (!watching) check.disabled = false;
        }
      };
    }

    function appendSite(group) {
      const password = ui.components.button(t('site.changePassword'));
      const {item} = ui.components.field(t('site.password'), {inline:true, control:password});
      item.dataset.text = [t('site.security'), t('site.password'), password.textContent].join(' ');
      group.append(item);

      password.onclick = () => {
        const page = pageHost.push({ title: t('site.changePassword') });
        const form = document.createElement('form');
        form.method = 'post';
        const section = ui.components.section(t('site.password'));
        const group = ui.components.group();
        const field = (key, autocomplete) => {
          const input = ui.components.input({ label: t(key) });
          input.type = 'password';
          input.autocomplete = autocomplete;
          input.required = true;
          const item = ui.components.field(t(key), { control: ui.passwordToggle(input) }).item;
          group.append(item);
          return { input, item };
        };
        const current = field('site.currentPassword', 'current-password');
        const next = field('site.newPassword', 'new-password');
        const confirm = field('site.confirmPassword', 'new-password');
        const mismatch = ui.element('div', 'set-err');
        mismatch.id = 'site-password-mismatch';
        mismatch.hidden = true;
        confirm.item.append(mismatch);
        confirm.input.setAttribute('aria-describedby', mismatch.id);
        const save = ui.components.button(t('common.save'), { kind: 'primary' });
        save.type = 'submit';
        const status = ui.element('span', 'set-note');
        status.setAttribute('role', 'status');
        const actions = ui.element('div', 'set-item');
        actions.append(ui.components.toolbar(save, status));
        group.append(actions);
        section.append(group);
        form.append(section);
        page.body.append(form);
        current.input.focus();
        const say = (text, error = false) => {
          status.textContent = text || '';
          status.className = error ? 'set-err' : 'set-note';
        };
        const clearMismatch = () => {
          mismatch.hidden = true;
          confirm.input.removeAttribute('aria-invalid');
        };
        for (const input of [next.input, confirm.input]) {
          input.oninput = () => { if (!mismatch.hidden && next.input.value === confirm.input.value) clearMismatch(); };
        }
        form.onsubmit = async event => {
          event.preventDefault();
          const [currentPassword, newPassword, confirmPassword] = [current, next, confirm].map(entry => entry.input.value);
          if (newPassword !== confirmPassword) {
            mismatch.textContent = t('site.passwordMismatch');
            mismatch.hidden = false;
            confirm.input.setAttribute('aria-invalid', 'true');
            confirm.input.focus();
            return;
          }
          clearMismatch();
          save.disabled = true;
          save.textContent = t('site.saving');
          say('');
          try {
            const result = await chatFetch('/api/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword, newPassword }) });
            if (result.ok) { form.reset(); ui.showNotice(t('site.changed')); }
            else if (result.status === 401) say(t('site.badPassword'), true);
            else if (result.status === 400) say(t('site.passwordRules'), true);
            else if (result.status === 429) say(t('site.rateLimited', { seconds: result.headers.get('retry-after') || '60' }), true);
            else say(t('site.tryAgain'), true);
          } catch { say(t('site.tryAgain'), true); }
          finally { save.textContent = t('common.save'); save.disabled = false; }
        };
      };
    }

    function settingsSection(title, {note = '', folded = false} = {}) {
      if (!folded) return ui.components.section(title, {note});
      const section = ui.element('details', 'set-sec');
      const head = ui.element('summary', 'set-sec-head');
      const mark = ui.element('span', 'set-disclosure');
      mark.innerHTML = ui.icons.disclosure;
      head.append(mark, ui.element('span', 'st', title));
      if (note) head.append(ui.element('span', 'sn', note));
      section.append(head);
      return section;
    }

    function openSettings() {
      if (sheet) return;

      const {back,foot,search}=ui.components.sheet({title:t('settings.title'),search:true,onClose:closeSettings,className:'settings-sheet'});
      const note=document.createElement('div');note.className='foot-note';
      const reset=ui.components.button(t('settings.reset'),{kind:'danger'});reset.hidden=true;
      const cancel=ui.components.button(t('settings.discard'));cancel.hidden=true;
      const save=ui.components.button(t('common.save'),{kind:'primary',disabled:true});
      foot.append(note,reset,cancel,save);
      footReset=reset;footCancel=cancel;footSave=save;footNoteEl=note;

      const body = back.querySelector('.sheet-body');
      const loading = elementLoading();
      const none = ui.element('div', 'set-none', t('settings.noMatch'));
      none.hidden = true;
      const priorDisclosure = new WeakMap();
      const applySearch = () => {
        const q = search.value.trim().toLowerCase();
        let visible = 0;
        for (const section of body.querySelectorAll(':scope > .set-sec')) {
          const groupHit = !!q && (section.dataset.text || '').toLowerCase().includes(q);
          let shown = false;
          for (const row of section.querySelectorAll('.set-item')) {
            const providers = [...row.querySelectorAll('.acc-row .an')].map(node => node.textContent);
            const hit = !q || groupHit || [row.dataset.text, ...providers].join(' ').toLowerCase().includes(q);
            row.toggleAttribute('data-search-hidden', !hit);
            if (hit && !row.hidden) shown = true;
          }
          const keep = !q || groupHit || shown;
          section.toggleAttribute('data-search-hidden', !keep);
          if (keep) visible++;
          if (section.tagName !== 'DETAILS') continue;
          if (q) {
            if (!priorDisclosure.has(section)) priorDisclosure.set(section, section.open);
            section.open = keep || priorDisclosure.get(section);
          } else if (priorDisclosure.has(section)) {
            section.open = priorDisclosure.get(section);
            priorDisclosure.delete(section);
          }
        }
        none.hidden = !q || visible > 0 || loading.isConnected;
      };
      search.oninput = applySearch;
      cancel.onclick = closeSettings;
      back.onclick = e => { if (e.target === back) closeSettings(); };

      document.body.classList.add('sheet-open');
      document.body.appendChild(back);
      sheet = back;
      pageHost = createPageHost(back.querySelector('.sheet'));
      accounts.attachHost(pageHost);

      const appearance = window.PiAppearance?.section?.();
      if (appearance) body.append(appearance);
      const modelTitle = t('settings.modelAndPrompts');
      const models = settingsSection(modelTitle);
      models.dataset.text = [modelTitle, t('settings.group.model')].join(' ');
      const modelRows = ui.components.group();
      models.append(modelRows);
      accounts.append(modelRows, {onListChange:applySearch});
      modelRows.append(PiPromptSettings.systemRow({request:chatFetch}));
      const siteTitle = t('settings.siteManagement');
      const site = settingsSection(siteTitle, {note:t('settings.siteManagementNote'), folded:true});
      site.dataset.text = siteTitle;
      const siteRows = ui.components.group();
      site.append(siteRows);
      appendSite(siteRows);
      appendUpdates(siteRows);
      body.append(models, loading, site, none);

      (async () => {
        let data;
        try { data = await appData.read('settings'); }
        catch (e) { data = { error: t('settings.readFailed') + e.message }; }
        if (sheet !== back) return;
        loading.remove();
        if (data.error) {
          note.textContent = data.error;
          note.classList.add('err');
          applySearch();
          return;
        }
        fillSettings(data, {modelRows, site, applySearch});
      })();
    }

    function fillSettings(data, {modelRows, site, applySearch}) {
      data = window.PiSettingsPresentation.decorate(data);
      const footNote = footNoteEl;
      const okBtn = footSave;
      const cancelBtn = footCancel;

      updateInputDeviceSetting(data.flat?.detectInputDevice ?? data.values?.detectInputDevice);
      updateThinkingVisibility(data.flat?.showThinking ?? data.values?.showThinking);
      SET = data;
      SET.saved = JSON.parse(JSON.stringify(data.flat || {}));
      draft = JSON.parse(JSON.stringify(SET.saved));

      const resetAllBtn = footReset;
      const savedCount = () => SET.settings.filter((s) => norm(SET.saved[s.key]) !== undefined).length;
      resetAllBtn.hidden = savedCount() === 0;

      const refreshFoot = () => {
        const n = SET.settings.filter((s) => !sameV(draft[s.key], SET.saved[s.key])).length;
        okBtn.disabled = n === 0;
        okBtn.textContent = n ? t('settings.saveCount', { n }) : t('common.save');
        cancelBtn.hidden = n === 0;
        footNote.textContent = "";
        footNote.classList.remove("err");
      };

      const rowGroups = new Map([['model', modelRows]]);
      for (const group of SET.groups || []) {
        if (rowGroups.has(group.id) || !SET.settings.some(item => item.group === group.id)) continue;
        const section = settingsSection(group.title, {note:group.note, folded:group.advanced});
        section.dataset.text = [group.title, group.note].join(' ');
        const rows = ui.components.group();
        section.append(rows);
        site.before(section);
        rowGroups.set(group.id, rows);
      }
      const renderRows = () => {
        for (const rows of rowGroups.values()) {
          for (const row of rows.querySelectorAll(':scope > [data-key]')) row.remove();
        }
        for (const s of SET.settings) {
          const row = buildRow(s, refreshFoot);
          row.dataset.text = [s.label, s.desc, s.key, s.group].filter(Boolean).join(' ');
          rowGroups.get(s.group)?.append(row);
        }
        applySearch();
      };
      rebuildAllSettings = renderRows;

      resetAllBtn.onclick = async () => {
        const n = savedCount();
        const yes = await askConfirm(
          t('settings.resetAll'),
          t('settings.resetAllBody', { n }),
          t('settings.resetDefault'),
          {danger:true},
        );
        if (!yes) return;
        for (const s of SET.settings) draft[s.key] = undefined;
        renderRows();
        refreshFoot();
      };

      renderRows();
      refreshFoot();

      okBtn.onclick = async () => {
        const patch = {}, remove = [];
        for (const s of SET.settings) {
          if (sameV(draft[s.key], SET.saved[s.key])) continue;
          const v = norm(draft[s.key]);
          if (v === undefined) remove.push(s.key);
          else patch[s.key] = v;
        }
        okBtn.disabled = true;
        okBtn.textContent = t('settings.saving');
        let r;
        try {
          r = await (await chatFetch("/api/settings", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ patch, remove }),
          })).json();
        } catch (e) {
          r = { error: e.message };
        }
        if (r.error) {
          refreshFoot();
          footNote.textContent = r.error;
          footNote.classList.add("err");
          return;
        }
        updateInputDeviceSetting(r.values?.detectInputDevice);
        updateThinkingVisibility(r.values?.showThinking);
        closeSettings();
        ui.showNotice(t('settings.saved'));
        await loadModels();
        await loadCommands();
      };
    }

    $("#settings").onclick = openSettings;
    const logout = $("#siteLogout");
    logout.onclick = async () => {
      if (!await ui.confirm(t('site.logoutTitle'), '', t('site.logout'), { danger: true })) return;
      logout.disabled = true;
      try {
        const result = await chatFetch('/api/logout', { method: 'POST' });
        if (!result.ok) throw new Error();
        location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
      } catch { setStatus('notice', t('site.tryAgain')); logout.disabled = false; }
    };
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") accounts.close(true); });

    return {open:openSettings, close:closeSettings, get opened(){return !!sheet;}};
  }
  window.PiSettingsUI = {create};
})();
