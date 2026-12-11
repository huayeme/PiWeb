import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';

export function createAppearanceStore(directory) {
  const file = path.join(directory, "appearance.json");
  return {
    read() {
      const saved = readJsonFile(file, null);
      if (saved === null) return { theme: null };
      const { theme } = saved;
      return { theme: ["light", "dark", "system"].includes(theme) ? theme : null };
    },
    write({ theme }) {
      if (!["light", "dark", "system"].includes(theme)) throw new Error(t('appearance.invalidTheme'));
      writeJsonFileAtomic(file, { theme });
      return { theme };
    },
  };
}
