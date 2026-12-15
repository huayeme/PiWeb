import {createHash} from 'node:crypto';
import { t } from '../../core/i18n.mjs';
import {readSessionPreferences, validSessionPreferences, writeSessionPreferences} from '../../core/session-preferences.mjs';
import {PiPromptRules} from '../../shared/prompt-rules.js';

const failure = (message, status = 400) => Object.assign(new Error(message), {status});
const roleFields = ['prompt', 'promptEnabled', 'promptAppend'];

function settingsSnapshot(session) {
  const preferences = readSessionPreferences(session.sessionManager);
  const explicit = session.explicitModel;
  const model = session.model?.id && session.model.id !== 'unknown' ? `${session.model.provider}/${session.model.id}` : '';
  const values = {...preferences, model:explicit ? `${explicit.provider}/${explicit.id}` : '', thinking:session.thinkingLevel ?? ''};
  const revision = createHash('sha256').update(JSON.stringify(values)).digest('hex');
  return {sessionId:session.sessionId, values, revision, currentModel:model, thinkingLevels:session.getAvailableThinkingLevels?.() ?? [],
    availableTools:session.getSessionTools?.() ?? [], activeTools:session.getEffectiveToolNames?.() ?? []};
}

export function createSessionActions({tasks, assertCurrent, assertSelected, sendFor, archived, discover, matchModel, reloadSession,
  resolvePrompts = undefined, saveDraft = _record => {}}) {
  const savingPreferences = new WeakSet();

  function begin(record, kind) {
    assertSelected(record);
    try { return tasks.begin(record, kind); }
    catch (error) {
      if (error.code === 'TASK_BUSY') throw failure(t('error.stopReplyFirst'), 409);
      throw error;
    }
  }

  function claim(record, release, kind, locked) {
    assertSelected(record);
    if (locked) throw failure(t('error.archivedReadOnlyUnarchive'), 403);
    tasks.claim(record, release, kind);
  }

  async function changeModel(record, value, check, match) {
    const { session } = record;
    if (value === '') {
      const model = await session.findAutomaticModel();
      check();
      if (!model) return null;
      await session.useAutomaticModel(model);
    } else {
      const models = await discover(session);
      check();
      const model = await match(value, models);
      check();
      if (!model) return null;
      // Once handed to Pi the change belongs to the session, including its notification.
      await session.setModel(model, {persist:false});
    }
    assertCurrent(record);
    sendFor(record, {kind:'model'});
    const selected = session.model;
    return selected?.id && selected.id !== 'unknown' ? {model:selected} : null;
  }

  async function changeThinking(record, value) {
    const {session} = record;
    const levels = [...session.getAvailableThinkingLevels()];
    const level = levels.find(item => item.toLowerCase() === String(value).toLowerCase());
    if (!level) return {invalid:true, levels};
    await session.setThinkingLevel(level, {persist:false});
    assertCurrent(record);
    sendFor(record, {kind:'thinking'});
    return {thinking:session.thinkingLevel};
  }

  async function configure(record, {kind, value, match = matchModel}) {
    const release = begin(record, kind);
    const check = () => {
      assertSelected(record);
      tasks.assertPermit(record, release, kind);
    };
    try {
      claim(record, release, kind, await archived(record.session.sessionId));
      if (kind === 'model') return await changeModel(record, value, check, match);
      return await changeThinking(record, value);
    } finally { release(); }
  }

  function readSettings(record, sessionId, preview = false) {
    assertSelected(record);
    if (record.session.sessionId !== sessionId) throw failure(t('error.sessionChangedRefresh'), 409);
    const snapshot = settingsSnapshot(record.session);
    return preview && resolvePrompts ? {...snapshot, promptPreview:resolvePrompts(record.session.sessionManager.getCwd()).preview} : snapshot;
  }

  async function saveSettings(record, sessionId, input) {
    const {values, revision} = readSettings(record, sessionId);
    if (!input || typeof input !== 'object' || typeof input.revision !== 'string' ||
        !input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) {
      throw failure(t('session.settingsInvalid'));
    }
    const changes = input.changes;
    const updated = {...values, ...changes};
    if (Object.keys(changes).some(key => !Object.hasOwn(values, key)) || !validSessionPreferences(updated) ||
        typeof updated.model !== 'string' || updated.model.length > 1024 || typeof updated.thinking !== 'string' ||
        (updated.model !== values.model && updated.thinking !== values.thinking)) {
      throw failure(t('session.settingsInvalid'));
    }
    if (revision !== input.revision) throw failure(t('session.settingsConflict'), 409);
    if (Object.keys(changes).every(key => roleFields.includes(key))) {
      if (await archived(sessionId)) throw failure(t('error.archivedReadOnlyUnarchive'), 403);
      if (savingPreferences.has(record) || readSettings(record, sessionId).revision !== revision) {
        throw failure(t('session.settingsConflict'), 409);
      }
      if (roleFields.some(key => updated[key] !== values[key])) {
        writeSessionPreferences(record.session.sessionManager, updated);
        saveDraft(record);
      }
      return settingsSnapshot(record.session);
    }
    const kind = 'session-settings';
    const release = begin(record, kind);
    const {session} = record;
    const check = (assert = assertSelected) => {
      assert(record);
      tasks.assertPermit(record, release, kind);
    };
    try {
      claim(record, release, kind, await archived(session.sessionId));
      const current = settingsSnapshot(session);
      if (current.revision !== revision) throw failure(t('session.settingsConflict'), 409);
      updated.tools = updated.toolMode === 'custom' ? [...new Set(updated.tools)].sort() : [];
      const allowedTools = new Set([...values.tools, ...current.availableTools.map(tool => tool.name)]);
      if (updated.tools.some(name => !allowedTools.has(name))) throw failure(t('session.settingsToolUnavailable'));
      const toolsChanged = updated.toolMode !== values.toolMode || JSON.stringify(updated.tools) !== JSON.stringify(values.tools);
      const preferencesChanged = toolsChanged || ['name','avatar', ...roleFields].some(key => updated[key] !== values[key]);
      if (preferencesChanged) savingPreferences.add(record);
      if (updated.model !== values.model) {
        const result = await changeModel(record, updated.model, check,
          (reference, models) => models.find(model => `${model.provider}/${model.id}` === reference));
        if (!result) throw failure(t('error.modelUnavailable'), 404);
      } else if (updated.thinking !== values.thinking) {
        const result = await changeThinking(record, updated.thinking);
        if (result.invalid) throw failure(t('chat.thinkingUnavailable'));
      }
      check(assertCurrent);
      if (preferencesChanged) {
        writeSessionPreferences(session.sessionManager, {...updated, name:updated.name.trim()});
        if (toolsChanged) reloadSession(record);
        sendFor(record, {kind:'reset'});
      }
      return settingsSnapshot(session);
    } finally {
      savingPreferences.delete(record);
      release();
    }
  }

  async function compact(record, sessionId, instructions) {
    assertSelected(record);
    if (sessionId !== record.session.sessionId) throw failure(t('error.sessionChangedRefresh'), 409);
    if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > PiPromptRules.maxLength)) {
      throw failure(t('session.settingsInvalid'));
    }
    const kind = 'compaction';
    const release = tasks.begin(record, kind, true);
    let started = false;
    try {
      const locked = await archived(record.session.sessionId);
      assertSelected(record);
      if (locked) throw failure(t('error.archivedReadOnlyUnarchive'), 403);
      started = true;
      await tasks.compact(record, release, instructions?.trim() || undefined);
      return {ok:true};
    } catch (error) {
      if (tasks.cancelled(record, release) || error.message === 'Compaction cancelled') {
        throw failure(t('session.compactionCancelled'), 409);
      }
      if (error.message === 'Already compacted' || error.message === 'Nothing to compact (session too small)') {
        throw failure(t('session.compactionNothing'));
      }
      throw error;
    } finally {
      release();
      if (started) sendFor(record, {kind:'reset'});
    }
  }

  async function executeExtensionCommand(record, name, args) {
    const release = begin(record, 'extension');
    try {
      claim(record, release, 'extension', await archived(record.session.sessionId));
      const handled = await record.session.executeExtensionCommand?.(name, args);
      if (handled) sendFor(record, {kind:'reset'});
      return handled;
    } finally { release(); }
  }

  return {configure, executeExtensionCommand, readSettings, saveSettings, compact};
}
