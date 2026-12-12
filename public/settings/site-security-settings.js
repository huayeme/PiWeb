import { expectApiJson, readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';

export function appendMemoryLimitSettings(group, { ui, request: chatFetch, onVisibilityChange }) {
  const title = t('memoryLimit.title');
  const input = ui.components.input({ label: title });
  input.classList.add('memory-limit-input');
  input.inputMode = 'numeric';
  input.maxLength = 6;
  input.disabled = true;
  const save = ui.components.button(t('common.save'), { kind: 'primary', disabled: true });
  const status = ui.element('p', 'set-desc', '');
  status.setAttribute('role', 'status');
  const bar = ui.components.toolbar(input, save);
  bar.classList.add('memory-limit-bar');
  const { item } = ui.components.field(title, { inline: true, control: bar });
  item.classList.add('settings-inline-row');
  item.dataset.text = title;
  item.hidden = true;
  item.append(status);
  group.append(item);

  let state, savingLimit = false;
  const get = async options => expectApiJson(await chatFetch('/api/memory-limit', { cache: 'no-store', ...options }), {
    fallback: 'memoryLimit.failed',
    validate: row => typeof row.available === 'boolean' && Number.isInteger(row.limitMiB) &&
      Number.isInteger(row.minMiB) && Number.isInteger(row.maxMiB) && (!row.available || Number.isInteger(row.activeMiB)),
  });
  const render = next => {
    state = next;
    item.hidden = !state.available;
    onVisibilityChange?.();
    if (!state.available) return;
    input.disabled = false;
    input.value = String(state.limitMiB);
    status.textContent = state.activeMiB !== state.limitMiB ? t('memoryLimit.pending')
      : state.activeMiB === 0 ? t('memoryLimit.unlimited') : t('memoryLimit.active', { limitMiB: state.activeMiB });
  };
  input.oninput = () => { save.disabled = !state?.available || savingLimit || input.value.trim() === String(state.limitMiB); };
  save.onclick = async () => {
    if (!state?.available || savingLimit) return;
    const value = input.value.trim();
    const limitMiB = Number(value);
    if (!/^(0|[1-9][0-9]*)$/.test(value) || (limitMiB !== 0 && (limitMiB < state.minMiB || limitMiB > state.maxMiB))) {
      ui.showNotice(t('memoryLimit.invalid', state), { level: 'error' });
      return;
    }
    savingLimit = input.disabled = save.disabled = true;
    try {
      render(await get({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ limitMiB }) }));
      ui.showNotice(t('memoryLimit.saved'), { level: 'success' });
    } catch (err) { ui.showNotice(err.message, { level: 'error' }); }
    finally {
      savingLimit = false;
      input.disabled = !state.available;
      input.oninput();
    }
  };
  void get().then(render).catch(() => { item.hidden = true; onVisibilityChange?.(); });
}

export function appendUpdateSettings(group, { ui, request: chatFetch }) {
  const title = t('settings.section.softwareVersion');
  const check = ui.components.button(t('update.check'), { disabled: true });
  const install = ui.components.button(t('update.install'), { kind: 'primary' });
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
  const { item } = ui.components.field(title, { inline: true, control: ui.components.toolbar(installed, check, install) });
  item.dataset.text = [title, check.textContent, install.textContent].join(' ');
  item.append(notice);
  group.append(item);

  const stages = new Map([
    ['waiting', ['update.waiting', 'history']],
    ['downloading', ['update.downloading', 'download']],
    ['verifying', ['update.verifying', 'shieldCheck']],
    ['installing', ['update.installing', 'package']],
    ['restarting', ['update.restarting', 'retry']],
  ]);
  const failureMessages = new Set(['update.failed', 'update.error', 'update.checkFailed', 'update.statusUnknown']);
  let selected = null;

  const say = (key, params, { symbol, tone, version } = {}) => {
    const failed = failureMessages.has(key);
    const success = key === 'update.upToDate' || key === 'update.success';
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
    say(key, {}, { symbol, tone: 'active', version: job.version });
  };
  const showVersion = state => { installed.textContent = t('update.current', { version: state.version }); };
  const get = async (path = '/api/updates', options = {}) => {
    const response = await chatFetch(path, { cache: 'no-store', ...options });
    const data = await readApiJson(response, {
      validate: state => typeof state.version === 'string' && (options.method !== 'POST' || typeof state.phase === 'string'),
    });
    if (!response.ok) throw new Error(data.code || 'updateUnavailable');
    return data;
  };
  const pause = () => new Promise(resolve => setTimeout(resolve, 1000));
  const watch = async job => {
    check.disabled = true;
    install.hidden = true;
    showProgress(job);
    const version = job.version;
    let deadline = Date.now() + 36 * 60 * 1000;
    while (item.isConnected && (job.step === 'waiting' || Date.now() < deadline)) {
      await pause();
      if (!item.isConnected) return;
      try {
        const state = await get('/api/updates', { signal: AbortSignal.timeout(5000) });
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
          if (job.step === 'waiting' && state.job.step !== 'waiting') deadline = Date.now() + 36 * 60 * 1000;
          job = state.job;
          showProgress(job);
        }
      } catch {
        if (item.isConnected && job.step !== 'restarting') {
          say('update.reconnecting', {}, { symbol: 'connection', tone: 'active', version });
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
    else if (!state.canInstall) say(state.unavailableReason === 'missingGh' ? 'update.missingGh' : 'update.manual');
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
      } else if (!state.latest) {
        say('update.noRelease');
      } else if (!state.newer) {
        say('update.upToDate');
      } else if (!state.canUpdate) {
        say('update.noSignedPackage', { version: state.latest });
      } else if (!state.canInstall) {
        const key = state.unavailableReason === 'missingGh' ? 'update.missingGhAvailable' : 'update.manualAvailable';
        say(key, { version: state.latest }, { version: state.latest });
      } else {
        selected = state.latest;
        say('update.available', { version: selected }, { version: selected });
        install.hidden = false;
      }
    } catch {
      say('update.checkFailed');
    } finally {
      if (!watching) check.disabled = false;
    }
  };

  install.onclick = async () => {
    const version = selected;
    if (!version) return;
    install.disabled = true;
    check.disabled = true;
    let watching = false;
    try {
      const yes = await ui.confirmText(t('update.confirm', { version }), { title: t('update.install'), okText: t('update.install') });
      if (!yes || !item.isConnected) return;
      const job = await get('/api/updates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version }),
      });
      watching = true;
      void watch(job);
    } catch (error) {
      install.hidden = true;
      if (error.message === 'updateBusy') {
        const state = await get().catch(() => null);
        if (state?.job?.phase === 'updating') {
          watching = true;
          void watch(state.job);
        } else {
          say('update.error');
        }
      } else if (error.message === 'updateMissingGh') {
        say('update.missingGh');
      } else {
        say(error.message === 'updateVersionChanged' ? 'update.checkAgain' : 'update.error');
      }
    } finally {
      install.disabled = false;
      if (!watching) check.disabled = false;
    }
  };
}

