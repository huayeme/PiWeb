import {t} from '../../shared/i18n.js';
import {expectApiJson} from '../core/api-json.js';

const size = value => Number.isFinite(value) ? (value / 1_000_000).toFixed(1) + ' MB' : t('runtime.unknown');
const datetime = value => Number.isFinite(value) ? new Date(value).toLocaleString() : t('runtime.unknown');

export function createRuntimeSettings({ui, request}) {
  const c = ui.components;
  const button = c.button(t('runtime.open'), {onClick:open});

  function open() {
    const panel = c.modal({title:t('runtime.title'), className:'settings-detail-sheet settings-section-dialog',
      onClose:() => panel.dialog.close(), dismissOnBackdrop:true});
    const content = ui.element('div', 'settings-content settings-detail-content ui-preferences ui-preferences-flat');
    const metrics = c.group();
    const storage = c.group();
    const events = c.group();
    const error = ui.element('p', 'set-note settings-editor-feedback');
    error.setAttribute('role', 'status');
    const refresh = c.button(t('update.refresh'), {onClick:() => void load()});
    const summary = c.section(t('runtime.overview'));
    summary.querySelector('.set-sec-head').append(c.toolbar(refresh));
    summary.append(metrics, error);
    const usage = c.section(t('runtime.storage'));
    usage.append(storage);
    const recent = c.section(t('runtime.events'));
    recent.append(events);
    content.append(summary, usage, recent);
    panel.body.append(content);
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
      if (busy || !panel.dialog.open) return;
      busy = refresh.disabled = true;
      try {
        const data = await expectApiJson(await request('/api/runtime', {cache:'no-store'}));
        if (panel.dialog.open) { show(data); error.textContent = ''; }
      } catch (failure) { if (panel.dialog.open) error.textContent = failure.message; }
      finally { busy = refresh.disabled = false; }
    }
    const timer = setInterval(load, 15_000);
    panel.dialog.addEventListener('close', () => { clearInterval(timer); panel.back.remove(); }, {once:true});
    panel.open();
    void load();
  }
  return {row:c.field(t('runtime.title'), {control:button, inline:true}).item};
}
