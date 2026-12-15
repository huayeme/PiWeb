import {t} from '../../shared/i18n.js';
import {expectApiJson} from '../core/api-json.js';
import {restoreFocus} from '../core/overlay.js';
import {settingsNavigationRow} from './provider-row.js';

const size = value => Number.isFinite(value) ? t('runtime.megabytes', {size:(value / 1_000_000).toFixed(1)}) : t('runtime.unknown');
const datetime = value => Number.isFinite(value) ? new Date(value).toLocaleString() : t('runtime.unknown');

export function createRuntimeSettings({ui, request, getHost}) {
  const c = ui.components;
  const row = settingsNavigationRow(ui, {name:t('runtime.title'), aliases:t('runtime.open'), onClick:open});

  function open(invoker) {
    const host = getHost();
    if (!host) return;
    let timer;
    const panel = host.push({title:t('runtime.title'), invoker, onClose:() => clearInterval(timer)});
    const content = ui.element('div', 'settings-content settings-detail-content ui-preferences ui-edit-surface');
    const metrics = c.group();
    const storage = c.group();
    const events = c.group();
    const loading = c.notice(t('common.loading'));
    const error = c.notice('', {tone:'error'});
    error.tabIndex = -1;
    const refresh = c.button(t('runtime.refresh'), {onClick:() => void load(true)});
    const summary = c.section(t('runtime.overview'));
    summary.querySelector('.set-sec-head').append(c.toolbar(refresh));
    summary.append(loading, error, metrics);
    const usage = c.section(t('runtime.storage'));
    usage.append(storage);
    const recent = c.section(t('runtime.events'));
    recent.append(events);
    content.append(summary, usage, recent);
    panel.body.append(content);
    let previous, busy = false;
    const row = (key, value) => c.field(t(key), {inline:true, kind:'information',
      control:ui.element('span', 'settings-info-value', value)}).item;
    function show(value) {
      const elapsed = value.sampledAt - (previous?.sampledAt ?? value.startedAt);
      const cpu = Math.max(0, (value.cpuMicros - (previous?.cpuMicros ?? 0)) / (elapsed * 10));
      const minutes = Math.max(0, Math.floor(value.uptimeSec / 60));
      metrics.replaceChildren(
        row('update.version', value.version), row('runtime.started', datetime(value.startedAt)),
        row('runtime.uptime', t('runtime.minutes', {count:minutes})),
        row('runtime.cpu', Number.isFinite(cpu) ? cpu.toFixed(1) + '%' : t('runtime.unknown')),
        row('runtime.memory', size(value.memory?.rss)), row('runtime.busy', String(value.sessions?.runningSessions ?? 0)),
      );
      storage.replaceChildren(
        row('runtime.sessionStorage', size(value.storage?.sessions)), row('runtime.uploadStorage', size(value.storage?.uploads)),
        row('runtime.voiceStorage', size(value.storage?.voice)), row('runtime.sampled', datetime(value.storage?.sampledAt)),
      );
      const reasons = {shutdown:'runtime.normalStop', error:'runtime.errorStop', restore:'runtime.restoreStop',
        manual:'runtime.manualRestart', upgrade:'runtime.upgradeRestart'};
      const labels = {start:'runtime.started', stop:'runtime.stopped', interrupted:'runtime.interrupted'};
      const serviceEvents = (value.events ?? []).map(event => ({at:event.at, label:labels[event.kind] ?? 'runtime.unknown',
        detail:t(event.kind === 'interrupted' ? 'runtime.interruptedDetail' : reasons[event.reason] ?? 'runtime.unknown')}));
      for (const item of value.modules?.recentErrors ?? []) {
        const recordedAt = item.at ?? item.time;
        serviceEvents.push({at:typeof recordedAt === 'string' ? Date.parse(recordedAt) : recordedAt,
          label:'runtime.error', detail:item.message ?? item.module});
      }
      events.replaceChildren(...serviceEvents.sort((a, b) => b.at - a.at).slice(0, 15)
        .map(event => row(event.label, [datetime(event.at), event.detail].filter(Boolean).join(' · '))));
      if (!events.childElementCount) events.append(ui.element('p', 'set-note', t('runtime.noEvents')));
      previous = value;
    }
    async function load(manual = false) {
      if (busy || !panel.el.isConnected) return;
      const hadFocus = manual && document.activeElement === refresh;
      busy = refresh.disabled = true;
      if (manual) loading.hidden = false;
      try {
        const data = await expectApiJson(await request('/api/runtime', {cache:'no-store'}));
        if (panel.el.isConnected) { show(data); error.hidden = true; }
      } catch (failure) {
        if (panel.el.isConnected) { error.hidden = false; error.textContent = failure.message; }
      } finally {
        busy = refresh.disabled = false;
        loading.hidden = true;
        if (hadFocus && document.activeElement === document.body) restoreFocus(error.hidden ? refresh : error);
      }
    }
    timer = setInterval(load, 15_000);
    void load();
  }
  return {row};
}