export function appendSiteSecuritySettings(group, { ui, request: chatFetch, getPageHost }) {
  const password = ui.components.button(t('site.changePassword'));
  const { item } = ui.components.field(t('site.password'), { inline: true, control: password });
  item.dataset.text = [t('site.security'), t('site.password'), password.textContent].join(' ');
  group.append(item);

  password.onclick = () => {
    const page = getPageHost().push({ title: t('site.changePassword') });
    const form = ui.element('form', 'ui-preferences settings-content settings-form-content');
    form.id = 'site-password-form';
    form.method = 'post';
    const currentGroup = ui.components.group();
    const replacement = ui.components.section(t('site.passwordReplacement'));
    const replacementGroup = ui.components.group();
    replacement.append(replacementGroup);
    const field = (targetGroup, key, autocomplete) => {
      const input = ui.components.input({ label: t(key) });
      input.type = 'password';
      input.autocomplete = autocomplete;
      input.required = true;
      const row = ui.components.field(t(key), { inline: true, control: ui.passwordToggle(input) }).item;
      targetGroup.append(row);
      return { input, item: row };
    };
    const current = field(currentGroup, 'site.currentPassword', 'current-password');
    const next = field(replacementGroup, 'site.newPassword', 'new-password');
    const confirm = field(replacementGroup, 'site.confirmPassword', 'new-password');
    const mismatch = ui.element('div', 'set-err');
    mismatch.id = 'site-password-mismatch';
    mismatch.hidden = true;
    confirm.item.append(mismatch);
    confirm.input.setAttribute('aria-describedby', mismatch.id);
    const save = ui.components.button(t('common.save'), { kind: 'primary' });
    save.type = 'submit';
    save.setAttribute('form', form.id);
    const status = ui.element('span', 'foot-note');
    status.setAttribute('role', 'status');
    const foot = ui.element('div', 'sheet-foot');
    foot.append(status, save);
    form.classList.add('settings-password-form');
    form.append(currentGroup, replacement);
    page.body.append(form);
    page.el.append(foot);
    current.input.focus();
    const say = (text, error = false) => {
      status.textContent = '';
      status.classList.remove('err');
      if (text) ui.showNotice(text, { level: error ? 'error' : 'notice' });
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
        const result = await chatFetch('/api/password', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword, newPassword }),
        });
        if (result.ok) { form.reset(); ui.showNotice(t('site.changed'), { level: 'success' }); }
        else if (result.status === 401) say(t('site.badPassword'), true);
        else if (result.status === 400) say(t('site.passwordRules'), true);
        else if (result.status === 429) say(t('site.rateLimited', { seconds: result.headers.get('retry-after') || '60' }), true);
        else say(t('site.tryAgain'), true);
      } catch { say(t('site.tryAgain'), true); }
      finally { save.textContent = t('common.save'); save.disabled = false; }
    };
  };
}
