import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';

export function createChatPreferences({ui, request, status, appearance}) {
  const {field, group, section, select} = ui.components;
  const model = field(t('settings.defaultModel'), {description:t('settings.defaultHint')});
  let version = 0;

  async function refreshModels() {
    const currentVersion = ++version;
    const endpoint = '/api/settings/default-model';
    try {
      const response = await request(endpoint, {cache:'no-store'});
      const {current, models} = await expectApiJson(response, {validate:v => Array.isArray(v.models)});
      if (currentVersion !== version || !model.item.isConnected) return;
      const currentIndex = models.findIndex(m => m.provider === current?.provider && m.id === current?.id);
      const options = models.map(({provider, id, name}, index) => ({
        value:String(index), text:provider + ' / ' + (name || id),
      }));
      if (currentIndex < 0) {
        const text = current ? current.provider + ' / ' + current.id
          : models.length ? t('settings.autoModel') : t('settings.connectFirst');
        options.unshift({value:'-1', text});
      }
      const picker = select({label:t('settings.defaultModel'), options, value:String(currentIndex)});
      if (currentIndex < 0) picker.options[0].disabled = true;
      picker.disabled = !models.length;
      picker.onchange = async () => {
        const choice = models[Number(picker.value)];
        if (!choice || picker.disabled) return;
        picker.disabled = true;
        try {
          const result = await request(endpoint, {
            method:'POST', headers:{'content-type':'application/json'},
            body:JSON.stringify({provider:choice.provider, id:choice.id}),
          });
          await expectApiJson(result, {validate:apiAcknowledged});
          status('notice', t('settings.modelSaved'));
        } catch (error) { status('error', error.message); }
        finally { if (model.item.isConnected) void refreshModels(); }
      };
      model.control.replaceChildren(picker);
    } catch (error) {
      if (currentVersion === version && model.item.isConnected) model.control.textContent = error.message;
    }
  }

  const preferences = section(t('settings.appearance'), {note:t('settings.allDevices')});
  void appearance.ready().then(values => {
    if (!preferences.isConnected) return;
    function control(label, key, options = null) {
      const toggle = !options;
      const input = toggle ? document.createElement('input') : select({
        label, value:values[key], options:options.map(([value,text]) => ({value,text})),
      });
      if (toggle) {
        input.type = 'checkbox';
        input.checked = values[key];
        input.setAttribute('aria-label', label);
      }
      let saved = values[key];
      input.onchange = async () => {
        input.disabled = true;
        try {
          const next = await appearance.save({[key]:toggle ? input.checked : input.value});
          saved = next[key];
        } catch (error) {
          if (toggle) input.checked = saved;
          else input.value = saved;
          status('error', error.message);
        } finally { input.disabled = false; }
      };
      return field(label, {inline:true, control:input}).item;
    }
    preferences.append(group(
      control(t('settings.theme'), 'theme', [
        ['system',t('settings.autoTheme')], ['light',t('settings.light')], ['dark',t('settings.dark')],
      ]),
      control(t('settings.textSize'), 'textSize', [
        ['standard',t('settings.standard')], ['large',t('settings.large')],
      ]),
      control(t('settings.showVoice'), 'showVoice'),
    ));
  });
  return {defaultModel:group(model.item), preferences, refreshModels};
}
