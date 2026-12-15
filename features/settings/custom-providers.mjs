import fs from 'node:fs';
import { randomUUID, createHmac, randomBytes } from 'node:crypto';
import { t } from '../../core/i18n.mjs';
import { writeJsonFileAtomic } from '../../core/json-store.mjs';

const prefix = 'piweb-custom-';
export const isManagedProvider = id => typeof id === 'string' && /^piweb-custom-[0-9a-f-]{36}$/.test(id);
const apis = new Set(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']);
const inputModalities = new Set(['text', 'image']);
const maxTokenLimit = 100_000_000;
const localKey = 'piweb-local';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit) => typeof value === 'string' && value.trim().length <= limit && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : '';
const positiveInt = value => Number.isSafeInteger(value) && value > 0 && value <= maxTokenLimit ? value : undefined;
const normalizedInput = value => Array.isArray(value) && value.includes('image') ? ['text', 'image'] : ['text'];
const invalid = (field, key = 'custom.invalid', status = 400) => { throw Object.assign(new Error(t(key)), {status, field}); };

function endpoint(value) {
  try {
    const url = new URL(text(value, 2048));
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) return '';
    return url.href.replace(/\/+$/, '');
  } catch { return ''; }
}

export function portableCustomProviders(source, current = undefined) {
  const providers = object(current?.providers) ? {...current.providers} : {};
  if (!object(source?.providers)) return {...current, providers};
  for (const [id, provider] of Object.entries(source.providers)) {
    if (!isManagedProvider(id) || !object(provider) || !apis.has(provider.api)) continue;
    const baseUrl = endpoint(provider.baseUrl);
    if (!baseUrl || !Array.isArray(provider.models)) continue;
    const models = provider.models.filter(object).map(model => ({
      id:text(model.id, 256), name:text(model.name, 100) || undefined,
      input:normalizedInput(model.input), reasoning:model.reasoning === true,
      contextWindow:positiveInt(model.contextWindow), maxTokens:positiveInt(model.maxTokens),
    })).filter(model => model.id);
    const previous = providers[id];
    const key = endpoint(previous?.baseUrl) === baseUrl && previous?.api === provider.api && typeof previous.apiKey === 'string'
      ? previous.apiKey : localKey;
    providers[id] = {name:text(provider.name, 100) || id, api:provider.api, baseUrl, models,
      ...(current === undefined ? {} : {apiKey:key})};
  }
  return {...current, providers};
}

