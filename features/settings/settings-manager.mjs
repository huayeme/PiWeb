import crypto from 'node:crypto';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';
import { migrateLegacyPending } from './legacy-pending.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function read(file) {
  const value = readJsonFile(file, () => ({}));
  if (!isObject(value)) throw new Error(t('settings.error.invalidFile'));
  return value;
}

export function createSettingsManager({ piFile, localFile, pendingFile }) {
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

  const migratePending = () => migrateLegacyPending({piFile, pendingFile, read});

  function saveDefault({defaultProvider, defaultModel}) {
    writePi({...read(piFile), defaultProvider, defaultModel});
  }

  function deviceId() {
    const values = read(piFile);
    if (values.deviceId) return values.deviceId;
    values.deviceId = crypto.randomUUID();
    try { writePi(values); } catch {}
    return values.deviceId;
  }

  return { readLocal, viewPreferences, saveDefault, migratePending, deviceId };
}
