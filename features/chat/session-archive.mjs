import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { t } from '../../core/i18n.mjs';
export function createSessionArchive(file) {
  let queue = Promise.resolve();
  const read = async () => {
    try {
      const ids = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error(t('archive.badRecord'));
      return new Set(ids);
    } catch (error) { if (error.code === 'ENOENT') return new Set(); throw error; }
  };
  return {
    async list() { await queue; return read(); },
    set(id, archived) {
      const task = queue.then(async () => {
        const ids = await read(); archived ? ids.add(id) : ids.delete(id);
        await fs.mkdir(path.dirname(file), { recursive:true });
        const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
        try { await fs.writeFile(temporary, JSON.stringify([...ids]), {mode:0o600}); await fs.rename(temporary,file); }
        finally { await fs.rm(temporary,{force:true}); }
      });
      queue = task.catch(() => {}); return task;
    },
  };
}
