import { createJsonStore } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

export function createSessionArchive(file, { onError = null } = {}) {
  const store = createJsonStore({
    file,
    fallback: () => [],
    validate: ids => {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
        throw new Error(t('archive.badRecord'));
      }
      return ids;
    },
    onError,
  });

  return {
    async list() {
      return new Set(await store.read());
    },
    async set(id, archived) {
      await store.update(current => {
        const ids = new Set(current);
        if (archived) ids.add(id);
        else ids.delete(id);
        return [...ids];
      });
    },
    async addAll(ids) {
      if (!ids.length) return;
      await store.update(current => [...new Set([...current, ...ids])]);
    },
    invalidate: store.invalidate,
  };
}
