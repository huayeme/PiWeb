import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';

export function createAppearanceStore(directory) {
  const file = path.join(directory, "appearance.json");
  return {
    read() {
      try {
        const {theme} = JSON.parse(fs.readFileSync(file, 'utf8'));
        return {theme: ["light", "dark", "system"].includes(theme) ? theme : null};
      } catch (error) {
        if (error.code === 'ENOENT') return {theme:null};
        throw error;
      }
    },
    write({theme}) {
      if (!["light", "dark", "system"].includes(theme)) throw new Error(t('appearance.invalidTheme'));
      fs.mkdirSync(directory, {recursive:true});
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify({theme}) + '\n', {mode:0o600});
      fs.renameSync(temporary, file);
      return {theme};
    },
  };
}
