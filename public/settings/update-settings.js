import { t } from '../../shared/i18n.js';
import { readApiJson } from '../core/api-json.js';

const progress = {
  waiting:'update.waiting',
  downloading:'update.downloading',
  verifying:'update.verifying',
  installing:'update.installing',
  restarting:'update.restarting',
};

const updateErrors = new Map([
  ['updateMissingGh', 'update.missingGh'],
  ['updateVersionChanged', 'update.checkAgain'],
]);

export function createUpdateSettings({ui, request}) {
  const {button, field, toolbar} = ui.components;
  const check = button(t('update.check'), {disabled:true});
  const install = button(t('update.install'), {kind:'primary'});
  const refresh = button(t('update.refresh'), {onClick:() => location.reload()});
  install.hidden = refresh.hidden = true;
  const {item, label} = field(t('update.version'), {inline:true, control:toolbar(check, install, refresh)});
  const notice = ui.element('div', 'settings-update-status', t('common.loading'));
  notice.setAttribute('role', 'status');
  item.append(notice);

  let target = null, watching = false;
  const say = (key, params) => {
    const text = t(key, params);
    if (notice.textContent !== text) notice.textContent = text;
    notice.hidden = false;
  };
  const showVersion = state => { label.textContent = t('update.current', {version:state.version}); };
  const unavailable = state => state.unavailableReason === 'missingGh' ? 'update.missingGh' : 'update.manual';

  async function read(path = '/api/updates', options = {}) {
    const response = await request(path, {
      cache:'no-store',
      signal:AbortSignal.timeout(options.method === 'POST' || path.endsWith('/check') ? 20_000 : 5_000),
      ...options,
    });
    const result = await readApiJson(response, {
      validate:data => typeof data.version === 'string' && (options.method !== 'POST' || data.phase === 'updating'),
    });
    if (!response.ok) throw new Error(result.code || 'updateUnavailable');
    return result;
  }

  function showResult(state) {
    showVersion(state);
    if (state.job?.phase === 'updating') {
      void watch(state.job);
      return true;
    }
    const available = state.newer && state.latest;
    install.hidden = !(available && state.canUpdate && state.canInstall);
    target = install.hidden ? null : state.latest;
    if (state.job?.phase === 'failed') say('update.failed');
    else if (state.job?.phase === 'succeeded' && state.version === state.job.version) say('update.success');
    else if (available) say(state.canInstall ? 'update.available' :
      state.unavailableReason === 'missingGh' ? 'update.missingGhAvailable' : 'update.manualAvailable', {version:state.latest});
    else if (!state.canInstall) say(unavailable(state));
    else notice.hidden = true;
    return false;
  }

  async function watch(job) {
    if (watching) return;
    const version = job.version;
    let deadline = Date.now() + 36 * 60_000;
    watching = true;
    check.disabled = true;
    install.hidden = true;
    say(progress[job.step] || 'update.running');
    try {
      while (item.isConnected && (job.step === 'waiting' || Date.now() < deadline)) {
        await new Promise(resolve => setTimeout(resolve, 1200));
        if (!item.isConnected) return;
        try {
          const state = await read();
          if (!item.isConnected) return;
          if (state.job?.version !== version) continue;
          if (state.job.phase === 'failed') {
            showVersion(state);
            say('update.failed');
            return;
          }
          if (state.job.phase === 'succeeded' && state.version === version) {
            showVersion(state);
            say('update.success');
            refresh.hidden = false;
            return;
          }
          if (job.step === 'waiting' && state.job.step !== 'waiting') deadline = Date.now() + 36 * 60_000;
          job = state.job;
          say(progress[job.step] || 'update.running');
        } catch {
          if (job.step !== 'restarting') say('update.reconnecting');
        }
      }
      if (item.isConnected) say('update.statusUnknown');
    } finally {
      watching = false;
      check.disabled = false;
    }
  }

  async function load() {
    try {
      const state = await read();
      if (item.isConnected) showResult(state);
    } catch {
      if (item.isConnected) say('update.error');
    } finally { if (!watching) check.disabled = false; }
  }

  check.onclick = async () => {
    check.disabled = true;
    install.hidden = true;
    target = null;
    say('update.checking');
    try {
      const state = await read('/api/updates/check');
      if (!item.isConnected) return;
      showVersion(state);
      if (state.job?.phase === 'updating') void watch(state.job);
      else if (!state.latest) say('update.noRelease');
      else if (!state.newer) say('update.upToDate');
      else if (!state.canUpdate) say('update.noSignedPackage', {version:state.latest});
      else if (!state.canInstall) say(
        state.unavailableReason === 'missingGh' ? 'update.missingGhAvailable' : 'update.manualAvailable',
        {version:state.latest},
      );
      else {
        target = state.latest;
        install.hidden = false;
        say('update.available', {version:target});
      }
    } catch { if (item.isConnected) say('update.checkFailed'); }
    finally { if (!watching) check.disabled = false; }
  };

  install.onclick = async () => {
    const version = target;
    if (!version) return;
    check.disabled = install.disabled = true;
    try {
      const accepted = await ui.confirmText(t('update.confirm', {version}), {
        title:t('update.title'), okText:t('update.install'),
      });
      if (!accepted || !item.isConnected) return;
      const job = await read('/api/updates', {
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({version}),
      });
      if (item.isConnected) void watch(job);
    } catch (error) {
      const state = await read().catch(() => null);
      if (!item.isConnected) return;
      install.hidden = true;
      if (state?.job?.phase === 'updating') void watch(state.job);
      else if (state?.job?.phase === 'succeeded' && state.version === version) {
        showResult(state);
        refresh.hidden = false;
      } else say(updateErrors.get(error.message) || 'update.error');
    } finally {
      install.disabled = false;
      if (!watching) check.disabled = false;
    }
  };

  return {element:item, load};
}
