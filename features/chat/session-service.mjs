import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { workspaceFiles } from '../workspace/workspace-files.mjs';
import { createSlashCommandRunner } from './slash-commands.mjs';

const failure = (key, status) => Object.assign(new Error(t(key)), {status});
const wrongWorkspace = () => failure('workspace.wrongTab', 409);
const missingSession = () => failure('error.sessionMissing', 404);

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
 * @param {Pick<ReturnType<typeof createWorkspaceService>, 'workspaceFor'|'workspaceIdFor'|'directoryForId'|'dirs'|'suggest'|'labels'|'allows'|'unavailableWorkspace'>} ports.workspaces
 * @param {() => Promise<void>} ports.syncModels
 * @param {() => object[]} [ports.moduleStatus]
 * @param {string} [ports.serverEpoch]
 * @param {ReadonlyArray<unknown>} [ports.log]
 */
export function createSessionService({runtime, sessionIndex, sessionArchive, sessionStars, workspaces, syncModels,
  moduleStatus = () => [], serverEpoch = null, log = []}) {
  const {allows, workspaceFor, workspaceIdFor, directoryForId, unavailableWorkspace} = workspaces;
  const runCommand = createSlashCommandRunner({commandOperations:runtime.commandOperations, syncModels});

  async function listRows(panel, cwd) {
    const [history, stars, archived] = await Promise.all([sessionIndex.list(cwd), sessionStars.list(), sessionArchive.list()]);
    const allowed = new Set(workspaces.dirs().filter(allows));
    const selected = runtime.currentSessionId(panel);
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
      title:(row.name || row.firstMessage || '').replace(/\s+/g, ' ').trim().slice(0, chatRules.sessionTitleLength) || t('session.untitled'),
      archived:archived.has(row.id), starred:stars.has(row.id),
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
        sessions:[...(offset === 0 ? starred : []), ...paged.slice(offset, end)],
        nextOffset:end < paged.length ? end : null,
        localDraftIds,
      };
    });
    return {dirs, current:workspaceIdFor(cwd), suggestions:workspaces.suggest()};
  }

  async function savedWorkspace(id, scope) {
    const target = await sessionIndex.find(id);
    if (!target || runtime.isPreparing(id) || !allows(target.cwd)) throw missingSession();
    const cwd = workspaceFor(scope);
    if (target.cwd !== cwd) throw wrongWorkspace();
    return cwd;
  }

  async function starSession(scope, id, starred) {
    const cwd = await savedWorkspace(id, scope);
    await sessionStars.set(id, starred);
    runtime.broadcastWorkspace(cwd, {kind:'star', starSessionId:id, starred});
    return {ok:true, starred};
  }

  async function archiveSession(scope, id, archived) {
    const cwd = await savedWorkspace(id, scope);
    if (runtime.status(id)?.busy) throw failure('session.waitBeforeArchive', 409);
    await sessionArchive.set(id, archived);
    runtime.broadcastWorkspace(cwd, {kind:'archive', archiveSessionId:id, archived});
    return {ok:true, archived};
  }

  async function renameSession(scope, id, value) {
    const cwd = workspaceFor(scope);
    if (!await runtime.renameSession(id, cwd, value)) throw missingSession();
    return {ok:true};
  }

  function selectedWorkspace(cwd) {
    return {ok:true, sessionId:runtime.readRequestContext().sessionId, workspaceId:workspaceIdFor(cwd)};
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

  async function startSession(workspaceId) {
    const {cwd} = runtime.readRequestContext();
    if (workspaceId != null && directoryForId(workspaceId) !== cwd) throw wrongWorkspace();
    if (!allows(cwd) || !await runtime.startSession(cwd)) throw unavailableWorkspace();
    return selectedWorkspace(cwd);
  }

  async function readState(expected, input) {
    if (expected && expected !== runtime.readRequestContext().sessionId) throw failure('error.sessionChangedRefresh', 409);
    return {...await runtime.readState(input), serverEpoch, log:[...log]};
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
    workspaceFor, listDirectories, starSession, archiveSession, renameSession, pickWorkspace, selectSession, startSession, readState, readPanelSelection,
    pickModel, pickThinking:level => runtime.configureRequest({kind:'thinking', value:level}), runCommand, connectEvents,
    readWorkspaceFiles:query => workspaceFiles(runtime.readRequestContext().cwd, query),
    fork:runtime.forkRequest, prompt:runtime.promptRequest, abort:runtime.abortRequest, upload:runtime.uploadInput,
    openDeliveredFile, readModels:runtime.readModels, readCommands:runtime.readCommands,
    runRequest:runtime.runRequest, requestArchived:runtime.requestArchived, bindRequestPanel:runtime.bindRequestPanel,
  });
}
