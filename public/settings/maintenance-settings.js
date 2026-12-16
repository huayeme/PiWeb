import {t} from '../../shared/i18n.js';
import {settingsEditor} from './settings-drafts.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';

const route = '/api/settings/maintenance';

export function createMaintenanceSettings({ui, request}) {
  const c = ui.components;
  const segmented = (label, options, onChange) => c.segmented({
    label:t(label), value:options[0][0], disabled:true,
    options:options.map(([value, key]) => ({value, text:t(key)})), onChange,
  });
  const number = label => {
    const input = c.input({label:t(label)});
    input.type = 'number';
    input.min = '1';
    return input;
  };
  const toggle = label => c.switch(t(label));
  const retentionPresets = [7, 30, 90, 180];
  const retention = c.select({label:t('maintenance.days'), options:[
    ...retentionPresets.map(days => ({value:String(days), text:t('maintenance.daysPreset', {days})})),
    {value:'custom', text:t('maintenance.customDays')},
  ]});
  const protectStarred = toggle('maintenance.protectStarred');
  const archivedOnly = toggle('maintenance.archivedOnly');
  let syncHistory = () => {}, syncUploads = () => {};
  const history = {
    policy:segmented('maintenance.historyPolicy', [['keep','maintenance.keep'], ['archive','maintenance.archive'], ['delete','maintenance.delete']], () => syncHistory()),
    days:number('maintenance.days'), protectStarred:protectStarred.input, archivedOnly:archivedOnly.input,
  };
  const switchControls = new Map([[protectStarred.input, protectStarred.control], [archivedOnly.input, archivedOnly.control]]);
  const uploads = {
    mode:segmented('maintenance.uploadMode', [['select','maintenance.uploadOnSelect'], ['send','maintenance.uploadOnSend']], () => syncUploads()),
    days:number('maintenance.days'), maxGb:number('maintenance.capacity'),
  };
  uploads.maxGb.step = 'any';
  const editors = Object.entries({history, uploads}).map(([name, fields]) => {
    const title = t(name === 'history' ? 'maintenance.history' : 'maintenance.uploads');
    const {form, row, save:button, actions, feedback:notice} = settingsEditor(ui,
      t(name === 'history' ? 'settings.saveRetention' : 'settings.saveUploads'));
    const controls = Object.entries(fields).map(([key, control]) => {
      const labels = {policy:'maintenance.historyPolicy', mode:'maintenance.uploadMode', days:'maintenance.days',
        protectStarred:'maintenance.protectStarred', archivedOnly:'maintenance.archivedOnly', maxGb:'maintenance.capacity'};
      return row(t(name === 'history' && key === 'days' ? 'maintenance.customDays' : labels[key]),
        switchControls.get(control) ?? control);
    });
    const presetRow = name === 'history' ? row(t('maintenance.days'), retention) : null;
    form.append(c.group(...controls), actions, notice);
    if (presetRow) controls[1].before(presetRow);
    ui.enhanceSelects(form);
    let saved = null, saving = false;
    const values = (includeInactive = false) => Object.fromEntries(Object.entries(fields).map(([key, input]) => {
      const inactive = !includeInactive && name === 'history' && key !== 'policy' &&
        (history.policy.value === 'keep' || (key === 'archivedOnly' && history.policy.value !== 'delete'));
      const value = inactive && saved ? saved[key] :
        name === 'history' && key === 'days' && retention.value !== 'custom' ? Number(retention.value) :
        input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked :
        input instanceof HTMLInputElement && input.type === 'number' ? input.valueAsNumber : input.value;
      return [key, value];
    }));

    const dirty = (includeInactive = false) => !!saved && Object.entries(values(includeInactive)).some(([key, value]) => value !== saved[key]);

    function sync() {
      if (presetRow) {
        const forever = history.policy.value === 'keep';
        presetRow.hidden = controls[2].hidden = forever;
        controls[1].hidden = forever || retention.value !== 'custom';
        controls[3].hidden = history.policy.value !== 'delete';
        retention.disabled = saving || !saved;
      }
      for (const control of Object.values(fields)) {
        if ('setDisabled' in control) control.setDisabled(saving || !saved);
        else control.disabled = saving || !saved;
      }
      actions.hidden = !dirty();
      button.disabled = saving || !dirty();
      ui.syncSelects(form);
    }
    if (name === 'history') syncHistory = sync;
    else syncUploads = sync;
    function set(data) {
      saved = data;
      if (presetRow) retention.value = retentionPresets.includes(data.days) ? String(data.days) : 'custom';
      for (const [key, control] of Object.entries(fields)) {
        if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = data[key];
        else if ('setValue' in control) control.setValue(String(data[key]));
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
        notice.textContent = '';
        ui.showNotice(t('maintenance.saved'), {level:'success'});
      } catch (error) { notice.textContent = error.message; }
      finally { saving = false; sync(); }
    };
    sync();
    return {name, title, form, set, dirty, isBusy:() => saving, error:text => { notice.textContent = text; }};
  });
  return {history:editors[0].form, uploads:editors[1].form,
    dirtyLabels:() => editors.filter(editor => editor.dirty(true)).map(editor => editor.title),
    isBusy:() => editors.some(editor => editor.isBusy()), async load() {
    try {
      const values = await expectApiJson(await request(route, {cache:'no-store'}), {validate:value => !!value.history && !!value.uploads});
      for (const editor of editors) if (!editor.dirty(true) && !editor.isBusy()) editor.set(values[editor.name]);
    } catch (error) { for (const editor of editors) editor.error(error.message); }
  }};
}
