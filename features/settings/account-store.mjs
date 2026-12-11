import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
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
      const raw = readJsonFile(file, null);
      if (raw === null) return defaults();
      const saved = normalize(raw);
      return validUserMember(saved) ? saved : defaults();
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
      writeJsonFileAtomic(file, next);
      return next;
    },
  };
}
