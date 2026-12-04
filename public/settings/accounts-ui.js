
(() => {
  function create({ui, request:chatFetch, status:setStatus, reload:loadState, reloadModels:loadModels}) {
    
    const ACC_KIND = { oauth: t('acc.kind.oauth'), api_key: t('site.apiKey') };
    const ACC_SOURCE = { env: t('acc.source.env'), stored: t('acc.source.stored'), config: t('acc.source.config') };
    let pageHost = null, accountList, onAccountListChange;

    const authText = (id) => "auth-text:" + id;

    async function getAccounts() {
      const d = await (await chatFetch("/api/auth")).json();
      if (d.error) throw new Error(d.error);
      return d;
    }

    const accEl = ui.element;
    function appendAccounts(group, {onListChange} = {}) {
      const title = t('settings.providerAccounts');
      const list = accEl('div', 'acc-list');
      const addBtn = ui.components.button(t('acc.add'));
      const reloadBtn = ui.components.button(t('acc.refresh'));
      const {item} = ui.components.field(title, {inline:true, control:ui.components.toolbar(addBtn, reloadBtn)});
      item.dataset.text = [title, t('acc.title'), 'account', t('acc.login'), t('acc.logout'), t('acc.provider'), 'api key', t('acc.kind.oauth'), addBtn.textContent, reloadBtn.textContent].join(' ');
      item.append(list);
      group.append(item);
      accountList = list;
      onAccountListChange = onListChange;
      addBtn.onclick = openAccounts;
      reloadBtn.onclick = () => refreshAccounts(list);
      refreshAccounts(list);
    }

    function rebuildAccounts() {
      if (accountList?.isConnected) refreshAccounts(accountList);
    }

    async function refreshAccounts(list) {
      try { await renderAccounts(list); }
      finally { if (list === accountList && list.isConnected) onAccountListChange?.(); }
    }

    async function renderAccounts(list) {
      list.innerHTML = "";
      list.appendChild(accEl("div", "acc-empty ui-loading", t('acc.reading')));
      let d;
      try { d = await getAccounts(); }
      catch (e) { list.innerHTML = ""; list.appendChild(accEl("div", "acc-empty ui-error", t('acc.loadFailed') + e.message)); return; }
      list.innerHTML = "";
      const mine = d.providers.filter((p) => p.status.configured);
      if (!mine.length) { list.appendChild(accEl("div", "acc-empty ui-empty", t('acc.none'))); return; }
      for (const p of mine) {
        const row = accEl("div", "acc-row");
        row.append(accEl("span", "an", p.name));
        row.append(accEl("span", "tag", ACC_KIND[p.status.type] || p.status.type));
        row.append(accEl("span", "src", ACC_SOURCE[p.status.source] || t('acc.configured')));
        const out = ui.components.button(t('acc.logout'), {kind:"danger"});
        out.onclick = async () => {
          if (!await ui.confirm(t('acc.logoutTitle'), t('acc.logoutBody'), t('acc.logout'), {danger:true})) return;
          out.disabled = true; out.textContent = t('acc.loggingOut');
          let r;
          try { r = await (await chatFetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: p.id }) })).json(); }
          catch (e) { r = { error: e.message }; }
          if (r.error) { out.disabled = false; out.textContent = t('acc.logout'); setStatus("error", r.error); return; }
          setStatus('notice', t('acc.loggedOut', { provider: p.name }));
          await loadModels(); await loadState();
          refreshAccounts(list);
        };
        row.append(out);
        list.appendChild(row);
      }
    }

    function abortFlow() {
      chatFetch("/api/auth/abort", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
      authStep = null;
      authFlowId = null;
      authEarly.length = 0;
    }

    function closeAuthSheet(abort) {
      if (!pageHost) return;
      if (abort && pageHost.depth) abortFlow();
      pageHost.removeAll();
    }

    async function openAccounts() {
      if (!pageHost) return;
      const bar = accEl("div", "sheet-search");
      const {root, input:q} = ui.components.searchField({placeholder:t('acc.searchProviders')});
      q.className = 'txt';
      q.spellcheck = false;
      bar.append(root);
      const page = pageHost.push({ title: t('acc.add'), search: bar, instant: true });
      const body = page.body;
      body.appendChild(accEl("div", "acc-empty ui-loading", t('acc.reading')));
      let d;
      try { d = await getAccounts(); }
      catch (e) {
        if (page.removed) return;
        body.innerHTML = "";
        body.appendChild(accEl("div", "acc-empty ui-error", t('acc.providersFailed') + e.message));
        return;
      }
      if (page.removed) return;
      body.innerHTML = "";
      const content = accEl('div', 'settings-content settings-form-content');
      body.append(content);
      const draw = () => {
        content.replaceChildren();
        const term = q.value.trim().toLowerCase();
        const list = d.providers.filter(p => !term || p.name.toLowerCase().includes(term) || p.id.includes(term));
        if (!list.length) {
          content.append(ui.components.group(accEl('div', 'set-item set-note', d.providers.length ? t('acc.noProviders') : t('acc.emptyProviders'))));
          return;
        }
        for (const [configured, title] of [[true,'acc.connected'],[false,'acc.available']]) {
          const providers = list.filter(p => Boolean(p.status.configured) === configured);
          if (!providers.length) continue;
          const section = ui.components.section(t(title));
          const rows = ui.components.group();
          for (const p of providers) {
            const kinds = [p.oauth ? 'oauth' : null, p.apiKey ? 'api_key' : null].filter(Boolean);
            const b = accEl('button', 'set-item dlg-provider');
            b.type = 'button';
            const label = accEl('span', 'dlg-provider-copy');
            label.append(accEl('span', 'set-label', p.name), accEl('span', 'set-note', kinds.map(k => ACC_KIND[k]).join(' / ')));
            const arrow = accEl('span', 'dlg-provider-arrow');
            arrow.innerHTML = ui.icons.chevronRight;
            b.append(label, arrow);
            b.onclick = () => startLogin(p, kinds[0]);
            rows.append(b);
          }
          section.append(rows);
          content.append(section);
        }
      };
      q.oninput = draw;
      draw();
      setTimeout(() => { if (!page.removed) q.focus(); }, 30);
    }

    async function startLogin(provider, kind) {
      if (!pageHost) return;
      const page = pageHost.push({ title: t('acc.loginProvider', { provider: provider.name }), onBack: abortFlow, onClose: abortFlow, instant: true });
      const body = page.body;
      const content = accEl('div', 'settings-content settings-form-content');
      const steps = ui.components.group();
      content.append(steps);
      body.append(content);
      let wait = null;
      const setWait = (txt) => {
        if (wait) wait.remove(), (wait = null);
        if (txt) { wait = accEl("div", "dlg-wait"); wait.append(accEl("span", "dot"), accEl("span", "", txt)); content.append(wait); }
      };
      const addStep = (k, value, opts = {}) => {
        const box = accEl("div", "set-item dlg-step");
        if (k) box.appendChild(accEl("div", "k", k));
        const v = accEl("div", "v" + (opts.mono ? " mono" : ""));
        if (opts.link) { const a = accEl("a", "", value); a.href = opts.link; a.target = "_blank"; a.rel = "noreferrer"; v.appendChild(a); }
        else v.textContent = value;
        box.appendChild(v);
        if (opts.hint) box.appendChild(accEl("div", "hint", opts.hint));
        steps.appendChild(box);
        body.scrollTop = body.scrollHeight;
        return box;
      };
      const reply = (value) => chatFetch("/api/auth/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ value }) }).catch(() => {});

      let r;
      try { r = await (await chatFetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: provider.id, type: kind }) })).json(); }
      catch (e) { r = { error: e.message }; }
      if (r.error || !r.id) { addStep("", r.error || t('acc.loginStartFailed')); return; }

      connectAuthEvents(r.id, {
        onPrompt(p) {
          setWait(null);
          if (p.type === "secret" || p.type === "text" || p.type === "manual_code") {
            const saved = localStorage.getItem(authText(provider.id));
            const box = addStep(p.type === "manual_code" ? t('acc.enterCode') : "", p.message || (p.type === "secret" ? t('acc.pasteKey') : t('acc.pleaseInput')));
            const row = accEl("div", "row");
            const inp = ui.components.input();
            inp.type = p.type === "secret" ? "password" : "text";
            inp.placeholder = p.placeholder || "";
            inp.value = p.type === "text" ? saved || "" : "";
            inp.autocomplete = "off";
            const ok = ui.components.button(t('ui.ok'), {kind:"primary"});
            const submit = () => {
              if (p.type === "text" && inp.value.trim()) localStorage.setItem(authText(provider.id), inp.value.trim());
              inp.disabled = ok.disabled = true;
              reply(inp.value);
              ok.textContent = t('acc.submitted');
            };
            ok.onclick = submit;
            inp.onkeydown = (e) => { if (e.key === "Enter") submit(); };
            row.append(inp, ok);
            box.appendChild(row);
            setTimeout(() => inp.focus(), 20);
          } else if (p.type === "select") {
            const box = addStep("", p.message || t('acc.chooseOne'));
            const sel = accEl("div", "dlg-sel");
            for (const op of p.options || []) {
              const b = ui.components.button(op.label);
              b.onclick = () => { for (const o of sel.children) o.disabled = true; reply(op.id); };
              sel.appendChild(b);
            }
            box.appendChild(sel);
          } else {
            addStep("", t('acc.unknownPrompt', { type: p.type }));
          }
        },
        onNotify(e) {
          if (e.type === "auth_url") {
            addStep(t('acc.openUrl'), e.url, { link: e.url, hint: e.instructions || t('acc.authorizeHint') });
            setWait(t('acc.waitingAuth'));
          } else if (e.type === "device_code") {
            const box = addStep(t('acc.openUrl'), e.verificationUri, { link: e.verificationUri });
            const code = accEl("div", "v mono", e.userCode);
            box.appendChild(accEl("div", "k", t('acc.enterThisCode')));
            box.appendChild(code);
            const cp = ui.components.button(t('acc.copyCode'));
            cp.onclick = async () => { try { await navigator.clipboard.writeText(e.userCode); cp.textContent = t('common.copied'); } catch { cp.textContent = t('acc.copyFailedManual'); } };
            const row = accEl("div", "row"); row.appendChild(cp); box.appendChild(row);
            setWait(t('acc.waitingAuth'));
          } else if (e.type === "info") {
            addStep("", e.message || "");
            if (e.links?.length) addStep(t('acc.relatedLinks'), e.links.map((l) => l.url).join("\n"));
          } else if (e.type === "progress") {
            setWait(e.message || t('acc.inProgress'));
          }
        },
        async onDone(d) {
          setWait(null);
          addStep("", d.logout ? t('acc.loggedOutShort') : t('acc.loginSucceeded'));
          await loadModels(); await loadState();
          setStatus('notice', t(d.logout ? 'acc.loggedOut' : 'acc.loggedIn', { provider: d.providerName || provider.name }));
          rebuildAccounts();   
        },
        onError(msg) { setWait(null); addStep(t('acc.failed'), msg || t('acc.loginFailed')); },
        onAborted() { setWait(null); },
      });
    }

    let authStep = null;      
    let authFlowId = null;    
    const authEarly = [];     

    function connectAuthEvents(stepId, cb) {
      authFlowId = stepId;
      authStep = { id: stepId, cb };
      const rest = authEarly.splice(0);
      for (const e of rest) deliverAuthEvent(e);
    }

    function deliverAuthEvent(e) {
      const cb = authStep?.cb;
      if (!cb) return;
      if (e.type === "prompt") cb.onPrompt?.(e.prompt || {});
      else if (e.type === "event") cb.onNotify?.(e.event || {});
      else if (e.type === "done") { authStep = null; authFlowId = null; cb.onDone?.(e); }
      else if (e.type === "error") { authStep = null; authFlowId = null; cb.onError?.(e.message); }
      else if (e.type === "aborted") { authStep = null; authFlowId = null; cb.onAborted?.(); }
    }

    function handleAuthEvent(e) {
      if (!e) return;
      if (e.type === "open") { authFlowId = e.id; return; }   
      const mine = authFlowId ? e.id === authFlowId : authStep ? e.id === authStep.id : false;
      if (!mine) {
        
        if (e.type === "done") rebuildAccounts();
        return;
      }
      if (!authStep) { authEarly.push(e); return; }   
      deliverAuthEvent(e);
    }

    return {append:appendAccounts, handleEvent:handleAuthEvent, close:closeAuthSheet, attachHost:(host)=>{pageHost=host;}, get opened(){return !!pageHost && pageHost.depth>0;}};
  }
  window.PiAccountsUI = {create};
})();
