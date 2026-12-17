import path from 'node:path';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { branchNameSuffix, t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { workspaceFiles } from '../workspace/workspace-files.mjs';
import { createSlashCommandRunner } from './slash-commands.mjs';
import { fileStatSignature } from '../../core/instance-paths.mjs';

const failure = (key, status) => Object.assign(new Error(t(key)), {status});
const wrongWorkspace = () => failure('workspace.wrongTab', 409);
const missingSession = () => failure('error.sessionMissing', 404);
function sessionTitle(row) {
  const title = (row.name || row.firstMessage || '').replace(/\s+/g, ' ').trim();
  const suffix = row.name && branchNameSuffix.exec(title)?.[0] || '';
  const limit = chatRules.sessionTitleLength;
  if (title.length <= limit) return title || t('session.untitled');
  return title.slice(0, limit - suffix.length).trimEnd().toWellFormed() + suffix;
}
const searchLimit = 6;

/** @import {createSessionRegistry} from './session-registry.mjs' */
/** @import {createSessionIndex} from './session-index.mjs' */
/** @import {createSessionArchive} from './session-archive.mjs' */
/** @import {createWorkspaceService} from '../workspace/workspace-service.mjs' */
/**
 * @param {object} ports
 * @param {ReturnType<typeof createSessionRegistry>['application']} ports.runtime
 * @param {Pick<ReturnType<typeof createSessionIndex>, 'list'|'find'>} ports.sessionIndex
 * @param {ReturnType<typeof createSessionArchive>} ports.sessionArchive
 * @param {ReturnType<typeof createSessionArchive>} ports.sessionStars
 * @param {(row: {id:string, cwd:string, path?:string}, query:string, signal?:AbortSignal) => Promise<{name?:string, firstText:string, match:{snippet:string,entryId:string|null}|null}|null>} ports.searchSession
 * @param {(text:string) => string} ports.searchText
 * @param {Pick<ReturnType<typeof createWorkspaceService>, 'workspaceFor'|'workspaceIdFor'|'directoryForId'|'dirs'|'suggest'|'labels'|'allows'|'unavailableWorkspace'> & Partial<Pick<ReturnType<typeof createWorkspaceService>, 'defaultCwd'|'details'>>} ports.workspaces
 * @param {() => Promise<void>} ports.syncModels
 * @param {() => object[]} [ports.moduleStatus]
 * @param {string} [ports.serverEpoch]
 * @param {ReadonlyArray<unknown>} [ports.log]
 * @param {ReturnType<typeof import('./session-unread.mjs').createSessionUnread>} [ports.unread]
 * @param {() => {policy:string, days:number, protectStarred:boolean, archivedOnly:boolean}} [ports.historyPolicy]
 * @param {(file:string) => void} [ports.markSessionFile]
 */
export function createSessionService({runtime, sessionIndex, sessionArchive, sessionStars, searchSession, searchText, workspaces, syncModels,
  moduleStatus = () => [], serverEpoch = null, log = [], unread, historyPolicy, markSessionFile = _file => {}}) {
  const {allows, workspaceFor, workspaceIdFor, directoryForId, unavailableWorkspace} = workspaces;
  const runCommand = createSlashCommandRunner({commandOperations:runtime.commandOperations, syncModels});
  let catalogWrites = Promise.resolve();
  function writeCatalog(operation) {
    const result = catalogWrites.then(operation);
    catalogWrites = result.catch(() => {});
    return result;
  }

  async function listRows(panel, cwd) {
    const [history, stars, archived] = await Promise.all([sessionIndex.list(cwd), sessionStars.list(), sessionArchive.list()]);
    const allowed = new Set(workspaces.dirs().filter(allows));
    const selected = runtime.currentSessionId(panel);
    const markers = unread?.list() ?? {};
    const rows = new Map();
    function add(row) {
      if (rows.has(row.id) || runtime.isPreparing(row.id) || !allowed.has(row.cwd) ||
          (cwd !== undefined && cwd !== row.cwd)) return;
      rows.set(row.id, row);
    }
    for (const row of history) if (row.messageCount) add(row);
    for (const row of runtime.drafts(cwd)) add({...row, draft:true, messageCount:0});
    const active = runtime.runningSessions();
    for (const row of active) add({...row, draft:true, messageCount:0, modified:new Date()});
    const activeIds = new Set(active.map(row => row.id));
    const sessions = [...rows.values()].sort((a, b) => b.modified - a.modified).map(row => ({
      id:row.id, workspaceId:workspaceIdFor(row.cwd),
      title:sessionTitle(row),
      named:!!row.name,
      archived:archived.has(row.id), starred:stars.has(row.id),
      unread:!!markers[row.id],
      current:row.id === selected, running:activeIds.has(row.id) || !!runtime.status(row.id)?.streaming,
      modified:row.modified.getTime(), messageCount:row.messageCount, draft:!!row.draft,
    }));
    return {sessions, archived, listed:rows};
  }

  async function listDirectories(scope, {archived, offset, limit, query, paginate, draftIds = []}) {
    const cwd = workspaceFor(scope);
    const search = query.trim().slice(0, chatRules.sessionTitleLength).toLocaleLowerCase();
    const single = archived || search !== '' || paginate;
    const catalog = await listRows(scope.panel, single ? cwd : undefined);
    const matches = catalog.sessions
      .filter(session => session.archived === archived && session.title.toLocaleLowerCase().includes(search));
    const byWorkspace = Map.groupBy(matches, session => session.workspaceId);
    const labels = workspaces.labels();
    const dirs = (single ? [cwd] : workspaces.dirs().filter(allows)).map(dir => {
      const id = workspaceIdFor(dir);
      const sessions = byWorkspace.get(id) ?? [];
      const starred = archived ? [] : sessions.filter(session => session.starred);
      const paged = archived ? sessions : sessions.filter(session => !session.starred);
      const end = offset + (dir === cwd ? limit : chatRules.sessionListLimit);
      const localDraftIds = dir === cwd && !archived
        ? draftIds.filter(id => !catalog.archived.has(id) && !catalog.listed.has(id) && !runtime.isPreparing(id)) : [];
      return {
        id, dir, label:labels[dir] || path.basename(dir) || dir, current:dir === cwd,
        ...workspaces.details?.(dir),
        sessions:[...(offset === 0 ? starred : []), ...paged.slice(offset, end)],
        nextOffset:end < paged.length ? end : null,
        localDraftIds,
      };
    });
    const defaultCwd = workspaces.defaultCwd?.();
    return {dirs, current:workspaceIdFor(cwd), defaultWorkspaceId:defaultCwd ? workspaceIdFor(defaultCwd) : null, suggestions:workspaces.suggest()};
  }

  async function savedWorkspace(id, scope) {
    const target = await sessionIndex.find(id);
    if (!target || runtime.isPreparing(id) || !allows(target.cwd)) throw missingSession();
    const cwd = workspaceFor(scope);
    if (target.cwd !== cwd) throw wrongWorkspace();
    return cwd;
  }

  function starSession(scope, id, starred) {
    return writeCatalog(async () => {
      const cwd = await savedWorkspace(id, scope);
      await sessionStars.set(id, starred);
      runtime.broadcastWorkspace(cwd, {kind:'star', starSessionId:id, starred});
      return {ok:true, starred};
    });
  }

  function archiveSession(scope, id, archived) {
    return writeCatalog(async () => {
      const cwd = await savedWorkspace(id, scope);
      if (runtime.status(id)?.busy) throw failure('session.waitBeforeArchive', 409);
      await sessionArchive.set(id, archived);
      runtime.broadcastWorkspace(cwd, {kind:'archive', archiveSessionId:id, archived});
      return {ok:true, archived};
    });
  }

  async function searchSessions(scope, rawQuery, signal) {
    const cwd = workspaceFor(scope);
    const query = searchText(rawQuery.slice(0, 160));
    const titles = [], messages = [];
    if (!query) return {titles, messages};
    signal.throwIfAborted();
    const {sessions, listed} = await listRows(scope.panel, cwd);
    const active = sessions.filter(session => !session.archived);
    for (let offset = 0; offset < active.length && (messages.length < searchLimit || titles.length < searchLimit); offset += searchLimit) {
      signal.throwIfAborted();
      const batch = active.slice(offset, offset + searchLimit);
      const results = await Promise.all(batch.map(session => searchSession(listed.get(session.id), query, signal)));
      for (const [index, result] of results.entries()) {
        if (!result && !batch[index].draft) continue;
        const session = {...batch[index]};
        const row = listed.get(session.id);
        if (titles.length < searchLimit && [session.title, row?.name || row?.firstMessage || '']
          .some(title => searchText(title).includes(query))) titles.push(session);
        if (messages.length < searchLimit && result?.match) messages.push({...session, ...result.match});
      }
    }
    signal.throwIfAborted();
    const archived = await sessionArchive.list();
    if (workspaceFor(scope) !== cwd) throw wrongWorkspace();
    const stillVisible = session => !archived.has(session.id);
    return {titles:titles.filter(stillVisible), messages:messages.filter(stillVisible)};
  }

  function archiveBatch(scope, input, confirm) {
    const keep = Number(input?.keep);
    if (!/^\d+$/.test(String(input?.keep ?? '')) || !Number.isSafeInteger(keep)) {
      throw failure('session.batchInvalid', 400);
    }
    const checkedWorkspace = () => {
      const cwd = workspaceFor(scope);
      if (scope.panel && scope.sessionId && scope.sessionId !== runtime.currentSessionId(scope.panel)) {
        throw failure('error.sessionChangedRefresh', 409);
      }
      return cwd;
    };
    const cwd = checkedWorkspace();
    async function plan() {
      const {sessions} = await listRows(scope.panel, cwd);
      if (checkedWorkspace() !== cwd) throw wrongWorkspace();
      const candidates = sessions.filter(session => !session.archived && !session.draft)
        .slice(keep).filter(session => !session.starred);
      const targets = [], busy = [];
      for (const {id} of candidates) (runtime.isPreparing(id) || runtime.status(id)?.busy ? busy : targets).push(id);
      const revision = createHash('sha256')
        .update(JSON.stringify([workspaceIdFor(cwd), scope.panel ?? null, keep, targets, busy])).digest('hex');
      if (!confirm) return {total:targets.length, skipped:busy.length, revision};
      if (input.revision !== revision) throw failure('session.batchChanged', 409);
      await sessionArchive.addAll(targets);
      for (const id of targets) {
        if (runtime.status(id)) runtime.broadcastWorkspace(cwd, {kind:'archive', archiveSessionId:id, archived:true});
      }
      if (targets.length) runtime.broadcastWorkspace(cwd, {kind:'session'});
      return {ok:true, archived:targets.length, skipped:busy.length};
    }
    return confirm ? writeCatalog(plan) : plan();
  }

  function sweepHistory(now = Date.now()) {
    const policy = historyPolicy?.();
    if (!policy || policy.policy === 'keep') return Promise.resolve();
    return writeCatalog(async () => {
      const [rows, archived, starred] = await Promise.all([sessionIndex.list(), sessionArchive.list(), sessionStars.list()]);
      const cutoff = now - policy.days * 86_400_000;
      const remove = policy.policy === 'delete';
      for (const row of rows) {
        if (!row.path || !row.lastConversationAt || row.lastConversationAt > cutoff || !allows(row.cwd) ||
            (policy.protectStarred && starred.has(row.id)) ||
            (remove ? policy.archivedOnly && !archived.has(row.id) : archived.has(row.id))) continue;
        await runtime.maintainHistory(row.id, row.cwd, remove, async () => {
          if (JSON.stringify(historyPolicy()) !== JSON.stringify(policy)) return false;
          const stat = await fs.lstat(row.path).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
          if (!stat?.isFile() || stat.nlink !== 1 || fileStatSignature(stat) !== row.signature) return false;
          if (remove) {
            await fs.unlink(row.path);
            markSessionFile(row.path);
            await sessionArchive.set(row.id, false);
            await sessionStars.set(row.id, false);
            const marker = unread?.list()[row.id];
            if (marker) unread.clear(row.id, marker);
            runtime.broadcastWorkspace(row.cwd, {kind:'session'});
          } else {
            await sessionArchive.set(row.id, true);
            runtime.broadcastWorkspace(row.cwd, {kind:'archive', archiveSessionId:row.id, archived:true});
          }
          return true;
        });
      }
    });
  }

  async function renameSession(scope, id, value) {
    const cwd = workspaceFor(scope);
    if (!await runtime.renameSession(id, cwd, value)) throw missingSession();
    return {ok:true};
  }

  function selectedWorkspace(cwd) {
    return {ok:true, sessionId:runtime.readRequestContext().sessionId, workspaceId:workspaceIdFor(cwd)};
  }

  function readSessionResult(scope, id, marker) {
    const cwd = workspaceFor(scope);
    if (id !== runtime.currentSessionId(scope.panel) || typeof marker !== 'string') throw wrongWorkspace();
    if (unread?.clear(id, marker)) runtime.broadcastWorkspace(cwd, {kind:'session-read'});
    return {ok:true};
  }

  async function pickWorkspace(scope, workspaceId) {
    const cwd = directoryForId(workspaceId);
    if (!allows(cwd)) throw unavailableWorkspace();
    if ((scope.panel || scope.workspaceId !== null) && cwd !== runtime.readRequestContext().cwd) throw wrongWorkspace();
    if (!await runtime.selectLatest(cwd)) throw unavailableWorkspace();
    return selectedWorkspace(cwd);
  }

  async function selectSession(id) {
    const {cwd} = runtime.readRequestContext();
    if (!allows(cwd) || !await runtime.selectSession(id, cwd)) throw missingSession();
    return {ok:true, id};
  }

  async function startSession(workspaceId, copyFrom = null) {
    const {cwd} = runtime.readRequestContext();
    if (workspaceId != null && directoryForId(workspaceId) !== cwd) throw wrongWorkspace();
    if (copyFrom !== null && copyFrom !== runtime.readRequestContext().sessionId) throw wrongWorkspace();
    if (!allows(cwd) || !await runtime.startSession(cwd, copyFrom)) throw unavailableWorkspace();
    return selectedWorkspace(cwd);
  }

  async function readState(expected, input) {
    if (expected && expected !== runtime.readRequestContext().sessionId) throw failure('error.sessionChangedRefresh', 409);
    return {...await runtime.readState(input), serverEpoch, log:[...log]};
  }

  async function readTree(sessionId, query) {
    return {...await runtime.readTree(sessionId, query), serverEpoch};
  }

  function readTreeMutation(load) {
    return async () => {
      const input = await load();
      if (input?.serverEpoch !== serverEpoch) throw failure('tree.changed', 409);
      return input;
    };
  }

  async function readPanelSelection(panel) {
    const selection = await runtime.readPanelSelection(panel);
    if (!selection.sessionId || !allows(selection.cwd)) return {sessionId:null, workspaceId:null};
    return {
      sessionId:selection.sessionId,
      workspaceId:workspaceIdFor(selection.cwd),
    };
  }

  async function pickModel(id, provider) {
    const result = await runtime.configureRequest({
      kind:'model', value:id,
      match:(modelId, models) => models.find(model => model.id === modelId && (provider === undefined || model.provider === provider)),
    });
    if (!result) throw failure('error.modelUnavailable', 404);
    return {ok:true, model:result.model.id, provider:result.model.provider};
  }

  function openDeliveredFile(scope, id, target) {
    const sessionId = id || runtime.currentSessionId(scope.panel);
    const cwd = scope.workspaceId == null && !scope.panel ? undefined : workspaceFor(scope);
    return runtime.openDeliveredFile({sessionId, target, cwd});
  }

  async function openSessionExport(scope, id, format) {
    if (!id) throw missingSession();
    if (!chatRules.exportFormats.includes(format)) throw failure('session.exportFormat', 400);
    const file = await runtime.openSessionExport(id, workspaceFor(scope), format);
    if (!file) throw missingSession();
    return file;
  }

  function connectEvents(panel, stream) {
    const disconnect = runtime.subscribe(stream, panel);
    const {sessionId, streaming, sequence} = runtime.readPanelContext(panel);
    return Object.freeze({
      disconnect, write:line => runtime.write(stream, line),
      state:{kind:'connection-state', sessionId, value:streaming, serverEpoch, sequence},
      modules:moduleStatus,
    });
  }

  return Object.freeze({
    workspaceFor, listDirectories, searchSessions, starSession, archiveSession, archiveBatch, renameSession, readSessionResult, sweepHistory,
    pickWorkspace, selectSession, startSession, readState, readPanelSelection, readTree,
    navigateTree:load => runtime.navigateTree(readTreeMutation(load)),
    retry:(load, ack) => runtime.retryRequest(readTreeMutation(load), ack),
    pickModel, pickThinking:level => runtime.configureRequest({kind:'thinking', value:level}), runCommand, connectEvents,
    readWorkspaceFiles:query => workspaceFiles(runtime.readRequestContext().cwd, query),
    fork:load => runtime.forkRequest(async () => {
      const input = await load();
      if (input?.viewLeafId != null && input.serverEpoch !== serverEpoch) throw failure('tree.changed', 409);
      return input;
    }), prompt:(load, ack) => runtime.promptRequest(async () => {
      const input = await load();
      if ((input?.branchLeafId != null || input?.editEntryId != null) && input.serverEpoch !== serverEpoch) throw failure('tree.changed', 409);
      return input;
    }, ack), abort:runtime.abortRequest, upload:runtime.uploadInput,
    openDeliveredFile, openSessionExport, readModels:runtime.readModels, readCommands:runtime.readCommands,
    readSessionSettings:runtime.readSessionSettings, saveSessionSettings:runtime.saveSessionSettings, compactSession:runtime.compactSession,
    changeQueue:(scope, sessionId, action = 'resume', requestId = null, runId = null) =>
      runtime.changeQueue(scope.panel, workspaceFor(scope), sessionId, action, requestId, runId),
    runRequest:runtime.runRequest, requestArchived:runtime.requestArchived, bindRequestPanel:runtime.bindRequestPanel,
    turnBoundary(panel, requested) {
      const id = requested || runtime.currentSessionId(panel);
      return !!id && !runtime.status(id)?.busy && !runtime.isPreparing(id);
    },
  });
}
