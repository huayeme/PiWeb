import {t} from '../../shared/i18n.js';
import {expectApiJson} from '../core/api-json.js';
import {mountSettingsSections} from './settings-page-host.js';

const size = value => Number.isFinite(value) ? (value / 1_000_000).toFixed(1) + ' MB' : t('runtime.unknown');
const datetime = value => Number.isFinite(value) ? new Date(value).toLocaleString() : t('runtime.unknown');

export function createRuntimeSettings({ui, request, openPage}) {
  const c = ui.components;
  const button = c.button(t('runtime.open'), {onClick:open});
  button.setAttribute('aria-haspopup', 'dialog');
  let active = false;

  function open() {
    if (active) return;
    active = true;
    const reader = new AbortController();
    const panel = openPage({title:t('runtime.title'), instant:true, onClose:() => {
      active = false;
      clearInterval(timer);
      reader.abort();
      navigation.dispose();
    }});
    const content = ui.element('div', 'settings-content settings-detail-content ui-preferences ui-preferences-flat');
    const metrics = c.group();
    const storage = c.group();
    const events = c.group();
    const progress = ui.element('p', 'set-note settings-editor-feedback', t('common.loading'));
    progress.setAttribute('role', 'status');
    const refresh = ui.element('button', 'ui-icon');
    refresh.type = 'button';
    refresh.title = refresh.ariaLabel = t('runtime.refresh');
    refresh.innerHTML = ui.icons.retry;
    refresh.onclick = () => void load();
    panel.closeButton.before(refresh);
    const summary = c.section(t('runtime.overview'));
    summary.append(metrics);
    const usage = c.section(t('runtime.storage'));
    usage.append(storage);
    const recent = c.section(t('runtime.events'));
    recent.append(events);
    content.append(progress, summary, usage, recent);
    const navigation = mountSettingsSections(ui, panel, [
      {id:'runtime-overview', name:t('runtime.overview'), page:summary, icon:ui.icons.systemTheme},
      {id:'runtime-storage', name:t('runtime.storage'), page:usage, icon:ui.icons.folder},
      {id:'runtime-events', name:t('runtime.events'), page:recent, icon:ui.icons.history},
    ], {content, openFirst:true});
    let previous, busy = false;
    const row = (key, value) => c.field(t(key), {inline:true, control:ui.element('span', 'set-note', value)}).item;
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
    async function load() {
      if (busy || !panel.el.isConnected) return;
      busy = true;
      refresh.setAttribute('aria-busy', 'true');
      refresh.setAttribute('aria-disabled', 'true');
      try {
        const data = await expectApiJson(await request('/api/runtime', {cache:'no-store',signal:reader.signal}));
        if (panel.el.isConnected) { show(data); progress.textContent = ''; }
      } catch (failure) { if (panel.el.isConnected && !reader.signal.aborted) progress.textContent = failure.message; }
      finally {
        busy = false;
        refresh.setAttribute('aria-busy', 'false');
        refresh.removeAttribute('aria-disabled');
      }
    }
    const timer = setInterval(load, 15_000);
    void load();
  }
  return {row:c.field(t('runtime.title'), {control:button, inline:true}).item};
}
