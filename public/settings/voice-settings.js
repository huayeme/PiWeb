import {t} from '../../shared/i18n.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';

const route = '/api/settings/voice';

export function createVoiceSettings({ui, request}) {
  const c = ui.components;
  const element = ui.element('form', 'ui-preferences');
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
  const field = (label, control) => c.field(t(label), {control, inline:true}).item;
  const online = c.group(field('voice.endpoint', endpoint), field('voice.onlineModel', model),
    field('voice.onlineAccount', account), field('site.apiKey', key));
  const feedback = ui.element('p', 'set-note');
  feedback.setAttribute('role', 'status');
  const save = c.button(t('common.save'), {type:'submit', kind:'primary', disabled:true});
  element.append(field('voice.mode', mode), field('voice.minutes', duration), online, c.toolbar(save), feedback);
  let snapshot = null, busy = false;
  const values = () => ({mode:mode.value, seconds:Number(duration.value) * 60,
    endpoint:endpoint.value, model:model.value, account:account.value, key:key.value});

  function sync() {
    online.hidden = mode.value !== 'online';
    for (const control of [mode, duration, endpoint, model, account, key]) control.disabled = busy || !snapshot;
    if (account.value) key.disabled = true;
    save.disabled = busy || !snapshot || Object.entries(values()).every(([name, value]) =>
      value === (name === 'key' ? '' : snapshot[name]));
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
    if (value.mode === 'online' && value.requiresConfiguration) feedback.textContent = t('voice.restoreSettings');
    sync();
  }

  async function load() {
    if (busy) return;
    busy = true;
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
    } catch (error) { feedback.textContent = error.message; }
    finally { busy = false; sync(); }
  }

  element.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const data = {...values(), revision:snapshot.revision};
    busy = true;
    sync();
    try {
      const response = await request(route, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data)});
      show(await expectApiJson(response, {validate:apiAcknowledged}));
      feedback.textContent = t('maintenance.saved');
    } catch (error) { feedback.textContent = error.message; }
    finally { busy = false; sync(); }
  };
  element.addEventListener('input', sync);
  element.addEventListener('change', sync);
  return {element, load};
}
