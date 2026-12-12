import { expectApiJson } from './api-json.js';
import { t } from '../../shared/i18n.js';
import { PiApi } from './api-base.js';
import { PiToast } from './toast.js';
import { PiUI } from './ui-common.js';

export const PiAppearance = (() => {
  function create() {
    const prefersDark = matchMedia('(prefers-color-scheme: dark)');
    const modes = ['light', 'dark', 'system'];
    const labels = { light:t('appearance.light'), dark:t('appearance.dark'), system:t('appearance.system') };
    const styleOptions = [{ value:'bare', text:t('appearance.bare') }, { value:'bubble', text:t('appearance.bubble') }];
    let values = { theme: 'system', style: 'bubble', sidebarCollapsed: false };
    let queue = Promise.resolve();
    const listeners = new Set();
    const themeSeg = PiUI.components.segmented({
      label:t('appearance.theme'), options:modes.map(value => ({ value, text:labels[value] })),
      value:values.theme, onChange:theme => save({ theme }),
    });
    const styleSeg = PiUI.components.segmented({
      label:t('appearance.displayStyle'), options:styleOptions,
      value:values.style, onChange:style => save({ style }),
    });
    styleSeg.id = 'styleSeg';

    function apply() {
      const dark = values.theme === 'system' ? prefersDark.matches : values.theme === 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.documentElement.dataset.style = values.style;
      themeSeg.value = values.theme;
      styleSeg.value = values.style;
      for (const listener of listeners) listener(values.sidebarCollapsed);
    }
    function request(options) {
      queue = queue.then(async () => {
        const response = await PiApi.fetch('/api/appearance', { cache:'no-store', ...options });
        values = await expectApiJson(response, {
          fallback:'appearance.unavailable',
          validate: data => modes.includes(data.theme) && styleOptions.some(option => option.value === data.style)
            && typeof data.sidebarCollapsed === 'boolean',
        });
        apply();
      }).catch(error => {
        if (options) PiToast.show(error.message, { level:'error' });
        apply();
      });
    }
    function save(patch) {
      request({ method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify(patch) });
    }
    apply();
    request();
    window.addEventListener('focus', () => request());
    prefersDark.addEventListener('change', apply);

    function settingsRows() {
      const row = (labelKey, control, aliases) => {
        const label = t(labelKey);
        const {item} = PiUI.components.field(label, { inline:true, control });
        item.dataset.text = [label, ...aliases].join(' ');
        return item;
      };
      return [
        row('appearance.theme', themeSeg, Object.values(labels)),
        row('appearance.chatStyle', styleSeg, styleOptions.map(option => option.text)),
      ];
    }
    return {
      settingsRows,
      saveSidebar: sidebarCollapsed => save({ sidebarCollapsed }),
      onSidebarChange(listener) {
        listeners.add(listener);
        listener(values.sidebarCollapsed);
      },
    };
  }
  return { create };
})();
