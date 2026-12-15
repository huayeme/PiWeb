import {t} from '../../shared/i18n.js';
import {settingsEditor} from './settings-drafts.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';

const route = '/api/settings/voice';

export function createVoiceSettings({ui, request}) {
  const c = ui.components;
  const {form:element, save, actions} = settingsEditor(ui, t('settings.saveVoice'));
  element.classList.add('settings-group-editor');
  const feedback = c.notice();
  const editState = c.notice();
  actions.prepend(editState);
  const failure = c.notice('', {tone:'error'});
  failure.id = 'voice-settings-error';
  failure.tabIndex = -1;
  element.setAttribute('aria-label', t('voice.settings'));
  element.setAttribute('aria-describedby', failure.id);
  const report = (text = '', error = false) => {
    feedback.hidden = !text || error;
    feedback.textContent = error ? '' : text;
    failure.hidden = !text || !error;
    failure.textContent = error ? text : '';
  };
  const mode = c.select({label:t('voice.mode'), options:[
    {value:'local', text:t('voice.local')}, {value:'online', text:t('voice.online')},
  ]});
  const duration = c.input({label:t('voice.minutes')});
  duration.type = 'number';
  duration.min = '1';
  duration.max = '15';
  const endpoint = c.input({label:t('voice.endpoint')});
  endpoint.type = 'url';
  endpoint.placeholder = 'https://api.example.com/v1/audio/transcriptions';
  const model = c.input({label:t('voice.onlineModel')});
  const account = ui.element('select', 'sel');
  account.setAttribute('aria-label', t('voice.onlineAccount'));
  const key = c.input({label:t('site.apiKey')});
  key.type = 'password';
  key.autocomplete = 'new-password';
  const row = (label, control) => c.field(t(label), {control, inline:true, associate:true, kind:'preference'}).item;
  const keyField = c.passwordToggle(key);
  const keyToggle = keyField.querySelector('button');
  const retry = c.button(t('common.retry'), {onClick:() => void load()});
  const retryBar = c.toolbar(retry);
  retryBar.classList.add('settings-editor-actions', 'ui-actions-end');
  retryBar.hidden = true;
  const online = c.group(row('voice.endpoint', endpoint), row('voice.onlineModel', model),
    row('voice.onlineAccount', account), row('site.apiKey', keyField));
  element.append(ui.element('p', 'set-note', t('settings.voiceSaveScope')),
    c.group(row('voice.mode', mode), row('voice.minutes', duration)), online, actions, feedback, failure, retryBar);
  let snapshot = null, busy = false;
  const values = (includeInactive = false) => ({mode:mode.value, seconds:Number(duration.value) * 60,
    ...(mode.value === 'online' || includeInactive ? {endpoint:endpoint.value, model:model.value, account:account.value,
      key:includeInactive || !account.value ? key.value : ''} : {})});

  const dirty = (includeInactive = false) => !!snapshot && Object.entries(values(includeInactive)).some(([name, value]) =>
    value !== (name === 'key' ? '' : snapshot[name]));

  function sync() {
    online.hidden = mode.value !== 'online';
    for (const control of [mode, duration, endpoint, model, account, key]) control.disabled = busy || !snapshot;
    if (account.value) key.disabled = true;
    keyToggle.disabled = key.disabled;
    retry.disabled = busy;
    const unsaved = dirty();
    const state = unsaved ? t(busy ? 'site.saving' : 'settings.unsavedGroup') : '';
    if (editState.textContent !== state) editState.textContent = state;
    editState.hidden = !state;
    actions.hidden = !unsaved;
    save.disabled = busy || !unsaved;
    ui.syncSelects(element);
  }

  function show(value) {
    snapshot = value;
    mode.value = value.mode;
    duration.value = String(value.seconds / 60);
    endpoint.value = value.endpoint;
    model.value = value.model;
    account.value = value.account;
    key.value = '';
    key.placeholder = value.hasKey ? t('voice.keySaved') : '';
    report(value.mode === 'online' && value.requiresConfiguration ? t('voice.restoreSettings') : '');
    sync();
  }

  async function load() {
    if (busy || dirty(true)) return;
    busy = true;
    const returnFocus = document.activeElement === retry;
    report(t('common.loading'));
    sync();
    try {
      const [value, models] = await Promise.all([
        request(route).then(response => expectApiJson(response)),
        request('/api/models').then(response => expectApiJson(response)).catch(() => ({models:[]})),
      ]);
      const entries = (models.models ?? []).map(item => [item.provider + '/' + item.id, item.name ?? item.id]);
      if (value.account && !entries.some(([id]) => id === value.account)) entries.push([value.account, value.account]);
      account.replaceChildren(new Option(t('voice.separateKey'), ''), ...entries.map(([id, name]) => new Option(name + ' · ' + id, id)));
      show(value);
      retryBar.hidden = true;
    } catch (error) {
      report(error.message, true);
      retryBar.hidden = false;
    } finally {
      busy = false;
      sync();
      if (returnFocus && document.activeElement === document.body) (retryBar.hidden ? mode : retry).focus({preventScroll:true});
    }
  }

  element.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const data = {...values(), revision:snapshot.revision};
    const hadFocus = element.contains(document.activeElement);
    busy = true;
    save.setAttribute('aria-busy', 'true');
    report();
    sync();
    try {
      const response = await request(route, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data)});
      show(await expectApiJson(response, {validate:apiAcknowledged}));
    } catch (error) { report(error.message, true); }
    finally {
      busy = false;
      save.removeAttribute('aria-busy');
      sync();
      if (hadFocus && document.activeElement === document.body && element.getClientRects().length) {
        (failure.hidden ? mode : failure).focus({preventScroll:true});
      }
    }
  };
  element.addEventListener('input', sync);
  element.addEventListener('change', sync);
  return {element, load, dirtyLabels:() => dirty(true) ? [t('voice.settings')] : [], isBusy:() => busy && dirty()};
}
