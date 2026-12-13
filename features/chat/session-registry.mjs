import { t } from '../../core/i18n.mjs';
import {createSessionBranches} from './session-branches.mjs';
import {createSessionRoutes} from './session-routes.mjs';
import {createStateQuery} from './state-query.mjs';
import {createTreeQuery} from './tree-query.mjs';
import {createTargetsQuery} from './targets-query.mjs';
import {createSessionModels, configuredModel} from './session-models.mjs';
import { createSessionActions } from './session-actions.mjs';
import {createReplyTiming} from './reply-timing.mjs';
import {createChatTasks} from './chat-tasks.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveRequestSession } from './session-routing.mjs';
import { createSessionEvents } from './session-events.mjs';
import { createSessionCommandOperations } from './session-command-operations.mjs';
import { createSessionAttachments } from './session-attachments.mjs';
import { createSessionLifecycle } from './session-lifecycle.mjs';
import { createPanelBindings, sessionContextOf } from './panel-bindings.mjs';

export function createSessionRegistry({
  // Session lifecycle and storage.
  buildSession, recentUnarchived, getCurrentCwd, loadSession,
  onRecoveryError = () => {}, onReady = () => {}, onTranscriptChanged = () => {}, existingSessionNames = null,
  managers = null, directory = null, attachmentDir = null, canReopen = () => true,
  now = Date.now, idleMs = 10 * 60_000, maxLiveSessions = 20,
  // Read models and external services.
  stateQuery, treeQuery, targetsQuery, commandsQuery, modelsQuery,
  archived: archivedQuery = null, archivedSessions: archivedLookup = null,
  commandModels: {match: commandModelMatch = null} = {}, clients: initialClients = [],
  reloadResources = cwd => invalidate(cwd),
}) {

  if (typeof archivedQuery !== 'function') throw new Error(t('error.missingArchiveCheck'));
  if (typeof commandModelMatch !== 'function') throw new Error(t('error.missingModelMatch'));

  const tasks = createChatTasks();
  const sessionContext = new AsyncLocalStorage();
  const liveSessions = new Map();
  const refreshingSessions = new Map();
  const stoppedExtensions = new WeakSet();
  const disposedSessions = new WeakSet();
  const staleResources = new Set();
  const buildingSessions = new Map();
  let settingsVersion = 0;
  const workspaceSettingsVersions = new Map();
  const settingsVersionFor = cwd => `${settingsVersion}/${workspaceSettingsVersions.get(cwd) || 0}`;
  const sessionSettingsVersions = new WeakMap();
  let selectedSlot = null, idleSelection = null;

  const isCurrent = record => liveSessions.get(record?.session?.sessionId) === record;
  const panels = createPanelBindings({findSession:id => liveSessions.get(id), selected:() => selectedSlot,
    idleSelection:() => idleSelection, isCurrent, now});
  const {records:chatPanels, touch:touchPanel, remember, bind:bindPanel, current:panelSlot, binding:panelBinding, read:readPanelContext} = panels;
  const { subscribe, disconnect, write, broadcast, broadcastWorkspace, sendToPanel, sendFor:emitFor, closeAll, clientCount, connectedPanels } = createSessionEvents({
    initialClients, touchPanel, isCurrent, now, getDefaultCwd: getCurrentCwd,
    panelBinding: panel => chatPanels.get(panel),
  });
  function sendFor(record, payload) {
    if (['done','session','reset','model','thinking'].includes(payload.kind) ||
        (payload.kind === 'event' && ['message_end','agent_end'].includes(payload.event?.type))) {
      onTranscriptChanged(record.session.sessionManager.getSessionFile?.());
    }
    return emitFor(record, payload);
  }

  const lifecycle = createSessionLifecycle({
    liveSessions,
    chatPanels,
    tasks,
    connectedPanels,
    getSelected: () => selectedSlot,
    onEvictSelected: binding => { idleSelection = binding; selectedSlot = null; },
    remember,
    stopExtensions: session => stopExtensions(session, 'quit'),
    dispose: disposeSession,
    canReopen,
    isRefreshing: id => refreshingSessions.has(id),
    onRecoveryError,
    now,
    idleMs,
    maxLiveSessions,
  });
  const { sweepIdle, evictOverflow } = lifecycle;

  function status(id) {
    const record = liveSessions.get(id);
    if (!record) return null;
    return Object.freeze({sessionId:id, streaming:record.streaming,
      navigating:record.treeNavigating, busy:tasks.busy(record), sequence:record.sequence});
  }
  const listStatus = () => Object.freeze([...liveSessions.keys()].map(status));

  function statusByFile(file) {
    const record = [...liveSessions.values()].find(record => record.session.sessionManager.getSessionFile() === file);
    return record ? status(record.session.sessionId) : null;
  }
  async function stopByFile(file) {
    const identity = file && statusByFile(file);
    const record = identity && liveSessions.get(identity.sessionId);
    if (!record || !tasks.busy(record)) return false;
    assertCurrent(record);
    await tasks.stop(record, {compaction:true});
    assertCurrent(record);
    return true;
  }
  function renameLoaded(id, name) {
    const record = liveSessions.get(id);
    if (!record) return false;
    if (disposedSessions.has(record.session)) record.session.sessionManager.appendSessionInfo(name);
    else actions.rename(record, name, {notify:false});
    return true;
  }
  async function selectLoaded(id) {
    if (lifecycle.hasClosure(id)) await lifecycle.getClosure(id);
    const record = liveSessions.get(id);
    if (!record) return false;
    assertCurrent(record);
    switchSession(record.session);
    return true;
  }
  const operationIdentities = new WeakMap();
  function captureOperationIdentity(agent) {
    const record = requireLoaded(agent.sessionId);
    if (record.session !== agent) throw new Error(t('error.sessionInvalid'));
    const identity = Object.freeze({});
    operationIdentities.set(identity, record);
    return identity;
  }
  function requireLoaded(id) {
    const record = typeof id === 'string' ? liveSessions.get(id) : operationIdentities.get(id);
    if (!record) throw new Error(t('error.sessionInvalid'));
    assertCurrent(record);
    return record;
  }
  const configuration = id => actions.snapshot(requireLoaded(id));
  const configure = (id, input) => actions.configure(requireLoaded(id), input);
  function notify(id, event) {
    if (event?.kind !== 'session' || Object.keys(event).length !== 1) throw new Error(t('error.notificationNotAllowed'));
    return sendFor(requireLoaded(id), {kind:'session'});
  }
  const compact = (id, instructions, signal) => actions.compact(requireLoaded(id), instructions, signal);

  const queryState = stateQuery && createStateQuery(stateQuery);
  function readState(input) {
    const record = slot();
    return queryState(record, input);
  }

  const queryTree = treeQuery && createTreeQuery(treeQuery);
  function readTree() {
    return queryTree(slot());
  }

  const queryTargets = targetsQuery && createTargetsQuery(targetsQuery);
  function readTargets() {
    return queryTargets(slot());
  }

  const queryModels = modelsQuery && createSessionModels(modelsQuery);
  async function readModels() {
    const record = slot();
    const available = await queryModels.available(record?.session);
    assertCurrent(record);
    return queryModels.project(record?.session, available);
  }

  const readRequestContext = () => sessionContextOf(slot(), getCurrentCwd());
  const currentSessionId = panel => readPanelContext(panel).sessionId;

  const actions = createSessionActions({
    tasks, assertCurrent, sendFor, archived: id => isArchived(id), match:commandModelMatch,
    discover: record => {
      if (!modelsQuery?.available) throw new Error(t('error.modelUnavailable'));
      return modelsQuery.available(record.session);
    },
  });
  const managementOperations = () => actions.management(slot());

  async function abortRequest() {
    const record = slot();
    await tasks.stop(record, {compaction:true});
  }

  function assertCurrent(record) {
    if (!isCurrent(record)) throw new Error(t('error.sessionInvalid'));
  }
  function isSelected(record) {
    return record === (panelSlot(sessionContext.getStore()?.panel) || selectedSlot);
  }
  const slot = () => sessionContext.getStore()?.slot || selectedSlot;
  const { readCommands, clearCommandCaches, commandOperations } = createSessionCommandOperations({
    slot, assertCurrent, commandsQuery, archivedQuery, getCurrentCwd,
    actions, reloadResources,
  });
  const { openDeliveredFile, uploadInput } = createSessionAttachments({
    slot, findLiveSession: id => liveSessions.get(id), assertCurrent, attachmentDir,
  });

  function compactStreamEvent(event) {
    if (event.type !== 'message_update' || !event.assistantMessageEvent) return event;
    const { message, assistantMessageEvent, ...rest } = event;
    const { partial, ...delta } = assistantMessageEvent;
    return { ...rest, assistantMessageEvent: delta };
  }
  function registerSession(agent) {
    const version = sessionSettingsVersions.get(agent);
    if (version !== undefined && version !== settingsVersionFor(agent.sessionManager.getCwd())) {
      agent.dispose();
      throw new Error(t('error.settingsUpdated'));
    }
    const existing = liveSessions.get(agent.sessionId);
    if (existing?.session === agent) return existing;
    if (existing) {
      staleResources.delete(existing);
      existing.unsubscribe();
      void retireSession(existing.session, 'resume').catch(onRecoveryError);
    }
    const previous = existing || panels.previousFor(agent.sessionId);
    const record = tasks.attach({session:agent, sequence:previous?.sequence || 0, requests:0, lastUsed:now()});
    liveSessions.set(agent.sessionId, record);
    if (selectedSlot?.session.sessionId === agent.sessionId) selectedSlot = record;
    evictOverflow();
    const timing = createReplyTiming(agent.sessionManager, {onError:onRecoveryError});
    const liveToolResults = new Map();
    Object.defineProperty(record, 'liveToolResults', {value:liveToolResults});
    record.unsubscribe = agent.subscribe((event) => {
      if (liveSessions.get(agent.sessionId) !== record) return;
      event = timing.event(event);
      if (["message_start", "message_update"].includes(event.type) && event.message?.role === "assistant") tasks.live(record, event.message);
      if (event.type === "message_end") tasks.live(record, null);
      if (event.type === "message_start" && event.message?.role === "user") return;
      // Parallel tools can finish well before the SDK writes their batch to history.
      if (event.type === 'tool_execution_end' && !event.parentToolCallId) {
        const {toolCallId, result, isError} = event;
        liveToolResults.set(toolCallId, {toolCallId, content:result?.content ?? [], isError});
      } else if (['turn_end','agent_end','agent_start'].includes(event.type)) liveToolResults.clear();
      sendFor(record, { kind: "event", event: compactStreamEvent(event) });
    });
    return record;
  }
  function disposeSession(session) {
    if (disposedSessions.has(session)) return;
    disposedSessions.add(session);
    session.dispose();
  }

  async function retireSession(session, reason) {
    if (disposedSessions.has(session)) return;
    try { await stopExtensions(session, reason); }
    finally { disposeSession(session); }
  }
  async function stopExtensions(session, reason) {
    if (disposedSessions.has(session) || stoppedExtensions.has(session)) return;
    await session.shutdownExtensions?.(reason);
    stoppedExtensions.add(session);
  }
  function beginRequest(record) {
    if (!record.requests) record.requestCompletion = Promise.withResolvers();
    record.requests++;
  }
  function finishRequest(record) {
    if (--record.requests === 0) {
      record.requestCompletion.resolve();
      record.requestCompletion = null;
    }
    record.lastUsed = now();
  }
  async function newSession(manager, cwd = getCurrentCwd(), previous, options) {
    buildingSessions.set(cwd, (buildingSessions.get(cwd) ?? 0) + 1);
    try { return await buildWithCurrentSettings(manager, cwd, previous, options); }
    finally {
      const remaining = buildingSessions.get(cwd) - 1;
      if (remaining) buildingSessions.set(cwd, remaining);
      else buildingSessions.delete(cwd);
    }
  }

  async function buildWithCurrentSettings(manager, cwd, previous, options) {
    for (;;) {
      const version = settingsVersionFor(cwd);
      let agent;
      try { agent = await buildSession(manager, cwd, previous, options); }
      catch (error) {
        if (version !== settingsVersionFor(cwd)) continue;
        throw error;
      }
      if (version !== settingsVersionFor(cwd)) {
        await retireSession(agent, 'reload').catch(onRecoveryError);
        continue;
      }
      sessionSettingsVersions.set(agent, version);
      return agent;
    }
  }

  const openingSessions = new Map();
  async function openLiveSession(manager, cwd) {
    const id = manager.getSessionId();
    if (lifecycle.hasClosure(id)) await lifecycle.getClosure(id);
    if (liveSessions.has(id)) return liveSessions.get(id).session;
    if (!openingSessions.has(id)) {
      const promise = newSession(manager, cwd).then((agent) => {
        registerSession(agent);
        return agent;
      }).finally(() => openingSessions.delete(id));
      openingSessions.set(id, promise);
    }
    return openingSessions.get(id);
  }

  function switchSession(fresh, {branchChanged = false} = {}) {
    const record = registerSession(fresh);
    const context = sessionContext.getStore();
    if (context?.panel) bindPanel(context.panel, record);
    else { selectedSlot = record; idleSelection = null; }
    if (context) {
      if (context.active && context.slot !== record) {
        finishRequest(context.slot);
        beginRequest(record);
      }
      context.slot = record;
    }
    // A replacement branch affects every panel on this session, unlike selecting another session.
    sendFor(record, branchChanged ? {kind:'reset', reason:'branch-changed', sourcePanelId:context?.panel} :
      {kind:'reset', panelId:context?.panel, reason:'panel-switch'});
  }
  async function init() {
    const cwd = getCurrentCwd();
    selectedSlot = (idleSelection?.cwd === cwd && await recoverSession(idleSelection.sessionId, cwd)) || await latestInWorkspace(cwd);
    idleSelection = null;
    onReady(selectedSlot);
  }

  let defaultSessionPromise = null;
  function ensureDefaultSession() {
    if (selectedSlot) return Promise.resolve();
    if (!defaultSessionPromise) defaultSessionPromise = init().finally(() => { defaultSessionPromise = null; });
    return defaultSessionPromise;
  }

  async function recoverSession(id, cwd) {
    try {
      const target = await loadSession(id, cwd);
      return target && (cwd === undefined || target.cwd === cwd) ? registerSession(await openLiveSession(target.manager, target.cwd)) : null;
    } catch (error) { onRecoveryError(error); return null; }
  }
  const openingWorkspaces = new Map();
  function latestInWorkspace(cwd) {
    if (!openingWorkspaces.has(cwd)) {
      const opening = (async () => registerSession(await openLiveSession(await recentUnarchived(cwd), cwd)))()
        .finally(() => openingWorkspaces.delete(cwd));
      openingWorkspaces.set(cwd, opening);
    }
    return openingWorkspaces.get(cwd);
  }
  async function resolve({method, panel, requested, cwd, recover = recoverSession}) {
    if (!panel && !selectedSlot && !requested && (cwd === undefined || cwd === getCurrentCwd())) await ensureDefaultSession();
    for (;;) {
      touchPanel(panel);
      const record = await resolveRequestSession({method, panel, requested, cwd, bound:panel === undefined ? null : panelBinding(panel),
        live:liveSessions, selected:selectedSlot, recover, latest:() => latestInWorkspace(cwd ?? getCurrentCwd())});
      const closing = lifecycle.getClosure(record?.session.sessionId);
      if (!closing) {
        if (!record) return record;
        const manager = record.session.sessionManager;
        const directory = manager.getCwd();
        const id = record.session.sessionId;
        const existingRefresh = refreshingSessions.get(id);
        if (existingRefresh) { await existingRefresh; continue; }
        if (sessionSettingsVersions.get(record.session) === settingsVersionFor(directory) || tasks.busy(record)) return record;
        if (record.requests) {
          if (method === 'GET') return record;
          await record.requestCompletion.promise;
          continue;
        }
        const refresh = Promise.resolve().then(async () => {
          await stopExtensions(record.session, 'reload');
          const agent = await newSession(manager, directory, record.session);
          if (isCurrent(record)) registerSession(agent);
          else return retireSession(agent, 'reload');
        }).finally(() => refreshingSessions.delete(id));
        refreshingSessions.set(id, refresh);
        await refresh;
        continue;
      }
      // Keep the chat selected, but don't start work until its old browser is closed.
      record.lastUsed = now();
      await closing;
    }
  }
  function stopIdleResources() {
    for (const record of staleResources) {
      const { session } = record;
      const id = session.sessionId;
      if (!isCurrent(record) || disposedSessions.has(session)) {
        staleResources.delete(record);
        continue;
      }
      if (record.requests || tasks.busy(record) || refreshingSessions.has(id) || lifecycle.hasClosure(id)) continue;
      staleResources.delete(record);
      const closing = Promise.resolve().then(() => retireSession(session, 'reload')).catch(onRecoveryError)
        .finally(() => refreshingSessions.delete(id));
      refreshingSessions.set(id, closing);
    }
  }

  async function quiesceResources(cwd) {
    invalidate(cwd, {retire:true});
    const ids = [...liveSessions.entries()]
      .filter(([, record]) => cwd === undefined || record.session.sessionManager.getCwd() === cwd)
      .map(([id]) => id);
    await Promise.all(ids.map(id => lifecycle.getClosure(id)));
    stopIdleResources();
    await Promise.all(ids.map(id => refreshingSessions.get(id)));
  }

  function invalidate(cwd, { retire = false } = {}) {
    if (cwd === undefined) settingsVersion++;
    else workspaceSettingsVersions.set(cwd, (workspaceSettingsVersions.get(cwd) || 0) + 1);
    clearCommandCaches();
    if (retire) {
      for (const record of liveSessions.values()) {
        if (cwd === undefined || record.session.sessionManager.getCwd() === cwd) staleResources.add(record);
      }
      stopIdleResources();
    }
  }

  const isArchived = async id => !!(await (archivedLookup || archivedQuery)(id));
  const host = Object.freeze({
    assertLive(record) { assertCurrent(record); },
    isSelected(record) { return isSelected(record); },
    selected: () => slot(),
    publish: switchSession,
  });
  const sessionRoutes = createSessionRoutes({tasks, host, managers, directory,
    create: newSession, archived: isArchived, emit: sendFor});
  const sessionBranches = createSessionBranches({tasks, host, managers, directory,
    create: (manager, cwd) => newSession(manager, cwd), archived: isArchived, existingNames: existingSessionNames});

  async function promptRequest(load, ack) {
    await sessionRoutes.send(slot(), load, sessionContext.getStore()?.panel, ack);
  }

  async function navigateRequest(load) {
    return sessionRoutes.navigate(slot(), load);
  }

  async function forkRequest(load) {
    return sessionBranches.fork(slot(), load);
  }

  const configureRequest = input => actions.configure(slot(), input);

  function deliver(payload) {
    const record = slot();
    if (record && !['auth', 'model'].includes(payload.kind)) return sendFor(record, payload);
    broadcast(payload);
  }

  async function runRequest({method, panel, requested, cwd}, handler) {
    const record = await resolve({method, panel, requested, cwd});
    if (!record) return false;
    const context = {slot:record, panel, active:true};
    beginRequest(record);
    try { await sessionContext.run(context, handler); }
    finally {
      context.active = false;
      finishRequest(context.slot);
      touchPanel(panel);
    }
    return true;
  }

  async function requestArchived() {
    const record = slot();
    return record ? !!(await isArchived(record.session.sessionId)) : false;
  }

  function bindRequestPanel() {
    const context = sessionContext.getStore();
    if (context) bindPanel(context.panel, context.slot, {onlyIfAbsent:true});
  }

  async function shutdown() {
    closeAll();
    await Promise.allSettled(refreshingSessions.values());
    await lifecycle.waitPending();
    const records = [...liveSessions.values()];
    liveSessions.clear();
    staleResources.clear();
    chatPanels.clear();
    selectedSlot = idleSelection = null;
    await Promise.allSettled(records.map(async record => {
      try { record.unsubscribe?.(); } catch {}
      try { await retireSession(record.session, 'quit'); } catch {}
    }));
  }

  function metrics() {
    let busySessions = 0;
    for (const record of liveSessions.values()) if (tasks.busy(record)) busySessions++;
    return {
      liveSessions: liveSessions.size,
      maxLiveSessions,
      busySessions,
      panels: chatPanels.size,
      sseClients: clientCount(),
    };
  }

  function hasActiveRequests(cwd) {
    for (const [id, record] of liveSessions) {
      if (cwd !== undefined && record.session.sessionManager.getCwd() !== cwd) continue;
      if (record.requests || refreshingSessions.has(id)) return true;
    }
    return false;
  }

  return {
    // Queries and commands.
    readState, readTree, readTargets, readRequestContext, readPanelContext, currentSessionId,
    managementOperations, commandOperations, captureOperationIdentity,
    readCommands, clearCommandCaches, readModels, configuration, configure, metrics,
    // Event delivery and attachments.
    subscribe, disconnect, write, broadcast, broadcastWorkspace, sendToPanel, notify, deliver, openDeliveredFile, uploadInput,
    // Session lifecycle.
    assertCurrent, status, statusByFile, renameLoaded, selectLoaded, stopByFile, listStatus, sweepIdle, shutdown, hasActiveRequests,
    hasBusySessions: (providerId, cwd) => (!providerId && (cwd === undefined ? buildingSessions.size > 0 : buildingSessions.has(cwd))) ||
      [...liveSessions.values()].some(record => {
      if (cwd !== undefined && record.session.sessionManager.getCwd() !== cwd) return false;
      if (!tasks.busy(record)) return false;
      const model = configuredModel(record.session);
      // A virtual model can route a request to a different provider.
      return !providerId || !model || model.provider === providerId || model.api === 'pi-virtual';
    }),
    newSession, openLiveSession, switchSession, ensureDefaultSession, resolve, invalidate, stopIdleResources, quiesceResources,
    get selected() { return selectedSlot; },
    // Request-scoped operations.
    abortRequest, compact, promptRequest, navigateRequest, forkRequest, configureRequest,
    runRequest, requestArchived, bindRequestPanel,
  };
}
