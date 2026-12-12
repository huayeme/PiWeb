import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { createSyncJsonStore } from '../../core/json-store.mjs';
import { validUserMember } from '../../core/member-identity.mjs';

export function createAccountStore(directory, { onError = null } = {}) {
  const file = path.join(directory, 'account.json');
  const defaults = () => ({ name: t('chat.userName'), avatar: '', hidden: false });
  const normalize = value => ({
    name: typeof value?.name === 'string' && value.name.trim() ? value.name.trim() : t('chat.userName'),
    avatar: typeof value?.avatar === 'string' ? value.avatar : '',
    hidden: value?.hidden === true,
  });
  const store = createSyncJsonStore({
    file,
    fallback: () => null,
    validate: raw => {
      if (raw === null) return defaults();
      const saved = normalize(raw);
      return validUserMember(saved) ? saved : defaults();
    },
    onError,
  });

  return {
    read() {
      return { ...store.read() };
    },
    write(input) {
      const next = {
        name: typeof input?.name === 'string' ? input.name.trim() : '',
        avatar: typeof input?.avatar === 'string' ? input.avatar : '',
        hidden: input?.hidden === true,
      };
      if (!validUserMember(next)) {
        throw Object.assign(new Error(t('config.invalidMember')), { status: 400 });
      }
      store.write(next);
      return next;
    },
    invalidate: store.invalidate,
  };
}
