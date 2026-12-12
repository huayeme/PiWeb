import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadInstanceConfig, saveConfiguredMemoryLimit } from '../../core/instance-config.mjs';

const minMiB = 256, maxMiB = 999999;
const valid = value => Number.isInteger(value) && (value === 0 || (value >= minMiB && value <= maxMiB));
const parse = text => /^(0|[1-9][0-9]{2,5})$/.test(text) && valid(Number(text)) ? Number(text) : null;
const error = (status, code) => Object.assign(new Error(code), { status, code });

export function readActiveMemoryLimit(unitName) {
  if (process.platform !== 'linux') return undefined;
  try {
    const line = readFileSync('/proc/self/cgroup', 'utf8').split('\n').find(entry => entry.startsWith('0::'));
    const group = line?.slice(3);
    if (!group?.endsWith(`/${unitName}/runtime`) || group.split('/').includes('..')) return undefined;
    const limit = readFileSync(join('/sys/fs/cgroup', group, 'memory.max'), 'utf8').trim();
    return limit === 'max' ? '0' : String(Number(limit) / 1024 / 1024);
  } catch {
    return undefined;
  }
}

export function createMemoryLimit(directory, { active } = {}) {
  const activeMiB = parse(active);
  const available = activeMiB !== null;
  const state = () => {
    const { memoryLimitMiB: limitMiB } = loadInstanceConfig(directory);
    return { available, limitMiB, activeMiB, minMiB, maxMiB };
  };
  return {
    state,
    save(limitMiB) {
      if (!available) throw error(409, 'memoryLimitUnavailable');
      if (!valid(limitMiB)) throw error(400, 'memoryLimitInvalid');
      saveConfiguredMemoryLimit(directory, limitMiB);
      return state();
    },
  };
}
