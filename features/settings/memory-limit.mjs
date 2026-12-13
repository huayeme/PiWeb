import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadInstanceConfig, saveConfiguredMemoryLimit } from '../../core/instance-config.mjs';
import { t } from '../../core/i18n.mjs';

const minMiB = 256, maxMiB = 999999;
const valid = value => Number.isInteger(value) && (value === 0 || (value >= minMiB && value <= maxMiB));
const fail = (key, status, values = undefined) => Object.assign(new Error(t(key, values)), {status});

export function readActiveMemoryLimit(unitName) {
  if (process.platform !== 'linux') return undefined;
  try {
    const group = readFileSync('/proc/self/cgroup', 'utf8').split('\n')
      .find(entry => entry.startsWith('0::'))?.slice(3);
    if (!group?.endsWith('/' + unitName + '/runtime') || group.split('/').includes('..')) return undefined;
    const limit = readFileSync(join('/sys/fs/cgroup', group, 'memory.max'), 'utf8').trim();
    if (limit === 'max') return 0;
    return /^\d+$/.test(limit) ? Number(limit) / 1024 / 1024 : undefined;
  } catch {
    return undefined;
  }
}

export function createMemoryLimit(directory, active) {
  const available = valid(active);
  function state() {
    if (!available) return {available:false};
    const {memoryLimitMiB:limitMiB} = loadInstanceConfig(directory);
    return {available:true, limitMiB, activeMiB:active, minMiB, maxMiB};
  }
  return {
    state,
    save(input) {
      if (!available) throw fail('memoryLimit.unavailable', 409);
      if (!valid(input?.limitMiB) || !valid(input?.base) || Object.keys(input).length !== 2) {
        throw fail('memoryLimit.invalid', 400, {minMiB, maxMiB});
      }
      const {limitMiB} = state();
      if (limitMiB !== input.base) throw fail('settings.error.conflict', 409);
      if (limitMiB !== input.limitMiB) saveConfiguredMemoryLimit(directory, input.limitMiB);
      return {ok:true, ...state()};
    },
  };
}
