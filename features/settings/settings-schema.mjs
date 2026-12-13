const number = (key, max, type = 'number') => ({key, type, max});
const select = (key, ...options) => ({key, type:'select', options});
const field = (key, type) => ({key, type});

const groups = {
  model: [
    field('modelThinkingLevels', 'json'),
    field('thinkingBudgets', 'json'),
    select('cacheWarming', 'off', 'streaming', 'idle'),
  ],
  conversation: [
    select('steeringMode', 'one-at-a-time', 'all'),
    select('followUpMode', 'one-at-a-time', 'all'),
    field('compaction.enabled', 'switch'),
    number('compaction.reserveTokens', 2000000),
    number('compaction.keepRecentTokens', 2000000),
    field('compaction.modelOverrides', 'json'),
  ],
  network: [
    number('httpIdleTimeoutMs', 86400000, 'timeout'),
    number('websocketConnectTimeoutMs', 86400000, 'timeout'),
    field('retry.enabled', 'switch'),
    number('retry.maxRetries', 100),
    number('retry.baseDelayMs', 600000),
    number('retry.maxAgentDelayMs', 3600000),
    number('retry.provider.timeoutMs', 86400000),
    number('retry.provider.maxRetries', 100),
    number('retry.provider.maxRetryDelayMs', 3600000),
  ],
  resources: [
    select('codemode.mode', 'on', 'only'),
    number('codemode.inlineBudget', 100000),
    field('shellPath', 'text'),
    field('shellCommandPrefix', 'text'),
    field('npmCommand', 'list'),
    field('packages', 'json'),
    field('extensions', 'list'),
    field('skills', 'list'),
    field('prompts', 'list'),
    field('enableSkillCommands', 'switch'),
    field('images.blockImages', 'switch'),
  ],
};

export const advancedFields = Object.entries(groups)
  .flatMap(([group, fields]) => fields.map(spec => ({...spec, group})));

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const modelKeys = value => isRecord(value) && Object.keys(value).every(key => /^[^/\s]+\/\S+$/u.test(key));
const tokenCount = value => Number.isSafeInteger(value) && value >= 0;

function validJson(key, value) {
  if (key === 'packages') return Array.isArray(value) && value.every(item =>
    typeof item === 'string' ? !!item.trim() : isRecord(item) && typeof item.source === 'string' && !!item.source.trim());
  if (key === 'thinkingBudgets') return isRecord(value) && Object.entries(value).every(([level, count]) =>
    ['minimal', 'low', 'medium', 'high'].includes(level) && tokenCount(count));
  if (key === 'compaction.modelOverrides') return modelKeys(value) && Object.values(value).every(override =>
    isRecord(override) && Object.entries(override).every(([option, count]) =>
      ['reserveTokens', 'keepRecentTokens'].includes(option) && tokenCount(count)));
  return modelKeys(value);
}

export function validAdvancedValue(spec, value) {
  if (value === null) return true;
  const integer = () => Number.isSafeInteger(value) && value >= 0 && value <= spec.max;
  switch (spec.type) {
    case 'switch': return typeof value === 'boolean';
    case 'select': return spec.options.includes(value);
    case 'number': return integer();
    case 'timeout': return value === 'disabled' || integer();
    case 'text': return typeof value === 'string';
    case 'list': return Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry.trim());
    default: return validJson(spec.key, value);
  }
}
