import crypto from 'node:crypto';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function read(file) {
  const value = readJsonFile(file, () => ({}));
  if (!isObject(value)) throw new Error(t('settings.error.invalidFile'));
  return value;
}

export function createSettingsManager({ piFile, localFile }) {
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

  function deviceId() {
    const values = read(piFile);
    if (values.deviceId) return values.deviceId;
    values.deviceId = crypto.randomUUID();
    try { writePi(values); } catch {}
    return values.deviceId;
  }

  return Object.freeze({readLocal, viewPreferences, defaultModel, saveDefault, deviceId});
}
