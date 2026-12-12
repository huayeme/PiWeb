import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameSyncWithRetry } from '../../core/json-store.mjs';

// Must match the bounds checked by deploy/start-managed.sh.
const minMiB = 256, maxMiB = 999999;
const valid = value => Number.isInteger(value) && (value === 0 || (value >= minMiB && value <= maxMiB));
const parse = text => /^(0|[1-9][0-9]{2,5})$/.test(text) && valid(Number(text)) ? Number(text) : null;
const error = (status, code) => Object.assign(new Error(code), { status, code });

export function createMemoryLimit(directory, { active = process.env.PIWEB_MEMORY_LIMIT_ACTIVE } = {}) {
  const file = join(directory, 'memory-limit');
  const activeMiB = parse(active);
  const available = activeMiB !== null;
  const state = () => {
    let limitMiB = 0;
    try {
      limitMiB = parse(readFileSync(file, 'utf8').trimEnd());
      if (limitMiB === null) throw new Error('Invalid saved memory limit');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    return { available, limitMiB, activeMiB, minMiB, maxMiB };
  };
  return {
    state,
    save(limitMiB) {
      if (!available) throw error(409, 'memoryLimitUnavailable');
      if (!valid(limitMiB)) throw error(400, 'memoryLimitInvalid');
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const temporary = mkdtempSync(join(directory, '.memory-limit-'));
      try {
        const staged = join(temporary, 'limit');
        writeFileSync(staged, `${limitMiB}\n`, { mode: 0o600, flag: 'wx' });
        renameSyncWithRetry(staged, file);
      } finally { rmSync(temporary, { recursive: true, force: true }); }
      return state();
    },
  };
}
