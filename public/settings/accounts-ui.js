import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';
import { providerRow } from './provider-row.js';

export const PiAccountsUI = {
  create({ ui, request, status, reload, reloadModels }) {
    const { button, group, searchField } = ui.components;
    const { element } = ui;
    const methods = { oauth: t('acc.kind.oauth'), api_key: t('site.apiKey') };
    const sources = {
      environment: t('acc.source.env'),
      stored: t('acc.source.stored'),
      runtime: t('acc.source.runtime'),
      models_json_key: t('acc.source.config'),
      models_json_command: t('acc.source.config'),
      fallback: t('acc.source.extension'),
    };
    let list, add, picker, flow, host, onListChange, accountBlock, refreshVersion = 0;

    const getProviders = async () => {
      const data = await expectApiJson(await request('/api/auth'), { validate: data => Array.isArray(data.providers) });
      return data.providers;
    };
    const postAuth = async (action, body, validate = apiAcknowledged, fallback) => expectApiJson(await request('/api/auth/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), { validate, fallback });

    function showProgress(root) {
      const loading = element('div', 'acc-empty ui-loading', t('acc.reading'));
      loading.setAttribute('role', 'status');
      root.replaceChildren(loading);
    }

    function attachHost(value) { host = value; }

    function append(rows, options = {}) {
      onListChange = options.onListChange;
      add = button(t('acc.add'), {onClick:openPicker});
      const refresh = button(t('acc.refresh'), {onClick:refreshAccounts});
      const {item} = ui.components.field(t('settings.providerAccounts'), {inline:true, control:ui.components.toolbar(add, refresh)});
      item.classList.add('settings-block-head');
      list = element('div', 'acc-list');
      item.append(list);
      rows.append(item);
      accountBlock = item;
      showProgress(list);
      void refreshAccounts();
    }

    async function refreshAccounts() {
      if (!list?.isConnected) return;
      const root = list;
      const version = ++refreshVersion;
      let providers;
      try {
        providers = await getProviders();
      } catch (error) {
        if (version !== refreshVersion || !root.isConnected) return;
        const message = element('p', 'ui-error', t('acc.loadFailed') + error.message);
        message.setAttribute('role', 'alert');
        root.replaceChildren(message, button(t('common.retry'), { onClick: refreshAccounts }));
        return;
      }
      if (version !== refreshVersion || !root.isConnected) return;
      const accounts = providers.filter(provider => provider.status.configured || provider.status.stored);
      const active = document.activeElement;
      const focusProvider = root.contains(active) ? active?.getAttribute('data-provider') : null;
      root.replaceChildren(...accounts.map(accountRow));
      if (!accounts.length) root.append(element('div', 'acc-empty ui-empty', t('acc.none')));
      accountBlock.dataset.settingAliases = accounts.map(provider => `${provider.id} ${provider.name}`).join(' ');
      onListChange?.();
      if (focusProvider) {
        const focus = [...root.querySelectorAll('button')].find(control => control.dataset.provider === focusProvider) || add;
        focus.focus({ preventScroll: true });
      }
    }

    function accountRow(provider) {
      const row = element('div', 'acc-row');
      row.append(element('span', 'an', provider.name));
      if (provider.status.type) row.append(element('span', 'tag', methods[provider.status.type] || provider.status.type));
      if (!provider.status.configured) row.append(element('span', 'tag', t('acc.credentialUnavailable')));
      row.append(element('span', 'src', sources[provider.status.source] || t('acc.configured')));
      if (provider.status.stored) {
        const logout = button(t('acc.logout'), { kind: 'danger' });
        logout.dataset.provider = provider.id;
        logout.onclick = () => logoutProvider(provider, logout);
        row.append(logout);
      }
      return row;
    }

    async function logoutProvider(provider, control) {
      if (!await ui.confirm(t('acc.logoutTitle'), t('acc.logoutBody'), t('acc.logout'), { danger: true })) return;
      control.disabled = true;
      control.textContent = t('acc.loggingOut');
      try {
        await postAuth('logout', { provider: provider.id });
        status('notice', t('acc.loggedOut', { provider: provider.name }));
        await refreshChat();
      } catch (error) {
        status('error', error.message);
      } finally {
        control.disabled = false;
        control.textContent = t('acc.logout');
      }
    }

    async function refreshChat() {
      void refreshAccounts();
      try {
        await reloadModels();
        await reload();
      } catch (error) { status('error', error.message); }
    }

    async function openPicker() {
      if (picker || !host) return;
      const bar = element('div', 'sheet-search');
      let redraw = () => {};
      const {root, input, clearValue} = searchField({label:t('acc.searchProviders'), onChange:() => redraw()});
      input.spellcheck = false;
      bar.append(root);
      const view = host.push({title:t('acc.add'), search:bar, instant:true, invoker:add,
        onClose:() => { picker = null; }, clearSearch:() => {
          if (!input.value) return false;
          clearValue();
          input.focus({preventScroll:true});
          return true;
        }});
      view.el.classList.add('provider-picker');
      showProgress(view.body);
      picker = view;
      let providers;
      try {
        providers = (await getProviders()).filter(provider => provider.oauth || provider.apiKey);
      } catch (error) {
        if (picker !== view) return;
        const message = element('p', 'ui-error', t('acc.providersFailed') + error.message);
        message.setAttribute('role', 'alert');
        view.body.replaceChildren(message);
        return;
      }
      if (picker !== view) return;

      const content = element('div', 'settings-content settings-form-content');
      view.body.replaceChildren(content);
      function draw() {
        content.replaceChildren();
        const query = input.value.trim().toLocaleLowerCase();
        const matches = providers.filter(provider => provider.name.toLocaleLowerCase().includes(query) || provider.id.toLocaleLowerCase().includes(query));
        if (!matches.length) {
          const message = element('div', 'set-item set-note', t(providers.length ? 'acc.noProviders' : 'acc.emptyProviders'));
          content.append(group(message));
          return;
        }
        for (const configured of [true, false]) {
          const matchingProviders = matches.filter(provider => !!provider.status.configured === configured);
          if (!matchingProviders.length) continue;
          const section = ui.components.section(t(configured ? 'acc.connected' : 'acc.available'));
          const rows = element('div', 'dlg-provider-list');
          for (const provider of matchingProviders) {
            const available = [provider.oauth && 'oauth', provider.apiKey && 'api_key'].filter(Boolean);
            const detail = available.map(kind => methods[kind]).join(' / ');
            const item = providerRow(ui, {name:provider.name, detail, onClick:invoker => {
              if (available.length === 1) return void startLogin(provider, available[0], invoker);
              const methodPage = host.push({title:t('acc.loginProvider', {provider:provider.name}), instant:true, invoker});
              const actions = element('div', 'settings-content settings-form-content ui-toolbar');
              for (const kind of available) {
                const action = button(methods[kind], {onClick:() => void startLogin(provider, kind, action)});
                actions.append(action);
              }
              methodPage.body.append(actions);
            }});
            rows.append(item);
          }
          section.append(rows);
          content.append(section);
        }
      }
      redraw = draw;
      draw();
    }

    function finishLogin(step) {
      if (flow !== step) return;
      flow = null;
      if (step.id && !step.finished) void postAuth('abort', {id:step.id}).catch(() => {});
    }

    function close() {
      if (flow) finishLogin(flow);
      picker = null;
      list = add = accountBlock = null;
    }

    async function startLogin(provider, method, invoker) {
      if (flow || !host) return;
      const title = t('acc.loginProvider', {provider:provider.name});
      const step = {early:[], finished:false, id:null, receive:(_event) => {}};
      /** @type {Set<HTMLInputElement>} */
      const inputs = new Set();
      const view = host.push({title, instant:true, invoker, onClose:() => finishLogin(step),
        getExitState:() => ({busy:false, labels:!step.finished && [...inputs].some(input => input.value) ? [title] : []})});
      const content = element('div', 'settings-content settings-form-content');
      const steps = group();
      const waiting = element('p', 'acc-wait', t('acc.reading'));
      waiting.setAttribute('role', 'status');
      const failure = ui.components.notice('', {tone:'error'});
      failure.tabIndex = -1;
      content.append(steps, waiting, failure);
      view.body.append(content);
      flow = step;

      const canMoveFocus = () => !view.el.closest('[inert]') && [view.heading, document.body].includes(document.activeElement);
      function addStep(label, value, options = {}) {
        const box = element('div', 'set-item dlg-step');
        if (label) box.append(element('div', 'k', label));
        const detail = element('div', 'v');
        if (/^https?:\/\//i.test(options.link)) {
          const link = element('a', '', value);
          link.href = options.link;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          detail.append(link);
        } else detail.textContent = value;
        box.append(detail);
        if (options.hint) box.append(element('div', 'hint', options.hint));
        steps.append(box);
        if (!view.body.contains(document.activeElement)) view.body.scrollTop = view.body.scrollHeight;
        return box;
      }

      function setWait(message) {
        waiting.textContent = message;
        waiting.hidden = !message;
      }

      async function reply(value, controls, onSuccess) {
        failure.hidden = true;
        const hadFocus = view.el.contains(document.activeElement);
        for (const control of controls) control.disabled = true;
        try {
          await postAuth('reply', { id: step.id, value });
          onSuccess?.();
        } catch (error) {
          if (step.finished || flow !== step) return;
          for (const control of controls) control.disabled = false;
          failure.textContent = error.message;
          failure.hidden = false;
          if (hadFocus && document.activeElement === document.body) failure.focus();
        }
      }

      function prompt(prompt) {
        setWait('');
        if (['secret', 'text', 'manual_code'].includes(prompt.type)) {
          const form = element('form', 'row');
          const secret = prompt.type === 'secret';
          form.method = 'post';
          const message = prompt.message || t(secret ? 'acc.pasteKey' : 'acc.pleaseInput');
          const box = addStep(prompt.type === 'manual_code' ? t('acc.enterCode') : '', message);
          const input = ui.components.input({label:message});
          if (input instanceof HTMLInputElement) inputs.add(input);
          input.type = secret ? 'password' : 'text';
          input.placeholder = prompt.placeholder || '';
          input.autocomplete = 'off';
          const submit = button(t('ui.ok'), { kind: 'primary', type: 'submit' });
          form.onsubmit = event => {
            event.preventDefault();
            if (submit.disabled) return;
            void reply(input.value, [input, submit], () => {
              input.value = '';
              submit.textContent = t('acc.submitted');
            });
          };
          form.append(input, submit);
          box.append(form);
          if (canMoveFocus()) input.focus({ preventScroll: true });
        } else if (prompt.type === 'select') {
          const box = addStep('', prompt.message || t('acc.chooseOne'));
          const options = element('div', 'dlg-sel');
          for (const option of prompt.options || []) {
            options.append(button(option.label, { onClick: () => void reply(option.id, options.children) }));
          }
          box.append(options);
          if (canMoveFocus()) options.querySelector('button')?.focus({ preventScroll: true });
        } else addStep('', t('acc.unknownPrompt', { type: prompt.type }));
      }

      function notify(event) {
        if (event.type === 'auth_url') {
          addStep(t('acc.openUrl'), event.url, { link: event.url, hint: event.instructions });
          setWait(t('acc.waitingAuth'));
        } else if (event.type === 'device_code') {
          const box = addStep(t('acc.openUrl'), event.verificationUri, { link: event.verificationUri });
          const copy = button(t('acc.copyCode'));
          copy.onclick = async () => {
            try {
              await navigator.clipboard.writeText(event.userCode);
              copy.textContent = t('common.copied');
            } catch { copy.textContent = t('acc.copyFailedManual'); }
          };
          const code = element('div', 'row');
          code.append(element('span', 'v mono', event.userCode), copy);
          box.append(element('div', 'k', t('acc.enterThisCode')), code);
          setWait(t('acc.waitingAuth'));
        } else if (event.type === 'info') {
          addStep('', event.message || '');
          if (event.links?.length) addStep(t('acc.relatedLinks'), event.links.map(link => link.url).join('\n'));
        } else if (event.type === 'progress') setWait(event.message || t('acc.inProgress'));
      }

      step.receive = event => {
        if (step.finished || flow !== step) return;
        if (event.type === 'prompt') prompt(event.prompt || {});
        else if (event.type === 'event') notify(event.event || {});
        else if (['done', 'error', 'aborted'].includes(event.type)) {
          step.finished = true;
          setWait('');
          if (event.type === 'done') {
            const message = t('acc.loggedIn', {provider:event.providerName || provider.name});
            setWait(message);
            void (picker ? picker.closeBranch() : view.close());
            status('notice', message);
            void refreshChat();
          } else if (event.type === 'error') addStep(t('acc.failed'), formatUserError(event.message, 'acc.loginFailed'));
        }
      };

      try {
        const result = await postAuth('login', { provider: provider.id, type: method }, data => typeof data.id === 'string', 'acc.loginStartFailed');
        if (flow !== step) {
          void postAuth('abort', { id: result.id }).catch(() => {});
          return;
        }
        step.id = result.id;
        for (const event of step.early.splice(0)) if (event.id === step.id) step.receive(event);
      } catch (error) {
        if (flow !== step) return;
        step.finished = true;
        setWait('');
        addStep(t('acc.failed'), error.message);
      }
    }

    function handleEvent(event) {
      if (!event || event.type === 'open') return;
      if (flow && !flow.id && !flow.finished) flow.early.push(event);
      else if (flow && flow.id === event.id) flow.receive(event);
      else if (event.type === 'done') void refreshAccounts();
    }

    return { attachHost, append, close, handleEvent, refreshChat };
  },
};
