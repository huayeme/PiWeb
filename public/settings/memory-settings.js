import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { confirmSettingsDiscard } from './settings-drafts.js';
import { restoreFocus } from '../core/overlay.js';

const route = '/api/settings/memory-limit';
const validState = value => value.available === false || (value.available === true &&
  [value.limitMiB, value.activeMiB, value.minMiB, value.maxMiB].every(Number.isInteger));

export function createMemorySettings({ui, request, onLayoutChange}) {
  const c = ui.components;
  const form = ui.element('form', 'memory-settings-form');
  const input = c.input({label:t('memoryLimit.configured')});
  input.inputMode = 'numeric';
  const save = c.button(t('settings.saveMemoryLimit'), {kind:'primary', type:'submit'});
  const bar = c.toolbar(input, save);
  bar.classList.add('memory-limit-bar');
  const field = c.field(t('memoryLimit.title'), {control:bar, inline:true, kind:'preference'});
  const row = field.item;
  row.hidden = true;
  field.item.dataset.settingKey = 'memoryLimitMiB';
  field.item.dataset.settingAliases = t('memoryLimit.configured');
  const active = c.notice();
  active.id = 'settings-memory-active';
  const failure = c.notice('', {tone:'error'});
  failure.id = 'settings-memory-error';
  failure.tabIndex = -1;
  input.setAttribute('aria-describedby', `${active.id} ${failure.id}`);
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
    active.hidden = false;
  }

  function setError(text = '', fieldInvalid = false) {
    failure.textContent = text;
    failure.hidden = !text;
    if (fieldInvalid) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function sync() {
    reload.disabled = busy || confirming;
    input.disabled = reload.disabled || !state?.available;
    save.hidden = !dirty();
    save.disabled = busy || confirming || !dirty();
    save.setAttribute('aria-busy', String(busy && dirty()));
  }

  async function load(force = false) {
    if (busy || confirming || (state && !force)) return;
    const hadFocus = document.activeElement === reload;
    if (force && dirty()) {
      confirming = true;
      sync();
      let accepted;
      try { accepted = await confirmSettingsDiscard(ui, dirtyLabels(), {closing:false}); }
      finally { confirming = false; sync(); }
      if (!accepted) {
        if (hadFocus && document.activeElement === document.body) restoreFocus(reload);
        return;
      }
    }
    busy = true;
    sync();
    try {
      show(await expectApiJson(await request(route), {validate:validState}));
      setError();
      reload.hidden = true;
    } catch (error) {
      row.hidden = false;
      onLayoutChange();
      setError(error.message);
      reload.hidden = false;
    } finally {
      busy = false;
      sync();
      if (hadFocus && document.activeElement === document.body) restoreFocus(reload.hidden ? input : reload);
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const limitMiB = input.value.trim() ? Number(input.value) : NaN;
    if (!Number.isInteger(limitMiB) || (limitMiB !== 0 && (limitMiB < state.minMiB || limitMiB > state.maxMiB))) {
      setError(t('memoryLimit.invalid', state), true);
      input.focus();
      return;
    }
    const hadFocus = row.contains(document.activeElement);
    busy = true;
    setError();
    reload.hidden = true;
    sync();
    try {
      show(await expectApiJson(await request(route, {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({limitMiB, base:state.limitMiB}),
      }), {validate:value => apiAcknowledged(value) && validState(value)}));
    } catch (error) {
      setError(error.message, error.status === 400);
      reload.hidden = error.status !== 409;
    } finally {
      busy = false;
      sync();
      if (hadFocus && document.activeElement === document.body) restoreFocus(failure.hidden ? input : failure);
    }
  };
  input.oninput = () => {
    if (input.hasAttribute('aria-invalid')) setError();
    sync();
  };
  return {row, load, dirtyLabels, isBusy:() => confirming || (busy && dirty())};
}
