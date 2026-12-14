import {t} from '../../shared/i18n.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';

const route = '/api/settings/maintenance';

export function createMaintenanceSettings({ui, request}) {
  const c = ui.components;
  const select = (label, options) => c.select({label:t(label), options:options.map(([value, key]) => ({value, text:t(key)}))});
  const number = label => {
    const input = c.input({label:t(label), type:'number'});
    input.type = 'number';
    input.min = '1';
    return input;
  };
  const flag = () => { const input = ui.element('input'); input.type = 'checkbox'; return input; };
  const retentionPresets = [7, 30, 90, 180];
  const retention = c.select({label:t('maintenance.days'), options:[
    ...retentionPresets.map(days => ({value:String(days), text:t('maintenance.daysPreset', {days})})),
    {value:'custom', text:t('maintenance.customDays')},
  ]});
  const history = {
    policy:select('maintenance.historyPolicy', [['keep','maintenance.keep'], ['archive','maintenance.archive'], ['delete','maintenance.delete']]),
    days:number('maintenance.days'), protectStarred:flag(), archivedOnly:flag(),
  };
  const uploads = {
    mode:select('maintenance.uploadMode', [['select','maintenance.uploadOnSelect'], ['send','maintenance.uploadOnSend']]),
    days:number('maintenance.days'), maxGb:number('maintenance.capacity'),
  };
  uploads.maxGb.step = 'any';
  const editors = Object.entries({history, uploads}).map(([name, fields]) => {
    const form = ui.element('form', 'ui-preferences');
    const button = c.button(t('common.save'), {kind:'primary', type:'submit', disabled:true});
    const notice = ui.element('p', 'set-note');
    notice.setAttribute('role', 'status');
    const controls = Object.entries(fields).map(([key, control]) => {
      const labels = {policy:'maintenance.historyPolicy', mode:'maintenance.uploadMode', days:'maintenance.days',
        protectStarred:'maintenance.protectStarred', archivedOnly:'maintenance.archivedOnly', maxGb:'maintenance.capacity'};
      return c.field(t(name === 'history' && key === 'days' ? 'maintenance.customDays' : labels[key]), {control, inline:true}).item;
    });
    const presetRow = name === 'history' ? c.field(t('maintenance.days'), {control:retention, inline:true}).item : null;
    form.append(...controls, c.toolbar(button), notice);
    if (presetRow) controls[1].before(presetRow);
    let saved = null, saving = false;
    const values = () => Object.fromEntries(Object.entries(fields).map(([key, input]) => [key,
      name === 'history' && key === 'days' && retention.value !== 'custom' ? Number(retention.value) :
        input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked :
        input instanceof HTMLInputElement && input.type === 'number' ? input.valueAsNumber : input.value]));

    function sync() {
      if (presetRow) {
        const forever = history.policy.value === 'keep';
        presetRow.hidden = controls[2].hidden = forever;
        controls[1].hidden = forever || retention.value !== 'custom';
        controls[3].hidden = history.policy.value !== 'delete';
        retention.disabled = saving || !saved;
      }
      for (const control of Object.values(fields)) control.disabled = saving || !saved;
      const current = values();
      button.disabled = saving || !saved || Object.keys(current).every(key => current[key] === saved[key]);
      ui.syncSelects(form);
    }
    function set(data) {
      saved = data;
      if (presetRow) retention.value = retentionPresets.includes(data.days) ? String(data.days) : 'custom';
      for (const [key, control] of Object.entries(fields)) {
        if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = data[key];
        else control.value = String(data[key]);
      }
      sync();
    }
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      const payload = values();
      saving = true;
      sync();
      try {
        if (payload.policy === 'delete' && !await ui.confirmText(t('maintenance.deleteConfirm'), {
          title:t('maintenance.delete'), okText:t('common.save'), danger:true,
        })) return;
        const response = await request(route, {method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({[name]:payload})});
        const result = await expectApiJson(response, {validate:apiAcknowledged});
        set(result[name]);
        notice.textContent = t('maintenance.saved');
      } catch (error) { notice.textContent = error.message; }
      finally { saving = false; sync(); }
    };
    sync();
    return {name, form, set, error:text => { notice.textContent = text; }};
  });
  return {history:editors[0].form, uploads:editors[1].form, async load() {
    try {
      const values = await expectApiJson(await request(route), {validate:value => !!value.history && !!value.uploads});
      for (const editor of editors) editor.set(values[editor.name]);
    } catch (error) { for (const editor of editors) editor.error(error.message); }
  }};
}
