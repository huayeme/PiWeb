import {readJsonFile, writeJsonFileAtomic} from '../../core/json-store.mjs';
import {t} from '../../core/i18n.mjs';

const defaults = Object.freeze({
  history:{policy:'keep', days:30, protectStarred:true, archivedOnly:true},
  uploads:{days:7, maxGb:10, mode:'select'},
});
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const validDays = value => positiveInteger(value) && Number.isSafeInteger(value * 86_400_000);

export function createMaintenanceSettings(file) {
  function read() {
    const saved = readJsonFile(file, () => ({}));
    return {history:{...defaults.history, ...saved.history}, uploads:{...defaults.uploads, ...saved.uploads}};
  }
  function save(patch) {
    const keys = Object.keys(patch ?? {});
    const name = keys[0], value = patch?.[name];
    const known = defaults[name];
    const valid = keys.length === 1 && Object.hasOwn(defaults, name) && value && !Array.isArray(value) &&
      Object.keys(value).length === Object.keys(known).length && Object.keys(value).every(key => Object.hasOwn(known, key)) &&
      validDays(value.days) && (name === 'history'
        ? ['keep', 'archive', 'delete'].includes(value.policy) && typeof value.protectStarred === 'boolean' && typeof value.archivedOnly === 'boolean'
        : ['select', 'send'].includes(value.mode) && typeof value.maxGb === 'number' && positiveInteger(value.maxGb * 1_000_000_000));
    if (!valid) throw Object.assign(new Error(t('maintenance.invalid')), {status:400});
    const saved = {...read(), [name]:value};
    writeJsonFileAtomic(file, saved, {indent:2});
    return {ok:true, ...saved};
  }
  return {read, save};
}
