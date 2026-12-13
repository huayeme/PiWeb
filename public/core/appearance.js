import { expectApiJson } from './api-json.js';
import { PiApi } from './api-base.js';

function create() {
  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  let theme = 'system';
  function apply() {
    const dark = theme === 'system' ? prefersDark.matches : theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }
  apply();
  prefersDark.addEventListener('change', apply);
  PiApi.fetch('/api/appearance', { cache:'no-store' })
    .then(response => expectApiJson(response, {fallback:'appearance.unavailable'}))
    .then(saved => {
      theme = saved.theme;
      document.documentElement.dataset.style = saved.style;
      apply();
    }).catch(() => {});
}

export const PiAppearance = { create };
