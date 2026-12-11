import { readJsonFileAsync, writeJsonFileAtomicAsync } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';
export function createSessionArchive(file) {
  let queue = Promise.resolve();
  const read = async () => {
    const ids = await readJsonFileAsync(file, () => []);
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error(t('archive.badRecord'));
    return new Set(ids);
  };
  return {
    async list() { await queue; return read(); },
    set(id, archived) {
      const task = queue.then(async () => {
        const ids = await read(); archived ? ids.add(id) : ids.delete(id);
        await writeJsonFileAtomicAsync(file, [...ids]);
      });
      queue = task.catch(() => {}); return task;
    },
  };
}
