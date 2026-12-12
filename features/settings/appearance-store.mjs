import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { createSyncJsonStore } from '../../core/json-store.mjs';

const VALID_THEMES = new Set(['light', 'dark', 'system']);

export function createAppearanceStore(directory, { onError = null } = {}) {
  const file = path.join(directory, 'appearance.json');
  const store = createSyncJsonStore({
    file,
    fallback: () => null,
    validate: saved => {
      if (saved === null) return { theme: null };
      const { theme } = saved;
      return { theme: VALID_THEMES.has(theme) ? theme : null };
    },
    onError,
  });

  return {
    read() {
      return { ...store.read() };
    },
    write({ theme }) {
      if (!VALID_THEMES.has(theme)) throw new Error(t('appearance.invalidTheme'));
      store.write({ theme });
      return { theme };
    },
    invalidate: store.invalidate,
  };
}
