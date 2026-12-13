import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';

const route = '/api/settings/memory-limit';
const validState = value => value.available === false || (value.available === true &&
  [value.limitMiB, value.activeMiB, value.minMiB, value.maxMiB].every(Number.isInteger));

export function createMemorySettings({ui, request}) {
  const c = ui.components;
  const section = c.section(t('memoryLimit.title'));
  section.hidden = true;
  const form = ui.element('form', 'memory-settings-form');
  const input = c.input({label:t('memoryLimit.configured')});
  input.inputMode = 'numeric';
  const field = c.field(t('memoryLimit.configured'), {control:input, inline:true});
  field.item.dataset.settingKey = 'memoryLimitMiB';
  field.item.dataset.settingDescription = t('memoryLimit.title');
  const active = ui.element('p', 'set-desc');
  active.setAttribute('role', 'status');
  const failure = ui.element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const reload = c.button(t('common.retry'), {onClick:() => void load(true)});
  reload.hidden = true;
  const save = c.button(t('memoryLimit.save'), {kind:'primary', type:'submit'});
  form.append(c.group(field.item), active, failure, c.toolbar(reload, save));
  section.append(form);
  let state, busy = false;

  function show(value) {
    state = value;
    section.hidden = !state.available;
    if (section.hidden) return;
    input.value = String(state.limitMiB);
    const current = t(state.activeMiB === 0 ? 'memoryLimit.unlimited' : 'memoryLimit.active', {limitMiB:state.activeMiB});
    active.textContent = current + (state.activeMiB === state.limitMiB ? '' : ' ' + t('memoryLimit.pending'));
  }

  function sync() {
    input.disabled = reload.disabled = busy;
    save.disabled = busy || !state?.available || input.value === String(state.limitMiB);
  }

  async function load(force = false) {
    if (busy || (state && !force)) return;
    busy = true;
    sync();
    try {
      show(await expectApiJson(await request(route), {validate:validState}));
      failure.textContent = '';
      reload.hidden = true;
    } catch (error) {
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
    } catch (error) {
      failure.textContent = error.message;
      reload.hidden = error.status !== 409;
    } finally { busy = false; sync(); }
  };
  input.oninput = sync;
  return {section, load};
}
