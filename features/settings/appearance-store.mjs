import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { readJsonFile } from '../../core/json-store.mjs';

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
    };
  }
  return { read };
}
