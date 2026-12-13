import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';

export const PiAccountsUI = {
  create({ ui, request, status, reload, reloadModels }) {
    const { button, group, searchField, sheet } = ui.components;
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
    let list, add, picker, flow, refreshVersion = 0;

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

    function append(section) {
      add = button(t('settings.addProvider'), { onClick: openPicker });
      section.querySelector('.set-sec-head').append(add);
      list = element('div', 'acc-list');
      section.append(list);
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
      if (focusProvider) {
        const focus = [...root.querySelectorAll('button')].find(control => control.dataset.provider === focusProvider) || add;
        focus.focus({ preventScroll: true });
      }
    }

    function accountRow(provider) {
      const row = element('div', 'acc-row');
      const name = element('div', 'acc-provider');
      const metadata = [methods[provider.status.type], sources[provider.status.source] || t('acc.configured')];
      if (!provider.status.configured) metadata.push(t('acc.credentialUnavailable'));
      name.append(element('span', 'acc-name', provider.name), element('span', 'acc-meta', metadata.filter(Boolean).join(' · ')));
      row.append(name);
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

    function closePicker() {
      picker?.(true);
      picker = null;
    }

    async function openPicker() {
      if (picker) return;
      const view = sheet({ title: t('acc.add'), className: 'site-settings-dialog provider-picker', onClose: closePicker });
      view.foot.remove();
      const bar = element('div', 'sheet-search');
      const { root, input } = searchField({ label: t('acc.searchProviders'), placeholder: t('acc.searchProviders') });
      input.spellcheck = false;
      bar.append(root);
      view.body.before(bar);
      showProgress(view.body);
      picker = view.open({ focus: input, fallback: () => add });
      let providers;
      try {
        providers = (await getProviders()).filter(provider => provider.oauth || provider.apiKey);
      } catch (error) {
        const message = element('p', 'ui-error', t('acc.providersFailed') + error.message);
        message.setAttribute('role', 'alert');
        view.body.replaceChildren(message);
        return;
      }
      if (!view.back.isConnected) return;

      function draw() {
        const query = input.value.trim().toLowerCase();
        const matches = providers.filter(provider => provider.name.toLowerCase().includes(query) || provider.id.toLowerCase().includes(query));
        if (!matches.length) {
          view.body.replaceChildren(element('div', 'ui-empty', t(providers.length ? 'acc.noProviders' : 'acc.emptyProviders')));
          return;
        }
        const rows = matches.map(provider => {
          const row = element('div', 'acc-row');
          const name = element('span', 'acc-provider acc-name', provider.name);
          const actions = element('div', 'acc-methods');
          for (const [method, supported] of [['oauth', provider.oauth], ['api_key', provider.apiKey]]) {
            if (!supported) continue;
            const action = button(methods[method], { onClick: () => void startLogin(provider, method) });
            action.setAttribute('aria-label', `${t('acc.loginProvider', { provider: provider.name })} · ${methods[method]}`);
            actions.append(action);
          }
          row.append(name, actions);
          return row;
        });
        view.body.replaceChildren(...rows);
      }
      input.oninput = draw;
      draw();
    }

    function closeLogin() {
      if (!flow) return;
      const step = flow;
      flow = null;
      step.dismiss(true);
      if (step.id && !step.finished) void postAuth('abort', { id: step.id }).catch(() => {});
    }

    function close() {
      closeLogin();
      closePicker();
      list = add = null;
    }

    async function startLogin(provider, method) {
      if (flow) return;
      const title = t('acc.loginProvider', { provider: provider.name });
      const view = sheet({ title, className: 'site-settings-dialog', onClose: closeLogin });
      view.foot.remove();
      const steps = group();
      const waiting = element('p', 'acc-wait', t('acc.reading'));
      waiting.setAttribute('role', 'status');
      view.body.append(steps, waiting);
      const heading = view.sheet.querySelector('.sheet-title');
      heading.tabIndex = -1;
      const step = { dismiss: view.open({ focus: heading }), early: [] };
      flow = step;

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
        view.body.scrollTop = view.body.scrollHeight;
        return box;
      }

      function setWait(message) {
        waiting.textContent = message;
        waiting.hidden = !message;
      }

      async function reply(value, controls, onSuccess) {
        for (const control of controls) control.disabled = true;
        try {
          await postAuth('reply', { id: step.id, value });
          onSuccess?.();
        } catch (error) {
          if (step.finished || flow !== step) return;
          for (const control of controls) control.disabled = false;
          status('error', error.message);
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
          const input = ui.components.input({ label: message });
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
          input.focus({ preventScroll: true });
        } else if (prompt.type === 'select') {
          const box = addStep('', prompt.message || t('acc.chooseOne'));
          const options = element('div', 'dlg-sel');
          for (const option of prompt.options || []) {
            options.append(button(option.label, { onClick: () => void reply(option.id, options.children) }));
          }
          box.append(options);
          options.firstElementChild?.focus({ preventScroll: true });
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
            closeLogin();
            closePicker();
            status('notice', t('acc.loggedIn', { provider: event.providerName || provider.name }));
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

    return { append, close, handleEvent, refreshChat };
  },
};
