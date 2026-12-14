import { t } from '../../core/i18n.mjs';
import { isSessionDraft } from './session-files.mjs';
import { PiChatRules } from '../../shared/chat-rules.js';
import { visibleCustom } from './transcript.mjs';

export function createSessionDirectory({pool, allows, files, draftStore, now, onRecoveryError, onTranscriptChanged}) {
  const dormant = new Map();
  const blankManagers = new WeakSet();
  const openingWorkspaces = new Map();
  const permitted = (cwd, workspace) => allows(cwd) && (workspace === undefined || cwd === workspace);

  function saveManager(manager) {
    if (blankManagers.has(manager)) return;
    try { draftStore?.save(manager); }
    catch (error) { onRecoveryError(error); }
  }

  function retain(record, preserve) {
    const manager = record.session.sessionManager;
    if (blankManagers.has(manager) && !preserve) return;
    if (!preserve && !isSessionDraft(manager)) return;
    dormant.set(record.session.sessionId, {
      manager, cwd:manager.getCwd(), expiresAt:now() + 24 * 60 * 60_000,
      hasCustomOutput:!!record.hasCustomOutput, modified:new Date(record.lastUsed),
    });
    while (dormant.size > 100) dormant.delete(dormant.keys().next().value);
  }

  function prune() {
    for (const [id, draft] of dormant) if (draft.expiresAt <= now()) dormant.delete(id);
  }

  function cachedDraft(id) {
    const draft = dormant.get(id);
    return draft?.expiresAt > now() ? draft : null;
  }

  async function load(id, cwd, preferredFile) {
    const cached = cachedDraft(id);
    if (cached) return permitted(cached.cwd, cwd) ? cached : null;
    const target = await files.find(id, preferredFile);
    if (target) {
      if (!permitted(target.cwd, cwd)) return null;
      const manager = files.open(target);
      if (manager) return {manager, cwd:target.cwd};
    }
    return draftStore?.load(id, cwd);
  }

  async function open(id, cwd, method = 'GET', preferredFile = null) {
    for (;;) {
      const record = await pool.open(id, cwd, () => load(id, cwd, preferredFile));
      if (!record) return null;
      if (await pool.ready(record, method) && pool.isCurrent(record) && permitted(record.session.sessionManager.getCwd(), cwd)) return record;
    }
  }

  async function inspect(id, cwd, read) {
    return pool.withSession(id, cwd, async record => {
      const manager = record?.session.sessionManager ?? (await load(id, cwd))?.manager;
      if (!manager || manager.getSessionId() !== id || !permitted(manager.getCwd(), cwd)) return null;
      return read(manager);
    });
  }

  function readSearchHistory(id, cwd) {
    const record = pool.find(id);
    const manager = record?.session.sessionManager ?? cachedDraft(id)?.manager;
    if (!manager || !permitted(manager.getCwd(), cwd) || pool.isPreparing(id)) return null;
    return {name:manager.getSessionName?.(), entries:manager.getEntries(), active:manager.getBranch()};
  }

  async function create(cwd, select = null, {blank = false, source = null} = {}) {
    if (pool.stopping || !allows(cwd)) return null;
    const manager = files.create(cwd);
    if (blank) blankManagers.add(manager);
    source?.inheritPreferences(manager, {copyModel:true});
    const id = manager.getSessionId();
    const reservation = pool.reserve(id);
    try {
      const record = await pool.open(id, cwd, () => ({manager, cwd}), {reservation});
      return select ? select(record) : record;
    } finally { reservation(); }
  }

  function latest(cwd) {
    if (pool.stopping || !allows(cwd)) return null;
    if (!openingWorkspaces.has(cwd)) {
      const opening = (async () => {
        const excluded = new Set();
        while (!pool.stopping && allows(cwd)) {
          const target = await files.recent(cwd, [...excluded, ...pool.preparingSessionIds()]);
          if (!target) return create(cwd);
          const record = await open(target.id, cwd, 'GET', target.path);
          if (record) return record;
          excluded.add(target.id);
        }
        return null;
      })().finally(() => openingWorkspaces.delete(cwd));
      openingWorkspaces.set(cwd, opening);
    }
    return openingWorkspaces.get(cwd);
  }

  async function rename(id, expectedCwd, input, validate = _record => {}) {
    const name = typeof input === 'string' ? input.trim() : '';
    if (!name || name.length > PiChatRules.sessionNameLength) {
      throw Object.assign(new Error(t('common.nameError', {limit:PiChatRules.sessionNameLength})), {status:400});
    }
    return pool.withSession(id, expectedCwd, async record => {
      const liveManager = record?.session.sessionManager;
      const cached = liveManager ? null : cachedDraft(id);
      const saved = liveManager || cached ? null : await files.find(id);
      const draft = liveManager || cached || saved ? null : draftStore?.find(id);
      const cwd = liveManager?.getCwd() ?? cached?.cwd ?? saved?.cwd ?? draft?.cwd;
      if (!cwd || !allows(cwd)) return false;
      if (cwd !== expectedCwd) throw Object.assign(new Error(t('workspace.wrongTab')), {status:409});
      const manager = liveManager ?? cached?.manager ?? (saved ? files.open(saved) : draftStore?.load(id, cwd)?.manager);
      if (!manager) return false;
      validate(record);
      if (record) record.session.setSessionName(name);
      else manager.appendSessionInfo(name);
      saveManager(manager);
      onTranscriptChanged(manager.getSessionFile?.());
      return true;
    });
  }

  function resume(record) {
    const id = record.session.sessionId;
    const manager = record.session.sessionManager;
    const draft = cachedDraft(id);
    record.hasCustomOutput = (draft?.manager === manager && draft.hasCustomOutput) ||
      (isSessionDraft(manager) && !!manager.getBranch?.().some(entry => entry.type === 'custom_message' &&
        visibleCustom({role:'custom', display:entry.display, content:entry.content})));
    dormant.delete(id);
  }

  function drafts(cwd) {
    const rows = [...(draftStore?.list(cwd) ?? []), ...pool.outputDrafts()];
    for (const [id, draft] of dormant) {
      if (draft.hasCustomOutput && draft.expiresAt > now() && permitted(draft.cwd, cwd)) {
        rows.push({id, cwd:draft.cwd, modified:draft.modified});
      }
    }
    return rows;
  }

  return {
    allows, create, open, inspect, readSearchHistory, latest, rename, retain, prune,
    save: record => saveManager(record.session.sessionManager),
    isBlank:manager => blankManagers.has(manager),
    accept(record) { blankManagers.delete(record.session.sessionManager); },
    resume, drafts, clear:() => dormant.clear(),
  };
}
