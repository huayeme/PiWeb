import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { validUserMember } from '../../core/member-identity.mjs';

export function createAccountStore(directory) {
  const file = path.join(directory, 'account.json');
  const defaults = () => ({ name: t('chat.userName'), avatar: '', hidden: false });
  const normalize = value => ({
    name: typeof value?.name === 'string' && value.name.trim() ? value.name.trim() : t('chat.userName'),
    avatar: typeof value?.avatar === 'string' ? value.avatar : '',
    hidden: value?.hidden === true,
  });
  return {
    read() {
      try {
        const saved = normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
        return validUserMember(saved) ? saved : defaults();
      } catch (error) {
        if (error.code === 'ENOENT') return defaults();
        throw error;
      }
    },
    write(input) {
      const next = {
        name: typeof input?.name === 'string' ? input.name.trim() : '',
        avatar: typeof input?.avatar === 'string' ? input.avatar : '',
        hidden: input?.hidden === true,
      };
      if (!validUserMember(next)) {
        const error = new Error(t('config.invalidMember'));
        error.status = 400;
        throw error;
      }
      fs.mkdirSync(directory, { recursive: true });
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(next) + '\n', { mode: 0o600 });
      fs.renameSync(temporary, file);
      return next;
    },
  };
}
