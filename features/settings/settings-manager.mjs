import crypto from 'node:crypto';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function read(file) {
  const value = readJsonFile(file, () => ({}));
  if (!isObject(value)) throw new Error(t('settings.error.invalidFile'));
  return value;
}

export function createSettingsManager({ piFile, localFile, pi }) {
  const readLocal = () => read(localFile);
  const writePi = value => writeJsonFileAtomic(piFile, value, {indent:2});

  function viewPreferences() {
    const {showThinking, toolPanelDefault, detectInputDevice} = readLocal();
    return {
      showThinking: showThinking !== false,
      toolPanelDefault: toolPanelDefault === 'expanded' ? 'expanded' : 'collapsed',
      detectInputDevice: detectInputDevice !== false,
    };
  }

  function defaultModel() {
    const {defaultProvider:provider, defaultModel:id} = read(piFile);
    return typeof provider === 'string' && typeof id === 'string' ? {provider, id} : null;
  }

  function saveDefault({defaultProvider, defaultModel}) {
    if (![defaultProvider, defaultModel].every(value => typeof value === 'string' && value.trim())) {
      throw Object.assign(new Error(t('error.modelUnavailable')), {status:400});
    }
    writePi({...read(piFile), defaultProvider, defaultModel});
  }

  function viewTools() {
    const {names, defaults} = pi.builtinTools();
    const {defaultTools} = read(piFile);
    const enabled = new Set(defaultTools === undefined ? defaults : pi.resolveDefaultTools(defaultTools));
    return names.map(name => ({name, enabled:enabled.has(name)}));
  }

  function saveTool(name, enabled) {
    const {names, defaults} = pi.builtinTools();
    if (!names.includes(name) || typeof enabled !== 'boolean') {
      throw Object.assign(new Error(t('resources.invalidTool')), {status:400});
    }
    const config = read(piFile);
    const raw = config.defaultTools;
    const active = raw === undefined ? defaults : pi.resolveDefaultTools(raw);
    if (active.includes(name) === enabled) return false;
    if (raw !== undefined && !Array.isArray(raw)) {
      throw Object.assign(new Error(t('resources.invalidToolConfig')), {status:409});
    }
    const enable = '+' + name, disable = '-' + name;
    const entries = (raw ?? []).filter(entry => entry !== enable && entry !== disable);
    if (raw !== undefined && !raw.some(entry => typeof entry === 'string')) {
      // A modifiers-only list starts from Pi's defaults, even if the previous explicit list was empty.
      entries.push(name);
    }
    entries.push(enabled ? enable : disable);
    writePi({...config, defaultTools:entries});
    return true;
  }

  function deviceId() {
    const values = read(piFile);
    if (values.deviceId) return values.deviceId;
    values.deviceId = crypto.randomUUID();
    try { writePi(values); } catch {}
    return values.deviceId;
  }

  return Object.freeze({readLocal, viewPreferences, defaultModel, saveDefault, viewTools, saveTool, deviceId});
}
