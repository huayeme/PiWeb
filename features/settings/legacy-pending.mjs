import { isDeepStrictEqual } from 'node:util';
import { writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

const legacyPendingKeys = [
  'defaultProvider', 'defaultModel', 'defaultThinkingLevel', 'modelThinkingLevels', 'thinkingBudgets',
  'cacheWarming', 'steeringMode', 'followUpMode', 'defaultTools', 'codemode.mode', 'codemode.inlineBudget',
  'compaction.enabled', 'compaction.reserveTokens', 'compaction.keepRecentTokens', 'compaction.modelOverrides',
  'httpIdleTimeoutMs', 'websocketConnectTimeoutMs', 'retry.enabled', 'retry.maxRetries', 'retry.baseDelayMs',
  'retry.maxAgentDelayMs', 'retry.provider.timeoutMs', 'retry.provider.maxRetries', 'retry.provider.maxRetryDelayMs',
  'shellPath', 'shellCommandPrefix', 'npmCommand', 'packages', 'extensions', 'prompts', 'enableSkillCommands',
  'images.autoResize', 'images.blockImages',
];

const defaultModelKeys = ['defaultProvider', 'defaultModel'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function apply(change, key, next) {
  const path = key.split('.');
  const field = path.pop();
  let parent = next;
  for (const segment of path) {
    if (!Object.hasOwn(parent, segment)) {
      if (change.remove === true) return 'already';
      parent[segment] = {};
    }
    if (!isObject(parent[segment])) return 'conflict';
    parent = parent[segment];
  }
  if (change.remove === true) return Object.hasOwn(parent, field) ? 'conflict' : 'already';
  if (Object.hasOwn(parent, field)) return isDeepStrictEqual(parent[field], change.value) ? 'already' : 'conflict';
  parent[field] = change.value;
  return 'changed';
}

export function migrateLegacyPending({piFile, pendingFile, read}) {
  if (!pendingFile) return;
  const pending = read(pendingFile);
  const keys = legacyPendingKeys.filter(key => {
    const change = pending[key];
    return isObject(change) && (change.remove === true || Object.hasOwn(change, 'value'));
  });
  if (!keys.length) return;
  const previous = read(piFile);
  const next = structuredClone(previous);
  const conflicts = [];
  let changed = false;
  const modelKeys = defaultModelKeys.filter(key => keys.includes(key));
  if (modelKeys.length) {
    const proposed = {...next};
    const outcomes = modelKeys.map(key => apply(pending[key], key, proposed));
    const wouldChange = outcomes.includes('changed');
    const fullySpecified = modelKeys.length === defaultModelKeys.length &&
      defaultModelKeys.every(key => typeof proposed[key] === 'string' && proposed[key].trim());
    if (outcomes.includes('conflict') || (wouldChange && !fullySpecified)) conflicts.push(...modelKeys);
    else {
      if (wouldChange) Object.assign(next, proposed);
      changed ||= wouldChange;
      for (const key of modelKeys) delete pending[key];
    }
  }
  for (const key of keys) {
    if (defaultModelKeys.includes(key)) continue;
    const result = apply(pending[key], key, next);
    if (result === 'conflict') conflicts.push(key);
    else delete pending[key];
    changed ||= result === 'changed';
  }
  if (changed) {
    writeJsonFileAtomic(piFile + '.bak-PiWeb', previous, {indent:2});
    if (!isDeepStrictEqual(read(piFile), previous)) throw new Error(t('settings.error.migration'));
    writeJsonFileAtomic(piFile, next, {indent:2});
  }
  // A retry after writing Pi settings recognizes already imported values.
  if (conflicts.length !== keys.length) writeJsonFileAtomic(pendingFile, pending, {indent:2});
  if (conflicts.length) throw new Error(`${t('settings.error.migration')} (${conflicts.join(', ')})`);
}
