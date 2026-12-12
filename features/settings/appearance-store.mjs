import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';

const themes = new Set(['light', 'dark', 'system']);
const styles = new Set(['bubble', 'bare']);

export function createAppearanceStore(directory) {
  const file = path.join(directory, 'appearance.json');
  function read() {
    const saved = readJsonFile(file, () => ({}));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      throw new Error(t('appearance.unavailable'));
    }
    return {
      theme: themes.has(saved.theme) ? saved.theme : 'system',
      style: styles.has(saved.style) ? saved.style : 'bubble',
      sidebarCollapsed: saved.sidebarCollapsed === true,
    };
  }
  function write(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) {
      throw Object.assign(new Error(t('appearance.invalidPreference')), { status: 400 });
    }
    for (const [key, value] of Object.entries(patch)) {
      const valid = key === 'theme' ? themes.has(value)
        : key === 'style' ? styles.has(value)
        : key === 'sidebarCollapsed' && typeof value === 'boolean';
      if (!valid) throw Object.assign(new Error(t('appearance.invalidPreference')), { status: 400 });
    }
    const next = { ...read(), ...patch };
    writeJsonFileAtomic(file, next, { indent: 2 });
    return next;
  }
  return { read, write };
}
