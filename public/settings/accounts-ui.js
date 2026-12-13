import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';

export const PiAccountsUI = (() => {
  function create({ui, request:chatFetch, status:setStatus, reload:loadState, reloadModels:loadModels}) {
    
    const ACC_KIND = { oauth: t('acc.kind.oauth'), api_key: t('site.apiKey') };
    const ACC_SOURCE = {
      environment:t('acc.source.env'), stored:t('acc.source.stored'), runtime:t('acc.source.runtime'),
      models_json_key:t('acc.source.config'), models_json_command:t('acc.source.config'),
      fallback:t('acc.source.extension'),
    };
    let pageHost = null, accountList, onAccountListChange;


    async function getAccounts() {
      return expectApiJson(await chatFetch("/api/auth"), {validate:data => Array.isArray(data.providers)});
    }

    const accEl = ui.element;
    function appendAccounts(group, {onListChange} = {}) {
      const title = t('settings.providerAccounts');
      const list = accEl('div', 'acc-list');
      const addBtn = ui.components.button(t('acc.add'));
      const reloadBtn = ui.components.button(t('acc.refresh'));
      const {item} = ui.components.field(title, {inline:true, control:ui.components.toolbar(addBtn, reloadBtn)});
      item.classList.add('settings-block-head');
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
      const mine = d.providers.filter(p => p.status.configured || p.status.stored);
      if (!mine.length) { list.appendChild(accEl("div", "acc-empty ui-empty", t('acc.none'))); return; }
      for (const p of mine) {
        const row = accEl("div", "acc-row");
        row.append(accEl("span", "an", p.name));
        if (p.status.type) row.append(accEl("span", "tag", ACC_KIND[p.status.type] || p.status.type));
        if (!p.status.configured) row.append(accEl("span", "tag", t("acc.credentialUnavailable")));
        row.append(accEl("span", "src", ACC_SOURCE[p.status.source] || t('acc.configured')));
        const out = ui.components.button(t('acc.logout'), {kind:"danger"});
        out.onclick = async () => {
          if (!await ui.confirm(t('acc.logoutTitle'), t('acc.logoutBody'), t('acc.logout'), {danger:true})) return;
          out.disabled = true; out.textContent = t('acc.loggingOut');
          let r;
          try { r = await expectApiJson(await chatFetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: p.id }) }), {validate:apiAcknowledged}); }
          catch (e) { r = { error: e.message }; }
          if (r.error) { out.disabled = false; out.textContent = t('acc.logout'); setStatus("error", r.error); return; }
          setStatus('notice', t('acc.loggedOut', { provider: p.name }));
          await loadModels(); await loadState();
          refreshAccounts(list);
        };
        if (p.status.stored) row.append(out);
        list.appendChild(row);
      }
    }

    let authStep = null;
    function postAuth(path, body) {
      return chatFetch('/api/auth/' + path, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)});
    }
    function abortFlow(step) {
      if (!step || step.cancelled) return;
      step.cancelled = true;
      step.early.length = 0;
      if (authStep === step) authStep = null;
      if (step.id && !step.finished) void postAuth('abort', {id:step.id}).catch(() => {});
    }

    function closeAuthSheet(abort) {
      if (!pageHost) return;
      if (abort) abortFlow(authStep);
      pageHost.removeAll();
    }

    async function openAccounts() {
      if (!pageHost) return;
      const bar = accEl("div", "sheet-search");
      const {root, input:q} = ui.components.searchField({label:t('acc.searchProviders')});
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
        const list = d.providers.filter(p => (p.oauth || p.apiKey) &&
        (!term || p.name.toLowerCase().includes(term) || p.id.includes(term)));
        if (!list.length) {
          content.append(ui.components.group(accEl('div', 'set-item set-note', d.providers.length ? t('acc.noProviders') : t('acc.emptyProviders'))));
          return;
        }
        for (const [configured, title] of [[true,'acc.connected'],[false,'acc.available']]) {
          const providers = list.filter(p => Boolean(p.status.configured) === configured);
          if (!providers.length) continue;
          const section = ui.components.section(t(title));
          const rows = accEl('div', 'dlg-provider-list');
          for (const p of providers) {
            const kinds = [p.oauth ? 'oauth' : null, p.apiKey ? 'api_key' : null].filter(Boolean);
            const b = accEl('button', 'dlg-provider');
            b.type = 'button';
            const label = accEl('span', 'dlg-provider-copy');
            label.append(accEl('span', 'dlg-provider-name', p.name), accEl('span', 'dlg-provider-meta', kinds.map(k => ACC_KIND[k]).join(' / ')));
            const arrow = accEl('span', 'dlg-provider-arrow');
            arrow.innerHTML = ui.icons.chevronRight;
            arrow.setAttribute('aria-hidden', 'true');
            b.append(label, arrow);
            b.onclick = () => {
              if (kinds.length === 1) return startLogin(p, kinds[0]);
              const methods = pageHost.push({ title:t('acc.loginProvider', {provider:p.name}), instant:true });
              methods.body.append(ui.components.group(...kinds.map(kind =>
                ui.components.button(ACC_KIND[kind], {onClick:() => void startLogin(p, kind)}))));
            };
            rows.append(b);
          }
          section.append(rows);
          content.append(section);
        }
      };
      q.oninput = draw;
      draw();
    }

    async function startLogin(provider, kind) {
      if (!pageHost || authStep) return;
      const step = {id:null, early:[], callbacks:null, cancelled:false, finished:false};
      authStep = step;
      const cancel = () => abortFlow(step);
      const page = pageHost.push({ title: t('acc.loginProvider', { provider: provider.name }), onBack: cancel, onClose: cancel, instant: true });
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
      const reply = async value => expectApiJson(await postAuth('reply', {id:step.id, value}), {validate:apiAcknowledged});

      let r;
      try { r = await expectApiJson(await postAuth('login', {provider:provider.id, type:kind}), {fallback:'acc.loginStartFailed', validate:data => typeof data.id === 'string'}); }
      catch (e) { r = {error:e.message}; }
      if (step.cancelled || page.removed) {
        // Closing the page before the POST completes still cancels only its own login.
        if (r.id) void postAuth('abort', {id:r.id}).catch(() => {});
        return;
      }
      if (r.error || !r.id) {
        if (authStep === step) authStep = null;
        addStep('', r.error || t('acc.loginStartFailed'));
        return;
      }

      step.id = r.id;
      step.callbacks = {
        onPrompt(p) {
          setWait(null);
          if (p.type === "secret" || p.type === "text" || p.type === "manual_code") {
            const box = addStep(p.type === "manual_code" ? t('acc.enterCode') : "", p.message || (p.type === "secret" ? t('acc.pasteKey') : t('acc.pleaseInput')));
            const row = accEl("div", "row");
            const inp = ui.components.input();
            inp.type = p.type === "secret" ? "password" : "text";
            inp.placeholder = p.placeholder || "";
            inp.autocomplete = "off";
            const ok = ui.components.button(t('ui.ok'), {kind:"primary"});
            const submit = async () => {
              if (ok.disabled) return;
              inp.disabled = ok.disabled = true;
              try {
                await reply(inp.value);
                ok.textContent = t('acc.submitted');
              } catch (error) {
                if (step.finished || step.cancelled || !row.isConnected) return;
                inp.disabled = ok.disabled = false;
                setStatus('error', error.message);
              }
            };
            ok.onclick = submit;
            inp.onkeydown = (e) => { if (e.key === "Enter") submit(); };
            row.append(inp, ok);
            box.appendChild(row);
          } else if (p.type === "select") {
            const box = addStep("", p.message || t('acc.chooseOne'));
            const sel = accEl("div", "dlg-sel");
            for (const op of p.options || []) {
              const b = ui.components.button(op.label);
              b.onclick = async () => {
                for (const option of sel.children) option.disabled = true;
                try { await reply(op.id); }
                catch (error) {
                  if (step.finished || step.cancelled || !sel.isConnected) return;
                  for (const option of sel.children) option.disabled = false;
                  setStatus('error', error.message);
                }
              };
              sel.appendChild(b);
            }
            box.appendChild(sel);
          } else {
            addStep("", t('acc.unknownPrompt', { type: p.type }));
          }
        },
        onNotify(e) {
          if (e.type === "auth_url") {
            addStep(t('acc.openUrl'), e.url, { link: e.url, hint: e.instructions });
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
        onError(msg) { setWait(null); addStep(t('acc.failed'), msg ? formatUserError(msg, 'acc.loginFailed') : t('acc.loginFailed')); },
        onAborted() { setWait(null); },
      };
      for (const event of step.early.splice(0)) if (event.id === step.id) deliverAuthEvent(step, event);
    }

    function deliverAuthEvent(step, e) {
      const cb = step.callbacks;
      if (step.finished || step.cancelled || !cb) return;
      if (e.type === 'prompt') cb.onPrompt?.(e.prompt || {});
      else if (e.type === 'event') cb.onNotify?.(e.event || {});
      else if (['done', 'error', 'aborted'].includes(e.type)) {
        step.finished = true;
        if (authStep === step) authStep = null;
        if (e.type === 'done') cb.onDone?.(e);
        else if (e.type === 'error') cb.onError?.(e.message);
        else cb.onAborted?.();
      }
    }

    function handleAuthEvent(e) {
      if (!e || e.type === 'open') return;
      const step = authStep;
      if (step && !step.id) step.early.push(e);
      else if (step && step.id === e.id) deliverAuthEvent(step, e);
      else if (e.type === 'done') rebuildAccounts();
    }

    return {append:appendAccounts, handleEvent:handleAuthEvent, close:closeAuthSheet, attachHost:(host)=>{pageHost=host;}, get opened(){return !!pageHost && pageHost.depth>0;}};
  }
  return {create};
})();
