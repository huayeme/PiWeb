import { expectApiJson } from './api-json.js';
import { PiApi } from './api-base.js';

const defaults = {theme:'system', style:'bubble', textSize:'standard', showVoice:true};

function create() {
  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  let values = {...defaults};

  function apply() {
    const {theme, style, textSize, showVoice} = values;
    const root = document.documentElement;
    const dark = theme === 'system' ? prefersDark.matches : theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.style = style;
    root.dataset.textSize = textSize;
    document.getElementById('voice').hidden = !showVoice;
    window.dispatchEvent(new Event('workbenchresize'));
  }

  async function sync(options) {
    const result = await PiApi.fetch('/api/appearance', options);
    const saved = await expectApiJson(result, {fallback:'appearance.unavailable'});
    values = {...defaults, ...saved, style:saved.style === 'bare' ? 'bare' : 'bubble'};
    apply();
    return values;
  }

  apply();
  prefersDark.addEventListener('change', apply);
  let queue = sync({cache:'no-store'}).catch(() => values);
  function save(patch) {
    const write = queue.then(() => sync({
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(patch),
    }));
    queue = write.catch(() => values);
    return write;
  }
  function refresh() {
    const read = queue.then(() => sync({cache:'no-store'}));
    queue = read.catch(() => values);
    return read;
  }
  return Object.freeze({ready:() => queue, save, refresh});
}

export const PiAppearance = {create};
