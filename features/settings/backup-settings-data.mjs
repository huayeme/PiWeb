import {randomUUID} from 'node:crypto';
import {PiChatRules} from '../../shared/chat-rules.js';
import {PiVoiceRules} from '../../shared/voice-rules.js';
import {advancedFields, validAdvancedValue} from './settings-schema.mjs';
import {portableCustomProviders} from './custom-providers.mjs';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const portableFields = advancedFields.filter(({key, type}) => key !== 'packages' && !['text','list'].includes(type));
const read = (source, keys) => keys.reduce((value, key) => object(value) && Object.hasOwn(value, key) ? value[key] : undefined, source);

function settings(source, current = {}) {
  const result = structuredClone(current);
  function include(keys, valid) {
    const value = read(source, keys);
    if (value === undefined || value === null || !valid(value)) return;
    let target = result;
    for (const key of keys.slice(0, -1)) {
      if (!object(target[key])) target[key] = {};
      target = target[key];
    }
    target[keys.at(-1)] = value;
  }
  for (const spec of portableFields) {
    include(spec.key.split('.'), value => validAdvancedValue(spec, value) &&
      (spec.key !== 'modelThinkingLevels' || Object.values(value).every(level => PiChatRules.thinkingLevels.includes(level))));
  }
  const token = value => typeof value === 'string' && /^[\w./:@+*-]{1,512}$/u.test(value);
  include(['defaultProvider'], token);
  include(['defaultModel'], token);
  include(['defaultThinkingLevel'], value => PiChatRules.thinkingLevels.includes(value));
  include(['defaultTools'], value => Array.isArray(value) && value.every(token));
  include(['images', 'autoResize'], value => typeof value === 'boolean');
  return result;
}

function voice(source, current) {
  let endpoint = '', requiresEndpoint = source.requiresEndpoint === true;
  try {
    const url = new URL(source.endpoint);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
      requiresEndpoint ||= !!url.search;
      url.search = url.hash = '';
      endpoint = url.href;
    }
  } catch {}
  const model = typeof source.model === 'string' ? source.model.slice(0, 4096) : '';
  const account = typeof source.account === 'string' ? source.account.slice(0, 4096) : '';
  const mode = source.mode === 'online' && endpoint && model ? 'online' : 'local';
  const seconds = Number.isInteger(source.seconds) && source.seconds >= 60 && source.seconds <= PiVoiceRules.maximumSeconds
    ? source.seconds : PiVoiceRules.maxSeconds;
  const requiresKey = source.requiresKey === true || !!source.key;
  const preferences = {mode, seconds, endpoint, model, account};
  if (current === undefined) return {...preferences, requiresEndpoint, requiresKey};
  const key = !account && !requiresEndpoint && endpoint && current.endpoint === endpoint && !current.account && typeof current.key === 'string' ? current.key : '';
  return {...preferences, key, revision:randomUUID(), requiresConfiguration:mode === 'online' && (requiresEndpoint || (requiresKey && !account && !key)),
    ...(requiresEndpoint ? {requiresEndpoint:true} : {}), ...(requiresKey && !key ? {requiresKey:true} : {})};
}

/** @type {Map<string, (source: any, current?: any) => object>} */
export const portableBackupFiles = new Map([
  ['agent/settings.json', settings],
  ['agent/models.json', portableCustomProviders],
  ['config/voice-settings.json', voice],
]);
