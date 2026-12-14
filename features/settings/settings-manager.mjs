import crypto from 'node:crypto';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { readJsonFile, writeJsonFileAtomic, writeTextFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';
import { advancedFields, validAdvancedValue } from './settings-schema.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const viewSwitches = new Set(['showThinking', 'detectInputDevice', 'readParentAgents', 'completionSound', 'expandThinking', 'showMessageTiming']);
const invalidPreference = () => Object.assign(new Error(t('settings.error.invalidPreference')), {status:400});
const settingsError = (key, status = 400, values = undefined) => Object.assign(new Error(t(key, values)), {status});
const advanced = new Map(advancedFields.map(spec => [spec.key, spec]));
const viewDefaults = [...viewSwitches, 'toolPanelDefault'];
const resetGroups = new Map([
  ['model', ['defaultProvider', 'defaultModel', 'defaultThinkingLevel']],
  ['conversation', []],
  ['network', []],
  ['resources', ['defaultTools', 'images.autoResize']],
  ['view', viewDefaults],
]);
for (const {key, group} of advancedFields) resetGroups.get(group).push(key);
resetGroups.set('all', [...resetGroups.values()].flat());
const newChatDefaults = new Set(['defaultProvider', 'defaultModel', 'defaultThinkingLevel']);
const modelKeys = ['defaultProvider', 'defaultModel'];

const getValue = (record, key) => key.split('.').reduce((value, name) => isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined, record);

function trackedValue(record, key) {
  const parts = key.split('.');
  let value = record;
  for (const [index, part] of parts.entries()) {
    if (!isObject(value)) return {invalidParent:parts.slice(0, index).join('.'), original:value};
    if (!Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

function setValue(record, parts, value) {
  const [key, ...rest] = parts;
  if (!rest.length) {
    if (value === null) delete record[key];
    else record[key] = value;
    return;
  }
  if (Object.hasOwn(record, key) && !isObject(record[key])) delete record[key];
  if (value === null && !Object.hasOwn(record, key)) return;
  const child = record[key] ??= {};
  setValue(child, rest, value);
  if (!Object.keys(child).length) delete record[key];
}

function read(file) {
  const value = readJsonFile(file, () => ({}));
  if (!isObject(value)) throw new Error(t('settings.error.invalidFile'));
  return value;
}

export function createSettingsManager({ piFile, localFile, pi, queueFile = undefined,
  canApply = (_turnBoundary = false) => true, onApplied = (_keys) => {}, onPending = (_state) => {} }) {
  const readLocal = () => read(localFile);
  const writePi = value => writeJsonFileAtomic(piFile, value, {indent:2});
  const piKeys = new Set(resetGroups.get('all').filter(key => !viewDefaults.includes(key)));
  let queueFailure = false;
  let lastPending = '';

  function readQueue() {
    const entries = queueFile ? read(queueFile) : {};
    for (const [key, entry] of Object.entries(entries)) {
      if (!piKeys.has(key) || !isObject(entry) || !Object.hasOwn(entry, 'before') || !Object.hasOwn(entry, 'next')) {
        throw settingsError('settings.error.invalidFile', 500);
      }
    }
    return entries;
  }

  const fieldValue = (record, key) => trackedValue(record, key) ?? null;
  const same = isDeepStrictEqual;
  const eligible = (record, key, {before, next}) =>
    same(fieldValue(record, key), before) || same(fieldValue(record, key), next);
  function eligibleKeys(record, queue) {
    const accepted = new Set(Object.keys(queue).filter(key => eligible(record, key, queue[key])));
    if (modelKeys.some(key => Object.hasOwn(queue, key) && !accepted.has(key))) {
      for (const key of modelKeys) accepted.delete(key);
    }
    return accepted;
  }

  function pendingState(record = read(piFile), queue = readQueue()) {
    const entries = Object.entries(queue);
    const accepted = eligibleKeys(record, queue);
    const keys = entries.map(([key]) => key);
    return {keys, conflicts:keys.filter(key => !accepted.has(key)), failed:queueFailure};
  }

  function emitPending(state = pendingState()) {
    const version = JSON.stringify(state);
    if (version !== lastPending) {
      lastPending = version;
      onPending(state);
    }
  }

  function proposedPi(disk = read(piFile), queue = readQueue()) {
    const record = structuredClone(disk);
    for (const key of eligibleKeys(disk, queue)) {
      setValue(record, key.split('.'), queue[key].next);
    }
    return record;
  }

  function originalPi() {
    try { return fs.readFileSync(piFile, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
  }

  function writeBackedUpPi(record, original) {
    if (original !== null) writeTextFileAtomic(piFile + '.bak-PiWeb', original);
    writeTextFileAtomic(piFile, JSON.stringify(record, null, 2) + '\n', {
      beforeReplace() {
        if (originalPi() !== original) throw settingsError('settings.error.conflict', 409);
      },
    });
  }

  function applyPending(turnBoundary = false) {
    if (!queueFile) return;
    const queue = readQueue();
    if (!Object.keys(queue).length) {
      queueFailure = false;
      emitPending({keys:[], conflicts:[], failed:false});
      return;
    }
    if (!canApply(turnBoundary)) { emitPending(pendingState(read(piFile), queue)); return; }
    const original = originalPi();
    const disk = original === null ? {} : JSON.parse(original);
    if (!isObject(disk)) throw settingsError('settings.error.invalidFile', 500);
    const next = proposedPi(disk, queue);
    const applied = [...eligibleKeys(disk, queue)];
    if (applied.length) {
      const remaining = {...queue};
      for (const key of applied) delete remaining[key];
      try {
        if (!same(disk, next)) writeBackedUpPi(next, original);
        onApplied(applied);
        writeJsonFileAtomic(queueFile, remaining, {indent:2});
        queueFailure = false;
      } catch {
        queueFailure = true;
      }
    }
    emitPending();
  }

  function writeSettings(before, next, keys) {
    const piChanged = keys.some(key => fileFor(key) === 'pi');
    const localChanged = keys.some(key => fileFor(key) === 'local');
    if (queueFile && piChanged) {
      const disk = read(piFile);
      const original = readQueue();
      const queue = {...original};
      const current = proposedPi(disk, original);
      const writeKeys = new Set(keys.filter(key => fileFor(key) === 'pi'));
      const changingModel = modelKeys.some(key => writeKeys.has(key));
      const keepModelPair = changingModel && modelKeys.some(key => !same(fieldValue(disk, key), fieldValue(next.pi, key)));
      if (changingModel) for (const key of modelKeys) writeKeys.add(key);
      for (const key of writeKeys) {
        if (!same(fieldValue(current, key), fieldValue(before.pi, key))) {
          throw settingsError('settings.error.conflict', 409);
        }
        const live = fieldValue(disk, key);
        const desired = fieldValue(next.pi, key);
        if (same(live, desired) && !(keepModelPair && modelKeys.includes(key))) delete queue[key];
        else queue[key] = {before:live, next:desired};
      }
      writeJsonFileAtomic(queueFile, queue, {indent:2});
      try {
        if (localChanged) writeJsonFileAtomic(localFile, next.local, {indent:2});
      } catch (error) {
        writeJsonFileAtomic(queueFile, original, {indent:2});
        throw error;
      }
      queueFailure = false;
      applyPending();
      return;
    }

    if (piChanged) {
      const original = originalPi();
      if (!same(original === null ? {} : JSON.parse(original), before.pi)) {
        throw settingsError('settings.error.conflict', 409);
      }
      writeBackedUpPi(next.pi, original);
      if (localChanged) {
        try { writeJsonFileAtomic(localFile, next.local, {indent:2}); }
        catch (error) {
          if (original === null) fs.rmSync(piFile);
          else writeTextFileAtomic(piFile, original);
          throw error;
        }
      }
      onApplied(keys.filter(key => fileFor(key) === 'pi'));
    } else if (localChanged) writeJsonFileAtomic(localFile, next.local, {indent:2});
  }

  function writePiFields(patch) {
    const before = readFiles();
    const next = structuredClone(before);
    for (const [key, value] of Object.entries(patch)) setValue(next.pi, key.split('.'), value);
    const changed = Object.keys(patch).filter(key => !same(fieldValue(before.pi, key), fieldValue(next.pi, key)));
    writeSettings(before, next, changed);
    return changed.length > 0;
  }

  function viewPreferences() {
    const {showThinking, toolPanelDefault, detectInputDevice, readParentAgents, runningSendMode, completionSound,
      expandThinking, showMessageTiming} = readLocal();
    const {defaultThinkingLevel, images} = proposedPi();
    return {
      showThinking: showThinking !== false,
      toolPanelDefault: toolPanelDefault === 'expanded' ? 'expanded' : 'collapsed',
      detectInputDevice: detectInputDevice !== false,
      readParentAgents: readParentAgents !== false,
      runningSendMode:runningSendMode === 'steer' ? 'steer' : 'queue',
      completionSound:completionSound === true,
      expandThinking:expandThinking === true,
      showMessageTiming:showMessageTiming === true,
      defaultThinkingLevel: pi.thinkingLevels().includes(defaultThinkingLevel) ? defaultThinkingLevel : null,
      imageAutoResize: images?.autoResize !== false,
    };
  }

  function savePreferences(patch) {
    const keys = Object.keys(patch ?? {});
    if (keys.length !== 1) throw invalidPreference();
    const [key] = keys, value = patch[key];
    if (key === 'runningSendMode' && ['queue', 'steer'].includes(value)) {
      writeJsonFileAtomic(localFile, {...readLocal(), runningSendMode:value}, {indent:2});
      return false;
    }
    if (viewSwitches.has(key) || key === 'toolPanelDefault') {
      if (key === 'toolPanelDefault' ? !['collapsed', 'expanded'].includes(value) : typeof value !== 'boolean') {
        throw invalidPreference();
      }
      writeJsonFileAtomic(localFile, {...readLocal(), [key]:value}, {indent:2});
      return false;
    }
    if (key === 'defaultThinkingLevel' && (value === null || pi.thinkingLevels().includes(value))) {
      writePiFields({defaultThinkingLevel:value});
      return false;
    }
    if (key === 'imageAutoResize' && typeof value === 'boolean') {
      const config = proposedPi();
      if (config.images !== undefined && !isObject(config.images)) {
        throw Object.assign(new Error(t('settings.error.invalidFile')), {status:409});
      }
      const changed = (config.images?.autoResize !== false) !== value;
      writePiFields({'images.autoResize':value});
      return changed;
    }
    throw invalidPreference();
  }

  function defaultModel() {
    const {defaultProvider:provider, defaultModel:id} = proposedPi();
    return typeof provider === 'string' && typeof id === 'string' ? {provider, id} : null;
  }

  function saveDefault({defaultProvider, defaultModel}) {
    if (!(defaultProvider === null && defaultModel === null) &&
        ![defaultProvider, defaultModel].every(value => typeof value === 'string' && value.trim())) {
      throw Object.assign(new Error(t('error.modelUnavailable')), {status:400});
    }
    writePiFields({defaultProvider, defaultModel});
  }

  function viewTools() {
    const {names, defaults} = pi.builtinTools();
    const {defaultTools} = proposedPi();
    const enabled = new Set(defaultTools === undefined ? defaults : pi.resolveDefaultTools(defaultTools));
    return names.map(name => ({name, enabled:enabled.has(name)}));
  }

  function saveTool(name, enabled) {
    const {names, defaults} = pi.builtinTools();
    if (!names.includes(name) || typeof enabled !== 'boolean') {
      throw Object.assign(new Error(t('resources.invalidTool')), {status:400});
    }
    const config = proposedPi();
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
    return writePiFields({defaultTools:entries});
  }

  function saveToolEntries({base, value}) {
    if (value !== null && (!Array.isArray(value) || value.some(name => typeof name !== 'string' ||
        !name.trim() || name.length > 256))) throw invalidPreference();
    if (!same(fieldValue(proposedPi(), 'defaultTools'), base)) throw settingsError('settings.error.conflict', 409);
    return writePiFields({defaultTools:value});
  }

  const fileFor = key => viewDefaults.includes(key) ? 'local' : 'pi';
  const readFiles = () => ({pi:proposedPi(), local:readLocal()});
  const valuesFor = (files, keys) => Object.fromEntries(keys.map(key => [key, trackedValue(files[fileFor(key)], key) ?? null]));

  function viewAdvanced(files = readFiles()) {
    const defaults = pi.settingsDefaults();
    return {
      fields:advancedFields.map(spec => ({...spec, default:getValue(defaults, spec.key)})),
      values:valuesFor(files, advanced.keys()),
      resetValues:valuesFor(files, resetGroups.get('all')),
      resetGroups:Object.fromEntries(resetGroups),
      pending:pendingState(),
    };
  }

  function projectValues({project, effective}) {
    return Object.fromEntries(advancedFields
      .filter(({key}) => key !== 'cacheWarming' && getValue(project, key) !== undefined)
      .map(({key}) => [key, getValue(effective, key) ?? null]));
  }

  function saveAdvanced(input, assertWritable = (_keys) => {}) {
    if (!isObject(input) || !isObject(input.base)) throw invalidPreference();
    if (Object.hasOwn(input, 'discard')) {
      if (!queueFile || Object.keys(input).length !== 2 || !Array.isArray(input.discard) || !input.discard.length ||
          new Set(input.discard).size !== input.discard.length) throw invalidPreference();
      const queue = readQueue();
      const disk = read(piFile);
      const {conflicts} = pendingState(disk, queue);
      if (input.discard.some(key => !conflicts.includes(key) || !Object.hasOwn(input.base, key) ||
          !same(fieldValue(disk, key), input.base[key]))) throw settingsError('settings.error.conflict', 409);
      if (modelKeys.some(key => input.discard.includes(key)) && modelKeys.some(key =>
        Object.hasOwn(queue, key) && !input.discard.includes(key))) throw invalidPreference();
      for (const key of input.discard) delete queue[key];
      writeJsonFileAtomic(queueFile, queue, {indent:2});
      queueFailure = false;
      emitPending();
      return {ok:true, reloadPi:false, viewChanged:false, ...viewAdvanced()};
    }
    let patch;
    if (Object.hasOwn(input, 'reset')) {
      const keys = resetGroups.get(input.reset);
      if (!keys || Object.keys(input).length !== 2) throw invalidPreference();
      patch = Object.fromEntries(keys.map(key => [key, null]));
    } else {
      if (!isObject(input.patch) || !Object.keys(input.patch).length || Object.keys(input).length !== 2) {
        throw invalidPreference();
      }
      patch = input.patch;
      for (const [key, value] of Object.entries(patch)) {
        const spec = advanced.get(key);
        if (!spec || !validAdvancedValue(spec, value)) throw settingsError('settings.error.invalidField', 400, {key});
      }
      const invalid = pi.validateSettingsValues(patch);
      if (invalid) throw settingsError('settings.error.invalidField', 400, {key:invalid});
    }

    const keys = Object.keys(patch);
    const before = readFiles();
    const current = valuesFor(before, keys);
    if (keys.some(key => !Object.hasOwn(input.base, key) || !isDeepStrictEqual(current[key], input.base[key]))) {
      throw settingsError('settings.error.conflict', 409);
    }
    const next = structuredClone(before);
    for (const [key, value] of Object.entries(patch)) setValue(next[fileFor(key)], key.split('.'), value);
    const changed = keys.filter(key => !isDeepStrictEqual(trackedValue(before[fileFor(key)], key), trackedValue(next[fileFor(key)], key)));
    const reloadPi = changed.some(key => fileFor(key) === 'pi' && !newChatDefaults.has(key));
    if (reloadPi) assertWritable(changed);
    writeSettings(before, next, changed);
    return {ok:true, reloadPi:reloadPi && !queueFile, viewChanged:changed.some(key => fileFor(key) === 'local'), ...viewAdvanced()};
  }

  function deviceId() {
    const values = read(piFile);
    if (values.deviceId) return values.deviceId;
    values.deviceId = crypto.randomUUID();
    try { writePi(values); } catch {}
    return values.deviceId;
  }

  return Object.freeze({
    readLocal, viewPreferences, savePreferences, defaultModel, saveDefault, viewTools, saveTool,
    toolEntries:() => fieldValue(proposedPi(), 'defaultTools'), saveToolEntries, pendingState, applyPending,
    deviceId, viewAdvanced, saveAdvanced, projectValues,
  });
}
