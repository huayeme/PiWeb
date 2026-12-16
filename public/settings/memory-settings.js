import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { confirmSettingsDiscard } from './settings-drafts.js';

const route = '/api/settings/memory-limit';
const validState = value => value.available === false || (value.available === true &&
  [value.limitMiB, value.activeMiB, value.minMiB, value.maxMiB].every(Number.isInteger));

export function createMemorySettings({ui, request, onLayoutChange}) {
  const c = ui.components;
  const form = ui.element('form', 'memory-settings-form');
  const input = c.input({label:t('memoryLimit.title')});
  input.inputMode = 'numeric';
  const save = c.button(t('settings.saveMemoryLimit'), {kind:'primary', type:'submit'});
  const bar = c.toolbar(input, save);
  bar.classList.add('memory-limit-bar');
  const field = c.field(t('memoryLimit.title'), {control:bar, inline:true});
  field.item.classList.add('settings-inline-row');
  const row = field.item;
  row.hidden = true;
  field.item.dataset.settingKey = 'memoryLimitMiB';
  field.item.dataset.settingAliases = t('memoryLimit.configured');
  const active = ui.element('p', 'set-desc');
  active.setAttribute('role', 'status');
  const failure = ui.element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const reload = c.button(t('common.retry'), {onClick:() => void load(true)});
  reload.hidden = true;
  form.id = 'settings-memory-limit';
  save.setAttribute('form', form.id);
  input.setAttribute('form', form.id);
  form.append(active, failure, reload);
  row.append(form);
  let state, busy = false, confirming = false;
  const dirty = () => !!state?.available && input.value !== String(state.limitMiB);
  const dirtyLabels = () => dirty() ? [t('memoryLimit.title')] : [];

  function show(value) {
    state = value;
    row.hidden = !state.available;
    onLayoutChange();
    if (row.hidden) return;
    input.value = String(state.limitMiB);
    const current = t(state.activeMiB === 0 ? 'memoryLimit.unlimited' : 'memoryLimit.active', {limitMiB:state.activeMiB});
    active.textContent = current + (state.activeMiB === state.limitMiB ? '' : ' ' + t('memoryLimit.pending'));
  }

  function sync() {
    input.disabled = reload.disabled = busy || confirming;
    save.hidden = !dirty();
    save.disabled = busy || confirming || !dirty();
  }

  async function load(force = false) {
    if (busy || confirming || (state && !force)) return;
    if (force && dirty()) {
      confirming = true;
      sync();
      try { if (!await confirmSettingsDiscard(ui, dirtyLabels(), {closing:false})) return; }
      finally { confirming = false; sync(); }
    }
    busy = true;
    sync();
    try {
      show(await expectApiJson(await request(route, {cache:'no-store'}), {validate:validState}));
      failure.textContent = '';
      reload.hidden = true;
    } catch (error) {
      row.hidden = false;
      onLayoutChange();
      failure.textContent = error.message;
      reload.hidden = false;
    } finally { busy = false; sync(); }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const limitMiB = input.value.trim() ? Number(input.value) : NaN;
    if (!Number.isInteger(limitMiB) || (limitMiB !== 0 && (limitMiB < state.minMiB || limitMiB > state.maxMiB))) {
      failure.textContent = t('memoryLimit.invalid', state);
      input.focus();
      return;
    }
    busy = true;
    failure.textContent = '';
    reload.hidden = true;
    sync();
    try {
      show(await expectApiJson(await request(route, {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({limitMiB, base:state.limitMiB}),
      }), {validate:value => apiAcknowledged(value) && validState(value)}));
      ui.showNotice(t('maintenance.saved'), {level:'success'});
    } catch (error) {
      failure.textContent = error.message;
      reload.hidden = error.status !== 409;
    } finally { busy = false; sync(); }
  };
  input.oninput = sync;
  return {row, load, dirtyLabels, isBusy:() => confirming || (busy && dirty())};
}
