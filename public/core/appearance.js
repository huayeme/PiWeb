
(() => {
  function create({icons:ICON}) {
    const $ = selector => document.querySelector(selector);
    const prefersDark = matchMedia("(prefers-color-scheme: dark)");
    const modes = ["light","dark","system"];
    const labels = {light:t('appearance.light'), dark:t('appearance.dark'), system:t('appearance.system')};
    let theme = localStorage.getItem('pi-theme') || 'system';
    if (!modes.includes(theme)) theme = 'system';
    function applyTheme() {
      const dark = theme === 'system' ? prefersDark.matches : theme === 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      const button = $("#theme");
      button.innerHTML = theme === 'system' ? ICON.systemTheme : theme === 'dark' ? ICON.moon : ICON.sun;
      button.removeAttribute('aria-pressed');
      button.dataset.themeMode = theme;
      button.title = t('appearance.themeTitle', { current: labels[theme], next: labels[modes[(modes.indexOf(theme) + 1) % modes.length]] });
      button.setAttribute('aria-label', button.title);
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
    $("#theme").onclick = () => {
      theme = modes[(modes.indexOf(theme) + 1) % modes.length];
      localStorage.setItem('pi-theme', theme);
      themeRevision++;
      applyTheme();
      const selected = theme;
      saveQueue = saveQueue.then(() => themeRequest({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({theme:selected})})).catch(() => {});
    };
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

    function section() {
      const wrap = document.createElement('div');
      wrap.id = 'appearanceControls';
      const row = document.createElement('div');
      row.className = 'appearance-row';
      const text = document.createElement('span');
      text.textContent = t('appearance.chatStyle');
      row.append(text, styleSeg);
      wrap.append(row);
      const box = document.createElement('section');
      box.className = 'set-sec appearance-section';
      box.dataset.text = [t('appearance.title'), t('appearance.bare'), t('appearance.bubble'), t('appearance.chatStyle'), 'appearance'].join(' ');
      const head = document.createElement('div');
      head.className = 'set-sec-head';
      const title = document.createElement('span');
      title.className = 'st';
      title.textContent = t('appearance.title');
      head.append(title);
      box.append(head, wrap);
      return box;
    }
    window.PiAppearance.section = section;
    return {section};
  }
  window.PiAppearance = {create};
})();
