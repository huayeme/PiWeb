import { readApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';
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
  const retry = $('site-retry');
  const titleEl = $('site-title'), hintEl = $('site-hint');
  const errors = new Map(Object.keys(forms).map(step => [step, {notice:$(`site-${step}-error`), fields:[]}]));
  const providerSlot = $('model-provider'), modelSlot = $('model-id');
  const saveButton = $('site-model-save');
  if (!(saveButton instanceof HTMLButtonElement)) throw new Error('Missing site model save button');
  const save = saveButton, skip = $('site-model-skip');
  const confirmInput = inputById('install-confirm');
  const passwordInput = inputById('install-password');
  const apiKeyInput = inputById('model-key');
  let csrf, providers = [], stage, waiting = false;
  let providerValue = '', modelValue = '';
  PiUI.initialize();
  const mkSelect = PiUI.createSelectManager();
  PiI18n.apply();

  for (const field of document.querySelectorAll('[data-password-field]')) PiUI.passwordToggle(field.querySelector('input'));
  retry.onclick = async () => {
    retry.disabled = true;
    retry.setAttribute('aria-busy', 'true');
    try { await load(); }
    finally {
      retry.disabled = false;
      retry.removeAttribute('aria-busy');
      if (!retry.hidden) retry.focus();
    }
  };
  for (const [step, form] of Object.entries(forms)) {
    form.addEventListener('input', event => {
      if (errors.get(step).fields.includes(event.target) || step === 'model' && !waiting) message(step);
    });
  }

  function describe(field, id, enabled) {
    const values = new Set(field.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean));
    if (enabled) values.add(id);
    else values.delete(id);
    if (values.size) field.setAttribute('aria-describedby', [...values].join(' '));
    else field.removeAttribute('aria-describedby');
  }
  function message(step, text = '', ids = [], focus = null) {
    const entry = errors.get(step);
    for (const field of entry.fields) {
      field.removeAttribute('aria-invalid');
      describe(field, entry.notice.id, false);
    }
    entry.fields = ids.map(inputById);
    for (const field of entry.fields) {
      field.setAttribute('aria-invalid', 'true');
      describe(field, entry.notice.id, true);
    }
    entry.notice.textContent = text;
    (entry.fields[0] || focus)?.focus();
  }
  function show(next, title, hint) {
    if (stage !== next && errors.has(stage)) message(stage);
    stage = next;
    titleEl.textContent = t(title);
    hintEl.textContent = hint ? t(hint) : '';
    hintEl.hidden = !hint;
    for (const [key, form] of Object.entries(forms)) form.hidden = key !== next;
    retry.hidden = next !== 'unavailable';
    if (!waiting) focusStage();
  }
  function focusStage() {
    (forms[stage]?.querySelector('input:not(:disabled), button.sel.custom-sel:not(:disabled), button:not(:disabled)')
      || (!retry.hidden && !retry.disabled ? retry : null))?.focus();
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
  const options = items => [{ value: undefined, text: t('ui.notSet') }, ...items.map(item => ({ value: item.id, text: item.name }))];
  const syncSave = () => { save.disabled = waiting || !(providerValue && modelValue); };
  function renderModels() {
    const models = providers.find(p => p.id === providerValue)?.models || [];
    if (!isSet(modelValue, models)) modelValue = '';
    const model = mkSelect({
      label: t('site.model'), options: options(models), value: modelValue || undefined,
      onChange: value => { modelValue = String(value ?? ''); message('model'); syncSave(); },
    });
    model.disabled = waiting || !models.length;
    modelSlot.replaceChildren(model);
    syncSave();
  }
  function renderSelects() {
    if (!isSet(providerValue, providers)) providerValue = '';
    const provider = mkSelect({
      label: t('site.provider'), options: options(providers), value: providerValue || undefined,
      onChange: value => {
        if (providerValue === String(value ?? '')) return;
        providerValue = String(value ?? '');
        modelValue = '';
        message('model');
        renderModels();
      },
    });
    provider.disabled = waiting || !providers.length;
    apiKeyInput.disabled = !providers.length;
    providerSlot.replaceChildren(provider);
    renderModels();
  }
  async function load() {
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
    return [];
  }
  async function submit(step, path, body, submitter) {
    if (waiting) return;
    waiting = true;
    const form = forms[step];
    const action = submitter || form.querySelector('button[type="submit"]');
    const controls = [...form.querySelectorAll('button:not(:disabled), select:not(:disabled)')];
    message(step);
    for (const control of controls) control.disabled = true;
    action.setAttribute('aria-busy', 'true');
    form.setAttribute('aria-busy', 'true');
    let failure;
    try {
      await request(path, body);
      await load();
      form.reset();
    } catch (error) {
      if (error.status === 403 || error.status === 409 || (error.status === 401 && step === 'model')) await load();
      failure = error;
    } finally {
      waiting = false;
      form.removeAttribute('aria-busy');
      action.removeAttribute('aria-busy');
      for (const control of controls) control.disabled = false;
      if (step === 'model' || stage === 'model') {
        providerSlot.firstElementChild.disabled = !providers.length;
        modelSlot.firstElementChild.disabled = !providerValue;
        syncSave();
      }
      if (stage === step) {
        const focus = document.activeElement === document.body ? action : null;
        if (failure) message(step, errorText(failure, step), errorFields(step, failure.status), focus);
        else focus?.focus();
      } else focusStage();
    }
  }
  forms.install.onsubmit = event => {
    event.preventDefault();
    const password = passwordInput.value;
    if (password !== confirmInput.value) return message('install', t('site.passwordMismatch'), ['install-confirm']);
    void submit('install', '/api/setup', { code: inputById('install-code').value.trim(), password }, event.submitter);
  };
  forms.login.onsubmit = event => {
    event.preventDefault();
    const duration = $('login-duration');
    if (!(duration instanceof HTMLSelectElement)) return;
    const choice = duration.value;
    void submit('login', '/api/login', {password:inputById('login-password').value, duration:choice === 'browser' ? choice : Number(choice)}, event.submitter);
  };
  $('site-forgot').onclick = () => { forms.login.reset(); show('recover', 'site.resetPassword', 'site.recoveryHint'); };
  $('site-recovery-cancel').onclick = () => { forms.recover.reset(); show('login', 'site.title'); };
  forms.recover.onsubmit = event => {
    event.preventDefault();
    const password = inputById('recovery-password').value;
    if (password !== inputById('recovery-confirm').value) {
      message('recover', t('site.passwordMismatch'), ['recovery-confirm']);
      return;
    }
    void submit('recover', '/api/recover', {code:inputById('recovery-code').value.trim(), password}, event.submitter);
  };
  forms.model.onsubmit = event => {
    event.preventDefault();
    if (providerValue && modelValue) void submit('model', '/api/site/setup', { provider: providerValue, model: modelValue, apiKey: apiKeyInput.value }, event.submitter);
  };
  skip.onclick = () => void submit('model', '/api/site/setup', { skip: true }, skip);
  void load();
})();
