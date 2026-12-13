import { t } from '../../core/i18n.mjs';
import {createSessionFork} from './session-fork.mjs';
import {createSessionRoutes} from './session-routes.mjs';
import {createStateQuery} from './state-query.mjs';
import {createTargetsQuery} from './targets-query.mjs';
import {createSessionModels} from './session-models.mjs';
import { createSessionActions } from './session-actions.mjs';
import {createReplyTiming} from './reply-timing.mjs';
import {createChatTasks} from './chat-tasks.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveRequestSession } from './session-routing.mjs';
import { createSessionEvents } from './session-events.mjs';
import { createSessionCommandOperations } from './session-command-operations.mjs';
import { createSessionAttachments } from './session-attachments.mjs';
import { isSessionDraft } from './session-files.mjs';
import { createSessionLifecycle } from './session-lifecycle.mjs';
import { createPanelBindings, sessionContextOf } from './panel-bindings.mjs';

export function createSessionRegistry({
  buildSession, recentUnarchived, getCurrentCwd, loadSession,
  onRecoveryError = () => {}, onReady = () => {}, onTranscriptChanged = () => {}, existingSessionNames = null,
  managers = null, directory = null, attachmentDir = null, draftStore = null, canReopen = () => true,
  serverEpoch = null, now = Date.now, idleMs = 10 * 60_000, maxLiveSessions = 20,
  stateQuery, targetsQuery, commandsQuery, modelsQuery,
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
  const extensionShutdowns = new WeakMap();
  const disposedSessions = new WeakSet();
  const staleResources = new Set();
  const drafts = new Map();
  const openingSessions = new Map();
  const panelMutations = new Map();
  const preparingForks = new Set();
  let stopping = false, shutdownPromise = null;
  const buildingSessions = new Map();
  let settingsVersion = 0;
  const workspaceSettingsVersions = new Map();
  const settingsVersionFor = cwd => `${settingsVersion}/${workspaceSettingsVersions.get(cwd) || 0}`;
  const sessionSettingsVersions = new WeakMap();
  let selectedSlot = null, idleSelection = null;

  const isCurrent = record => !!record && record.phase === 'active' && liveSessions.get(record.session.sessionId) === record;
  const panels = createPanelBindings({findSession:id => liveSessions.get(id), selected:() => selectedSlot,
    idleSelection:() => idleSelection, isCurrent, now});
  const {records:chatPanels, touch:touchPanel, remember, bind:bindPanel, current:panelSlot, binding:panelBinding, read:readPanelContext} = panels;
  const { subscribe, disconnect, write, broadcast, broadcastWorkspace, sendToPanel, sendFor:emitFor, closeAll, clientCount, connectedPanels, currentSequence } = createSessionEvents({
    initialClients, touchPanel, isCurrent, now, serverEpoch, getDefaultCwd: getCurrentCwd,
    panelBinding: panel => chatPanels.get(panel),
  });
  function sendFor(record, payload) {
    if (['reset', 'model', 'thinking', 'session'].includes(payload.kind)) saveDraft(record);
    if (['done','session','reset','model','thinking','user'].includes(payload.kind) ||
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
    onRetire: rememberDraft,
    canReopen,
    canReleaseViewed:record => {
      const manager = record.session.sessionManager;
      return typeof manager.getSessionFile === 'function' && typeof manager.getEntries === 'function' && isSessionDraft(manager);
    },
    isRefreshing: id => refreshingSessions.has(id),
    onRecoveryError,
    now,
    idleMs,
    maxLiveSessions,
  });
  const { evictOverflow } = lifecycle;

  function status(id) {
    const record = liveSessions.get(id);
    if (!record) return null;
    return Object.freeze({sessionId:id, streaming:record.streaming, busy:tasks.busy(record), sequence:record.sequence});
  }
  function runningSessions() {
    return [...liveSessions.values()].filter(record => record.streaming)
      .map(record => ({id:record.session.sessionId, cwd:record.session.sessionManager.getCwd()}));
  }

  async function renameLoaded(id, name) {
    while (transitionFor(id)) await transitionFor(id);
    const record = liveSessions.get(id);
    if (!record) return false;
    actions.rename(record, name, {notify:false});
    return true;
  }
  async function selectLoaded(id) {
    await transitionFor(id);
    const record = liveSessions.get(id);
    if (!record || transitionFor(id)) return false;
    assertCurrent(record);
    switchSession(record.session);
    return true;
  }
  const queryState = stateQuery && createStateQuery({...stateQuery, promptSnapshot: record => sessionRoutes.snapshot(record)});
  function readState(input) {
    const record = slot();
    return queryState(record, input);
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
    tasks, assertCurrent, sendFor, archived: id => isArchived(id), matchModel:commandModelMatch,
    discover: session => {
      if (!modelsQuery?.available) throw new Error(t('error.modelUnavailable'));
      return modelsQuery.available(session);
    },
  });

  async function abortRequest() {
    const record = slot();
    await tasks.stop(record);
  }

  function assertCurrent(record) {
    if (stopping || !isCurrent(record)) throw new Error(t('error.sessionInvalid'));
  }
  function isSelected(record) {
    return record === (panelSlot(sessionContext.getStore()?.panel) || selectedSlot);
  }
  const slot = () => sessionContext.getStore()?.slot || selectedSlot;
  const { readCommands, commandOperations } = createSessionCommandOperations({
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
    if (stopping || (version !== undefined && version !== settingsVersionFor(agent.sessionManager.getCwd()))) {
      void retireSession(agent, stopping ? 'quit' : 'reload').catch(onRecoveryError);
      throw new Error(t('error.settingsUpdated'));
    }
    if (disposedSessions.has(agent) || extensionShutdowns.has(agent)) throw new Error(t('error.sessionInvalid'));
    const existing = liveSessions.get(agent.sessionId);
    if (existing?.session === agent) return existing;
    if (existing) {
      void retireSession(agent, 'quit').catch(onRecoveryError);
      throw new Error(t('error.sessionInvalid'));
    }
    const record = tasks.attach({session:agent, phase:'active', sequence:currentSequence(), requests:0, lastUsed:now()});
    const timing = createReplyTiming(agent.sessionManager, {onError:onRecoveryError});
    const liveToolResults = new Map();
    Object.defineProperty(record, 'liveToolResults', {value:liveToolResults});
    const onEvent = event => {
      if (!isCurrent(record)) return;
      event = timing.event(event);
      if (tasks.agentEvent(record, event)) sendFor(record, {kind:'streaming', value:record.streaming});
      if (["message_start", "message_update"].includes(event.type) && event.message?.role === "assistant") tasks.live(record, event.message);
      if (event.type === "message_end") tasks.live(record, null);
      if (event.type === 'web_user_persisted') {
        try { sessionRoutes.userPersisted(record, event.entry); } catch (error) { onRecoveryError(error); }
        return;
      }
      if (event.type === 'tool_execution_end' && !event.parentToolCallId) {
        const {toolCallId, result, isError} = event;
        liveToolResults.set(toolCallId, {toolCallId, content:result?.content ?? [], isError});
      } else if (['turn_end','agent_end','agent_start'].includes(event.type)) liveToolResults.clear();
      sendFor(record, { kind: "event", event: compactStreamEvent(event) });
    };
    try { record.unsubscribe = agent.subscribe(onEvent); }
    catch (error) {
      void retireSession(agent, 'quit').catch(onRecoveryError);
      throw error;
    }
    liveSessions.set(agent.sessionId, record);
    drafts.delete(agent.sessionId);
    if (idleSelection?.sessionId === agent.sessionId) {
      selectedSlot = record;
      idleSelection = null;
    }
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
  function stopExtensions(session, reason) {
    if (disposedSessions.has(session)) return;
    if (!extensionShutdowns.has(session)) {
      extensionShutdowns.set(session, Promise.resolve().then(() => session.shutdownExtensions?.(reason)));
    }
    return extensionShutdowns.get(session);
  }

  function saveDraft(record) {
    try { draftStore?.save(record.session.sessionManager); }
    catch (error) { onRecoveryError(error); }
  }

  function rememberDraft(record, {preserve = false} = {}) {
    const manager = record.session.sessionManager;
    if (!preserve && !isSessionDraft(manager)) return;
    drafts.set(record.session.sessionId, {manager, cwd:manager.getCwd(), expiresAt:now() + 24 * 60 * 60_000});
    while (drafts.size > Math.max(100, maxLiveSessions)) drafts.delete(drafts.keys().next().value);
  }

  function sweepIdle() {
    for (const [id, draft] of drafts) if (draft.expiresAt <= now()) drafts.delete(id);
    return lifecycle.sweepIdle();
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
  async function newSession(manager, cwd = getCurrentCwd()) {
    if (stopping) throw new Error(t('error.sessionInvalid'));
    buildingSessions.set(cwd, (buildingSessions.get(cwd) ?? 0) + 1);
    try { return await buildWithCurrentSettings(manager, cwd); }
    finally {
      const remaining = buildingSessions.get(cwd) - 1;
      if (remaining) buildingSessions.set(cwd, remaining);
      else buildingSessions.delete(cwd);
    }
  }

  async function buildWithCurrentSettings(manager, cwd) {
    for (;;) {
      const version = settingsVersionFor(cwd);
      let agent;
      try { agent = await buildSession(manager, cwd); }
      catch (error) {
        if (version !== settingsVersionFor(cwd)) continue;
        throw error;
      }
      if (version !== settingsVersionFor(cwd)) {
        await retireSession(agent, 'reload').catch(onRecoveryError);
        continue;
      }
      if (stopping) {
        await retireSession(agent, 'quit').catch(onRecoveryError);
        throw new Error(t('error.sessionInvalid'));
      }
      sessionSettingsVersions.set(agent, version);
      return agent;
    }
  }

  const transitionFor = id => lifecycle.getClosure(id) || refreshingSessions.get(id) || openingSessions.get(id);

  async function openLiveSession(manager, cwd) {
    const id = manager.getSessionId();
    if (preparingForks.has(id)) throw new Error(t('error.sessionInvalid'));
    if (manager.getCwd?.() !== undefined && manager.getCwd() !== cwd) throw new Error(t('workspace.wrongTab'));
    for (;;) {
      const pending = transitionFor(id);
      if (pending) { await pending; continue; }
      const existing = liveSessions.get(id);
      if (existing) {
        if (existing.session.sessionManager.getCwd() !== cwd) throw new Error(t('workspace.wrongTab'));
        return existing.session;
      }
      const promise = newSession(manager, cwd).then(agent => {
        registerSession(agent);
        return agent;
      }).finally(() => openingSessions.delete(id));
      openingSessions.set(id, promise);
      return promise;
    }
  }

  function switchSession(fresh) {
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
    sendFor(record, {kind:'reset', panelId:context?.panel, reason:'panel-switch'});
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
    if (preparingForks.has(id)) return null;
    try {
      const draft = drafts.get(id);
      const saved = draft && draft.expiresAt > now() && (cwd === undefined || draft.cwd === cwd) ? draft : null;
      const target = saved || await loadSession(id, cwd) || draftStore?.load(id, cwd);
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
    if (!panel && !selectedSlot && !requested && (cwd === undefined || cwd === getCurrentCwd())) {
      await transitionFor(idleSelection?.sessionId);
      await ensureDefaultSession();
    }
    for (;;) {
      touchPanel(panel);
      const bound = panelBinding(panel);
      const idHint = (method === 'GET' ? bound?.sessionId || requested : requested || bound?.sessionId);
      const transition = transitionFor(idHint);
      if (transition) { await transition; continue; }
      const record = await resolveRequestSession({method, panel, requested, cwd, bound:panel === undefined ? null : panelBinding(panel),
        live:liveSessions, selected:selectedSlot, recover, latest:() => latestInWorkspace(cwd ?? getCurrentCwd())});
      if (!record) return record;
      const id = record.session.sessionId;
      const pending = transitionFor(id);
      if (pending) { await pending; continue; }
      if (!isCurrent(record)) continue;
      const directory = record.session.sessionManager.getCwd();
      if (sessionSettingsVersions.get(record.session) === settingsVersionFor(directory) || tasks.busy(record)) return record;
      if (record.requests) {
        if (method === 'GET') return record;
        await record.requestCompletion.promise;
        continue;
      }
      await refresh(record);
    }
  }

  function refresh(record, {rebuild = true} = {}) {
    const {session} = record;
    const id = session.sessionId;
    const manager = session.sessionManager;
    const operation = Promise.resolve().then(async () => {
      if (!lifecycle.detach(id, record)) return;
      rememberDraft(record);
      try { await retireSession(session, 'reload'); }
      catch (error) { onRecoveryError(error); }
      finally { record.phase = 'closed'; }
      if (rebuild && !stopping) {
        rememberDraft(record, {preserve:true});
        registerSession(await newSession(manager, manager.getCwd()));
      }
    }).finally(() => refreshingSessions.delete(id));
    refreshingSessions.set(id, Object.assign(operation, {cwd:manager.getCwd()}));
    return operation;
  }

  function stopIdleResources() {
    for (const record of staleResources) {
      const {session} = record;
      if (!isCurrent(record)) { staleResources.delete(record); continue; }
      if (record.requests || tasks.busy(record) || transitionFor(session.sessionId)) continue;
      staleResources.delete(record);
      // Retain a manager for sessions whose leaf can only be represented in memory.
      void refresh(record, {rebuild: !canReopen(session.sessionManager, session)}).catch(onRecoveryError);
    }
  }

  function invalidate(cwd, { retire = false } = {}) {
    if (cwd === undefined) settingsVersion++;
    else workspaceSettingsVersions.set(cwd, (workspaceSettingsVersions.get(cwd) || 0) + 1);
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
    publish: switchSession,
    reserve(id) {
      if (!id || preparingForks.has(id) || liveSessions.has(id) || transitionFor(id)) throw new Error(t('error.sessionInvalid'));
      preparingForks.add(id);
      return () => preparingForks.delete(id);
    },
    isPublished:id => liveSessions.has(id),
  });
  const sessionRoutes = createSessionRoutes({
    tasks, host, archived:isArchived, emit:sendFor, onError:onRecoveryError, onChanged:saveDraft,
    rememberFailure:record => isSessionDraft(record.session.sessionManager),
  });
  const sessionFork = createSessionFork({tasks, host, managers, directory,
    create:newSession, archived:isArchived, existingNames:existingSessionNames,
    discard:agent => retireSession(agent, 'quit'), onError:onRecoveryError});

  async function promptRequest(load, ack) {
    await sessionRoutes.send(slot(), load, sessionContext.getStore()?.panel, ack);
  }

  async function forkRequest(load) {
    return sessionFork.fork(slot(), load);
  }

  const configureRequest = input => actions.configure(slot(), input);

  function deliver(payload) {
    const record = slot();
    if (record && !['auth', 'model'].includes(payload.kind)) return sendFor(record, payload);
    broadcast(payload);
  }

  async function runRequest(context, handler) {
    const {panel, switchView} = context;
    if (!switchView) return runBoundRequest(context, handler);
    const pending = panelMutations.get(panel);
    const change = Promise.resolve(pending).catch(() => {}).then(() => runBoundRequest(context, handler));
    panelMutations.set(panel, change);
    try { return await change; }
    finally { if (panelMutations.get(panel) === change) panelMutations.delete(panel); }
  }

  async function runBoundRequest({method, panel, requested, cwd, switchView}, handler) {
    if (stopping) return false;
    let record;
    do {
      record = await resolve({method, panel, requested, cwd});
      if (!record || stopping) return false;
    } while (!isCurrent(record) || transitionFor(record.session.sessionId));
    if (switchView && requested && panelBinding(panel) && panelBinding(panel).sessionId !== record.session.sessionId) return false;
    const context = {slot:record, panel, active:true};
    beginRequest(record);
    try { await sessionContext.run(context, handler); }
    finally {
      context.active = false;
      finishRequest(context.slot);
      touchPanel(panel);
      if (!stopping) evictOverflow();
    }
    return true;
  }

  async function requestArchived() {
    const record = slot();
    return record ? !!(await isArchived(record.session.sessionId)) : false;
  }

  function bindRequestPanel() {
    const context = sessionContext.getStore();
    if (!context) return;
    const firstBinding = context.panel && !panelBinding(context.panel);
    bindPanel(context.panel, context.slot, {onlyIfAbsent:true});
    if (firstBinding && isSessionDraft(context.slot.session.sessionManager)) saveDraft(context.slot);
  }

  function shutdown() {
    if (!shutdownPromise) shutdownPromise = stopRegistry();
    return shutdownPromise;
  }

  async function stopRegistry() {
    stopping = true;
    closeAll();
    await Promise.allSettled([...openingSessions.values(), ...refreshingSessions.values()]);
    await lifecycle.waitPending();
    const records = [...liveSessions.values()];
    await Promise.allSettled(records.filter(record => record.streaming).map(record => tasks.stop(record)));
    await Promise.allSettled(records.flatMap(record => record.requestCompletion ? [record.requestCompletion.promise] : []));
    liveSessions.clear();
    staleResources.clear();
    panelMutations.clear();
    drafts.clear();
    chatPanels.clear();
    selectedSlot = idleSelection = null;
    await Promise.allSettled(records.map(async record => {
      record.phase = 'closing';
      try { record.unsubscribe?.(); } catch {}
      try { await retireSession(record.session, 'quit'); } catch {}
      finally { record.phase = 'closed'; }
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
    for (const record of liveSessions.values()) {
      if ((cwd === undefined || record.session.sessionManager.getCwd() === cwd) && record.requests) return true;
    }
    for (const refresh of refreshingSessions.values()) {
      if (cwd === undefined || refresh.cwd === cwd) return true;
    }
    return false;
  }

  return {
    readState, readTargets, readRequestContext, readPanelContext, currentSessionId,
    isPreparing:id => preparingForks.has(id),
    preparingSessionIds:() => [...preparingForks],
    commandOperations,
    readCommands, readModels, metrics,
    subscribe, disconnect, write, broadcast, broadcastWorkspace, sendToPanel, deliver, openDeliveredFile, uploadInput,
    assertCurrent, status, runningSessions, renameLoaded, selectLoaded, sweepIdle, shutdown, hasActiveRequests,
    hasBusySessions: cwd => (cwd === undefined ? buildingSessions.size > 0 : buildingSessions.has(cwd)) ||
      [...liveSessions.values()].some(record =>
        (cwd === undefined || record.session.sessionManager.getCwd() === cwd) && tasks.busy(record)),
    newSession, openLiveSession, switchSession, ensureDefaultSession, resolve, invalidate, stopIdleResources,
    get selected() { return selectedSlot; },
    abortRequest, promptRequest, forkRequest, configureRequest,
    runRequest, requestArchived, bindRequestPanel,
  };
}
