import {t} from '../../shared/i18n.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';

const route = '/api/settings/voice';
const validSnapshot = value => ['local', 'online'].includes(value.mode) && Number.isFinite(value.seconds) &&
  [value.endpoint, value.model, value.account, value.revision].every(field => typeof field === 'string');

export function createVoiceSettings({ui, request}) {
  const c = ui.components;
  const element = ui.element('form', 'settings-editor voice-settings ui-preferences ui-preferences-flat');
  element.noValidate = true;
  const feedback = ui.element('p', 'set-note settings-editor-feedback');
  feedback.setAttribute('role', 'status');
  const mode = c.segmented({label:t('voice.mode'), value:'local', disabled:true, options:[
    {value:'local', text:t('voice.local')}, {value:'online', text:t('voice.online')},
  ], onChange:() => { sync(); void save(); }});
  const duration = c.input({label:t('voice.minutes')});
  duration.type = 'number';
  duration.min = '1';
  duration.max = '15';
  const endpoint = c.input({label:t('voice.endpoint')});
  endpoint.type = 'url';
  endpoint.placeholder = 'https://api.example.com/v1/audio/transcriptions';
  const model = c.input({label:t('voice.onlineModel')});
  const account = c.select({label:t('voice.onlineAccount')});
  const key = c.input({label:t('site.apiKey')});
  key.type = 'password';
  key.autocomplete = 'new-password';
  const keyWrap = c.passwordToggle(key);
  const keyToggle = /** @type {HTMLButtonElement} */ (keyWrap.querySelector('button'));
  const row = (label, control) => {
    const {item} = c.field(t(label), {control, inline:true});
    item.classList.add('settings-inline-row');
    return item;
  };
  const online = c.group(row('voice.endpoint', endpoint), row('voice.onlineModel', model),
    row('voice.onlineAccount', account), row('site.apiKey', keyWrap));
  element.append(c.group(row('voice.mode', mode), row('voice.minutes', duration)), online, feedback);
  ui.enhanceSelects(element);
  let snapshot = null, reading = false, pending = null, queued = false;
  const values = () => ({mode:mode.value, seconds:duration.valueAsNumber * 60,
    ...(mode.value === 'online' ? {endpoint:endpoint.value, model:model.value, account:account.value,
      key:account.value ? '' : key.value} : {})});

  const dirty = () => !!snapshot && Object.entries(values()).some(([name, value]) =>
    value !== (name === 'key' ? '' : snapshot[name]));

  function sync() {
    online.hidden = mode.value !== 'online';
    mode.setDisabled(reading || !snapshot);
    for (const control of [duration, endpoint, model, account]) control.disabled = reading || !snapshot;
    key.disabled = keyToggle.disabled = reading || !snapshot || !!account.value;
    ui.syncSelects(element);
  }

  function show(value) {
    snapshot = value;
    mode.setValue(value.mode);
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
    if (reading || pending || dirty()) return;
    reading = true;
    sync();
    try {
      const [value, models] = await Promise.all([
        request(route, {cache:'no-store'}).then(response => expectApiJson(response, {validate:validSnapshot})),
        request('/api/models', {cache:'no-store'}).then(response => expectApiJson(response)).catch(() => ({models:[]})),
      ]);
      const entries = (models.models ?? []).map(item => [item.provider + '/' + item.id, `${item.providerName || item.provider} / ${item.name || item.id}`]);
      if (value.account && !entries.some(([id]) => id === value.account)) entries.push([value.account, value.account]);
      account.replaceChildren(new Option(t('voice.separateKey'), ''), ...entries.map(([id, label]) => new Option(label, id)));
      feedback.textContent = '';
      show(value);
    } catch (error) { feedback.textContent = error.message; }
    finally { reading = false; sync(); }
  }

  function save() {
    if (!snapshot || reading) return;
    if (pending) { queued = true; return; }
    pending = (async () => {
      do {
        queued = false;
        await write();
      } while (queued);
    })().finally(() => { pending = null; });
  }

  async function write() {
    if (!dirty()) {
      feedback.textContent = snapshot.mode === 'online' && snapshot.requiresConfiguration ? t('voice.restoreSettings') : '';
      return;
    }
    const data = {...values(), revision:snapshot.revision};
    if (!Number.isFinite(data.seconds) || !duration.validity.valid) {
      feedback.textContent = t('voice.invalidDuration');
      return;
    }
    if (data.mode === 'online' && (!data.endpoint.trim() || !endpoint.validity.valid || !data.model.trim())) {
      feedback.textContent = t('voice.onlineIncomplete');
      return;
    }
    feedback.textContent = '';
    try {
      const response = await request(route, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data)});
      snapshot = await expectApiJson(response, {validate:value => apiAcknowledged(value) && validSnapshot(value)});
      if (duration.valueAsNumber * 60 === data.seconds) duration.value = String(snapshot.seconds / 60);
      if (data.mode === 'online') {
        if (endpoint.value === data.endpoint) endpoint.value = snapshot.endpoint;
        if (model.value === data.model) model.value = snapshot.model;
        if (key.value === data.key || (data.account && account.value === data.account)) key.value = '';
      }
      key.placeholder = snapshot.hasKey ? t('voice.keySaved') : '';
      ui.showNotice(t('maintenance.saved'), {level:'success'});
    } catch (error) { feedback.textContent = error.message; }
    finally { sync(); }
  }
  element.onsubmit = event => {
    event.preventDefault();
    void save();
  };
  element.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    void save();
  };
  element.addEventListener('input', sync);
  element.addEventListener('change', () => { sync(); void save(); });
  return {element, load, dirtyLabels:() => dirty() ? [t('voice.settings')] : [],
    isBusy:() => !!pending, whenSaved:() => pending};
}
