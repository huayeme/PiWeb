import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';

const themes = new Set(['light', 'dark', 'system']);
const sizes = new Set(['standard', 'large']);
const styles = new Set(['bubble', 'bare']);
const supported = {theme:value => themes.has(value), style:value => styles.has(value),
  textSize:value => sizes.has(value), showVoice:value => typeof value === 'boolean'};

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
      textSize: sizes.has(saved.textSize) ? saved.textSize : 'standard',
      showVoice: saved.showVoice !== false,
    };
  }
  function update(patch) {
    const keys = Object.keys(patch ?? {});
    if (keys.length !== 1 || !Object.hasOwn(supported, keys[0]) || !supported[keys[0]](patch[keys[0]])) {
      throw Object.assign(new Error(t('appearance.invalid')), {status:400});
    }
    const next = {...read(), ...patch};
    writeJsonFileAtomic(file, next, {indent:2});
    return next;
  }
  return Object.freeze({read, update});
}
