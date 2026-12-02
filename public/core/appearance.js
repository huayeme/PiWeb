
(() => {
  function create({icons:ICON}) {
    const $ = selector => document.querySelector(selector);
    const prefersDark = matchMedia("(prefers-color-scheme: dark)");
    const modes = ["light","dark","system"];
    const labels = {light:t('appearance.light'), dark:t('appearance.dark'), system:t('appearance.system')};
    let theme = localStorage.getItem('pi-theme') || 'system';
    if (!modes.includes(theme)) theme = 'system';
    const themeOptions = modes.map(value => ({value,text:labels[value]}));
    const themeSeg = PiUI.components.segmented({label:t('appearance.theme'),options:themeOptions,value:theme,onChange:setTheme});
    function applyTheme() {
      const dark = theme === 'system' ? prefersDark.matches : theme === 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      const button = $("#theme");
      button.innerHTML = theme === 'system' ? ICON.systemTheme : theme === 'dark' ? ICON.moon : ICON.sun;
      button.removeAttribute('aria-pressed');
      button.dataset.themeMode = theme;
      button.title = t('appearance.themeTitle', { current: labels[theme], next: labels[modes[(modes.indexOf(theme) + 1) % modes.length]] });
      button.setAttribute('aria-label', button.title);
      themeSeg.value = theme;
    }

    let themeRevision = 0;
    let saveQueue = Promise.resolve();
    async function themeRequest(options) {
      const response = await PiApi.fetch('/api/appearance', {cache:'no-store', ...options});
      if (!response.ok) throw new Error(t('appearance.unavailable'));
      return response.json();
    }
    themeRequest().then(saved => {
      if (themeRevision || !modes.includes(saved.theme)) return;
      theme = saved.theme;
      localStorage.setItem('pi-theme', theme);
      applyTheme();
    }).catch(() => {});
    applyTheme();
    function setTheme(value) {
      if (value === theme) return;
      theme = value;
      localStorage.setItem('pi-theme', theme);
      themeRevision++;
      applyTheme();
      saveQueue = saveQueue.then(() => themeRequest({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({theme:value})})).catch(() => {});
    }
    $("#theme").onclick = () => setTheme(modes[(modes.indexOf(theme) + 1) % modes.length]);
    prefersDark.addEventListener("change", applyTheme);

    window.addEventListener('storage', event => {
      if (event.storageArea !== localStorage || (event.key !== 'pi-theme' && event.key !== null)) return;
      themeRevision++;
      theme = localStorage.getItem('pi-theme') || 'system';
      if (!modes.includes(theme)) theme = 'system';
      applyTheme();
    });

    let styleMode = localStorage.getItem('pi-style') === 'bare' ? 'bare' : 'bubble';
    const styleSeg = PiUI.components.segmented({
      label:t('appearance.displayStyle'),options:[{value:'bare',text:t('appearance.bare')},{value:'bubble',text:t('appearance.bubble')}],
      value:styleMode,onChange:value=>{
        styleMode=value;localStorage.setItem('pi-style',styleMode);applyStyle();
      }
    });
    styleSeg.id='styleSeg';
    function applyStyle() {
      document.documentElement.dataset.style = styleMode;
      styleSeg.value=styleMode;
    }
    applyStyle();
    window.addEventListener('storage', event => {
      if (event.storageArea !== localStorage || (event.key !== 'pi-style' && event.key !== null)) return;
      styleMode = localStorage.getItem('pi-style') === 'bare' ? 'bare' : 'bubble';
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
    window.PiAppearance.settingsRows = settingsRows;
    return {settingsRows};
  }
  window.PiAppearance = {create};
})();
