import { expectApiJson } from './api-json.js';
import { t } from '../../shared/i18n.js';
import { PiApi } from './api-base.js';
import { PiLocalPrefs } from './local-prefs.js';
import { PiUI } from './ui-common.js';

export const PiAppearance = (() => {
  function create() {
    const prefersDark = matchMedia("(prefers-color-scheme: dark)");
    const modes = ["light","dark","system"];
    const labels = {light:t('appearance.light'), dark:t('appearance.dark'), system:t('appearance.system')};
    let theme = PiLocalPrefs.get('pi-theme', 'system');
    if (!modes.includes(theme)) theme = 'system';
    const themeOptions = modes.map(value => ({value,text:labels[value]}));
    const themeSeg = PiUI.components.segmented({label:t('appearance.theme'),options:themeOptions,value:theme,onChange:setTheme});
    function applyTheme() {
      const dark = theme === 'system' ? prefersDark.matches : theme === 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      themeSeg.value = theme;
    }

    let themeRevision = 0;
    let saveQueue = Promise.resolve();
    async function themeRequest(options) {
      const response = await PiApi.fetch('/api/appearance', {cache:'no-store', ...options});
      return expectApiJson(response, {fallback:'appearance.unavailable', validate:data => data.theme === null || modes.includes(data.theme)});
    }
    themeRequest().then(saved => {
      if (themeRevision || !modes.includes(saved.theme)) return;
      theme = saved.theme;
      PiLocalPrefs.set('pi-theme', theme);
      applyTheme();
    }).catch(() => {});
    applyTheme();
    function setTheme(value) {
      if (value === theme) return;
      theme = value;
      PiLocalPrefs.set('pi-theme', theme);
      themeRevision++;
      applyTheme();
      saveQueue = saveQueue.then(() => themeRequest({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({theme:value})})).catch(() => {});
    }
    prefersDark.addEventListener("change", applyTheme);

    PiLocalPrefs.subscribe('pi-theme', () => {
      themeRevision++;
      theme = PiLocalPrefs.get('pi-theme', 'system');
      if (!modes.includes(theme)) theme = 'system';
      applyTheme();
    });

    let styleMode = PiLocalPrefs.get('pi-style') === 'bare' ? 'bare' : 'bubble';
    const styleSeg = PiUI.components.segmented({
      label:t('appearance.displayStyle'),options:[{value:'bare',text:t('appearance.bare')},{value:'bubble',text:t('appearance.bubble')}],
      value:styleMode,onChange:value=>{
        styleMode=value;PiLocalPrefs.set('pi-style',styleMode);applyStyle();
      }
    });
    styleSeg.id='styleSeg';
    function applyStyle() {
      document.documentElement.dataset.style = styleMode;
      styleSeg.value=styleMode;
    }
    applyStyle();
    PiLocalPrefs.subscribe('pi-style', () => {
      styleMode = PiLocalPrefs.get('pi-style') === 'bare' ? 'bare' : 'bubble';
      applyStyle();
    });

    function settingsRows() {
      const row = (labelKey, control, aliases) => {
        const label = t(labelKey);
        const {item} = PiUI.components.field(label, {inline:true, control});
        item.dataset.text = [label, ...aliases].join(' ');
        return item;
      };
      return [
        row('appearance.theme', themeSeg, Object.values(labels)),
        row('appearance.chatStyle', styleSeg, [t('appearance.bare'), t('appearance.bubble')]),
      ];
    }
    return {settingsRows};
  }
  return {create};
})();
