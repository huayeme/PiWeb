import { readApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
import { PiToast } from '../core/toast.js';
import { PiUI } from '../core/ui-common.js';

(() => {
  const $ = id => document.getElementById(id);
  const inputById = id => {
    const input = $(id);
    if (!(input instanceof HTMLInputElement)) throw new Error(id);
    return input;
  };
  const formById = id => [...document.forms].find(form => form.id === id);
  const forms = {install:formById('site-install'), login:formById('site-login'),
    recover:formById('site-recover'), model:formById('site-model')};
  const retry = $('site-retry'), status = $('site-status');
  const providerSlot = $('model-provider'), modelSlot = $('model-id');
  const saveButton = $('site-model-save');
  if (!(saveButton instanceof HTMLButtonElement)) throw new Error('Missing site model save button');
  const save = saveButton, skip = $('site-model-skip');
  const confirmInput = inputById('install-confirm');
  const passwordInput = inputById('install-password');
  let csrf, providers = [], stage, waiting = false;
  let providerValue = '', modelValue = '';
  PiUI.initialize();
  const mkSelect = PiUI.createSelectManager();
  PiI18n.apply();

  for (const field of document.querySelectorAll('[data-password-field]')) PiUI.passwordToggle(field.querySelector('input'));
  retry.onclick = () => void load();
  for (const input of document.querySelectorAll('#site-signet input')) {
    input.addEventListener('input', () => { if (input.getAttribute('aria-invalid') === 'true') message(); });
  }

  function message(text = '', isError = false, fields = []) {
    const form = status.closest('form');
    if (isError) {
      status.textContent = '';
      const marked = fields.map(id => $(id)).filter(Boolean);
      for (const input of marked) input.setAttribute('aria-invalid', 'true');
      PiToast.show(text, { level: 'error' });
      (marked[0] || form?.querySelector('input'))?.focus();
      return;
    }
    for (const input of form?.querySelectorAll('input') || []) input.removeAttribute('aria-invalid');
    status.textContent = text;
  }
  function show(next, title, hint) {
    stage = next;
    $('site-title').textContent = t(title);
    $('site-hint').textContent = hint ? t(hint) : '';
    $('site-hint').hidden = !hint;
    const anchor = forms[next]?.querySelector('.onboard-step-actions') || forms[next]?.querySelector('.ui-primary');
    if (anchor) anchor.before(status);
    else retry.after(status);
    for (const [key, form] of Object.entries(forms)) form.hidden = key !== next;
    retry.hidden = next !== 'unavailable';
    if (next !== 'install') mismatch();
    forms[next]?.querySelector('input:not(:disabled), button.sel.custom-sel:not(:disabled), button:not(:disabled)')?.focus();
  }
  function mismatch(text = '') {
    if (!text) return confirmInput.removeAttribute('aria-invalid');
    message(text, true, ['install-confirm']);
  }
  async function request(path, body) {
    const response = await fetch(path, {
      cache: 'no-store', signal: AbortSignal.timeout(50000),
      ...(body === undefined ? {} : {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(body),
      }),
    });
    const data = await readApiJson(response);
    if (!response.ok) throw Object.assign(new Error(), { status: response.status, retryAfter: response.headers.get('retry-after') });
    if (path === '/api/me') {
      const theme = response.headers.get('x-pi-theme');
      if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
      else delete document.documentElement.dataset.theme;
    }
    return data;
  }
  const isSet = (value, items) => items.some(item => item.id === value);
  function renderSelects() {
    const models = providers.find(p => p.id === providerValue)?.models || [];
    const options = items => [{ value: undefined, text: t('ui.notSet') }, ...items.map(item => ({ value: item.id, text: item.name }))];
    providerSlot.replaceChildren(mkSelect({
      label: t('site.provider'),
      options: options(providers),
      value: isSet(providerValue, providers) ? providerValue : undefined,
      onChange: value => { providerValue = String(value ?? ''); modelValue = ''; renderSelects(); },
    }));
    modelSlot.replaceChildren(mkSelect({
      label: t('site.model'),
      options: options(models),
      value: isSet(modelValue, models) ? modelValue : undefined,
      onChange: value => { modelValue = String(value ?? ''); renderSelects(); },
    }));
    save.disabled = !(providerValue && modelValue);
  }
  async function load() {
    message();
    try {
      const me = await request('/api/me');
      csrf = me.csrfToken;
      if (me.setupRequired) return show('install', 'site.install', 'site.installHint');
      if (!me.user) return show('login', 'site.title');
      const setup = await request('/api/site/setup');
      if (setup.complete) {
        const {workspaceId, sessionId} = PiWorkspaceLink.read(new URL(location.href));
        location.replace(PiWorkspaceLink.path(workspaceId, sessionId) ?? '/' + PiWorkspaceLink.search(location.href));
        return;
      }
      providers = setup.providers || [];
      renderSelects();
      show('model', 'site.configure', providers.length ? 'site.configureHint' : 'site.noProviders');
    } catch {
      show('unavailable', 'site.unavailable', 'site.unavailableHint');
    }
  }
  function errorText(error, step) {
    if (error.status === 429) return t('site.rateLimited', { seconds: error.retryAfter || '60' });
    if (error.status === 401 && step === 'install') return t('site.codeInvalid');
    if (error.status === 401 && step === 'login') return t('site.badPassword');
    if (error.status === 401 && step === 'recover') return t('site.recoveryInvalid');
    if (error.status === 400 && step === 'recover') return t('site.passwordRules');
    if (error.status === 400 && step === 'install') return t('site.passwordRules');
    if (error.status === 400 && step === 'model') return t('site.modelInvalid');
    if (error.status === 422 && step === 'model') return t('site.modelFailed');
    return t('site.tryAgain');
  }
  function errorFields(step, status) {
    if (step === 'install') return status === 401 ? ['install-code'] : status === 400 ? ['install-password', 'install-confirm'] : [];
    if (step === 'login') return status === 401 ? ['login-password'] : [];
    if (step === 'recover') return status === 401 ? ['recovery-code'] : status === 400 ? ['recovery-password', 'recovery-confirm'] : [];
    if (step === 'model') return [400, 422].includes(status) ? ['model-key'] : [];
    return [];
  }
  async function submit(step, path, body) {
    if (waiting) return;
    waiting = true;
    const form = forms[step];
    const buttons = [...form.elements].filter(control => control.tagName === 'BUTTON' && !control.disabled);
    for (const button of buttons) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
    form.setAttribute('aria-busy', 'true');
    try {
      await request(path, body);
      await load();
      form.reset();
    } catch (error) {
      if (error.status === 403 || error.status === 409 || (error.status === 401 && step === 'model')) await load();
      if (stage === step) message(errorText(error, step), true, errorFields(step, error.status));
    } finally {
      waiting = false;
      form.removeAttribute('aria-busy');
      for (const button of buttons) { button.disabled = false; button.removeAttribute('aria-busy'); }
      if (stage === 'model') save.disabled = !(providerValue && modelValue);
    }
  }
  forms.install.onsubmit = event => {
    event.preventDefault();
    const password = passwordInput.value;
    if (password !== confirmInput.value) return mismatch(t('site.passwordMismatch'));
    mismatch();
    void submit('install', '/api/setup', { code: inputById('install-code').value.trim(), password });
  };
  for (const input of [passwordInput, confirmInput]) {
    input.oninput = () => { if (confirmInput.getAttribute('aria-invalid') === 'true' && passwordInput.value === confirmInput.value) mismatch(); };
  }
  forms.login.onsubmit = event => {
    event.preventDefault();
    const duration = $('login-duration');
    if (!(duration instanceof HTMLSelectElement)) return;
    const choice = duration.value;
    void submit('login', '/api/login', {password:inputById('login-password').value, duration:choice === 'browser' ? choice : Number(choice)});
  };
  $('site-forgot').onclick = () => { forms.login.reset(); message(); show('recover', 'site.resetPassword', 'site.recoveryHint'); };
  $('site-recovery-cancel').onclick = () => { forms.recover.reset(); message(); show('login', 'site.title'); };
  forms.recover.onsubmit = event => {
    event.preventDefault();
    const password = inputById('recovery-password').value;
    if (password !== inputById('recovery-confirm').value) {
      message(t('site.passwordMismatch'), true, ['recovery-confirm']);
      return;
    }
    void submit('recover', '/api/recover', {code:inputById('recovery-code').value.trim(), password});
  };
  forms.model.onsubmit = event => {
    event.preventDefault();
    if (providerValue && modelValue) void submit('model', '/api/site/setup', { provider: providerValue, model: modelValue, apiKey: inputById('model-key').value });
  };
  skip.onclick = () => void submit('model', '/api/site/setup', { skip: true });
  void load();
})();