export function createCustomProviders(file) {
  const signatureKey = randomBytes(32);
  const revision = provider => createHmac('sha256', signatureKey).update(JSON.stringify(provider)).digest('hex');
  function read() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return {providers:{}}; throw error; }
    let config;
    try { config = JSON.parse(raw); } catch { invalid(null, 'custom.configUnreadable', 409); }
    if (!object(config) || !object(config.providers)) invalid(null, 'custom.configUnreadable', 409);
    return config;
  }
  function list(config = read()) {
    return Object.entries(config.providers).filter(([id, p]) => isManagedProvider(id) && object(p)).map(([id, p]) => ({
      id, revision:revision(p), name:text(p.name, 100) || id, api:apis.has(p.api) ? p.api : undefined,
      baseUrl:endpoint(p.baseUrl), hasKey:typeof p.apiKey === 'string' && !!p.apiKey && p.apiKey !== localKey,
      models:Array.isArray(p.models) ? p.models.filter(object).map(m => ({
        id:text(m.id, 256), name:text(m.name, 100) || undefined,
        input:normalizedInput(m.input), reasoning:m.reasoning === true,
        ...(positiveInt(m.contextWindow) ? {contextWindow:m.contextWindow} : {}),
        ...(positiveInt(m.maxTokens) ? {maxTokens:m.maxTokens} : {}),
      })) : [],
    }));
  }
  function writeConfig(config) {
    writeJsonFileAtomic(file, config, { mode: 0o600, indent: 2 });
  }
  function save(body) {
    const config = read();
    const id = body.id === undefined ? prefix + randomUUID() : body.id;
    const previous = isManagedProvider(id) && Object.hasOwn(config.providers, id) ? config.providers[id] : null;
    if (body.id !== undefined && !object(previous)) invalid(null, 'custom.missing', 404);
    if (previous && body.revision !== revision(previous)) invalid(null, 'custom.changed', 409);
    const priorModels = Array.isArray(previous?.models) ? previous.models.filter(object) : [];
    const name = text(body.name, 100);
    if (!name) invalid('name');
    if (!apis.has(body.api)) invalid('api');
    const baseUrl = endpoint(body.baseUrl);
    if (!baseUrl) invalid('baseUrl', 'custom.invalidUrl');
    let apiKey = previous?.apiKey || localKey;
    if (body.apiKey !== undefined && body.apiKey !== '') {
      if (typeof body.apiKey !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(body.apiKey)) invalid('apiKey');
      // Web keys are literal. Pi also accepts environment references and command output in native configuration.
      apiKey = body.apiKey.replaceAll('$', () => '$$').replace(/^!/, () => '$!');
    } else if (apiKey !== localKey && (endpoint(previous?.baseUrl) !== baseUrl || previous?.api !== body.api)) {
      invalid('apiKey', 'custom.reenterKey');
    }

    if (!Array.isArray(body.models) || !body.models.length || body.models.length > 100) invalid('models', 'custom.modelCount');
    const ids = new Set();
    const models = body.models.map((model, index) => {
      const modelId = text(model?.id, 256);
      if (!modelId) invalid(`modelId-${index}`);
      if (ids.has(modelId)) invalid(`modelId-${index}`, 'custom.duplicateModel');
      ids.add(modelId);
      const displayName = text(model?.name ?? '', 100);
      if (model?.name && !displayName) invalid(`modelName-${index}`);
      const saved = priorModels.find(m => m.id === modelId);
      const next = {...saved, id:modelId};
      if (displayName) next.name = displayName;
      else delete next.name;
      if (model?.input !== undefined) {
        if (!Array.isArray(model.input) || !model.input.length || !model.input.every(m => typeof m === 'string' && inputModalities.has(m)) || !model.input.includes('text')) {
          invalid(`modelInput-${index}`);
        }
        if (model.input.includes('image')) next.input = ['text', 'image'];
        else delete next.input;
      }
      if (model?.reasoning !== undefined) {
        if (typeof model.reasoning !== 'boolean') invalid(`modelReasoning-${index}`);
        if (model.reasoning) next.reasoning = true;
        else delete next.reasoning;
      }
      for (const [prop, fieldPrefix] of [['contextWindow', 'modelContextWindow'], ['maxTokens', 'modelMaxTokens']]) {
        if (model?.[prop] === undefined) continue;
        if (model[prop] === null || model[prop] === '') { delete next[prop]; continue; }
        const parsed = typeof model[prop] === 'number' ? model[prop]
          : typeof model[prop] === 'string' && /^\d+$/.test(model[prop].trim()) ? Number(model[prop].trim()) : NaN;
        if (!positiveInt(parsed)) invalid(`${fieldPrefix}-${index}`, 'custom.invalidPositiveInt');
        next[prop] = parsed;
      }
      return next;
    });
    config.providers[id] = {...previous, name, api:body.api, baseUrl, apiKey, models};
    writeConfig(config);
    return {providers:list(config), id};
  }
  function remove(body) {
    const config = read();
    const id = body?.id;
    const previous = isManagedProvider(id) && Object.hasOwn(config.providers, id) ? config.providers[id] : null;
    if (!object(previous)) invalid(null, 'custom.missing', 404);
    if (body.revision !== revision(previous)) invalid(null, 'custom.changed', 409);
    delete config.providers[id];
    writeConfig(config);
    return {providers:list(config), deleted:id};
  }
  return {list, save, remove};
}
