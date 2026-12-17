import {visibleCustom} from './transcript.mjs';
import { t } from '../../core/i18n.mjs';
import {createSessionFork} from './session-fork.mjs';
import {createSessionTree} from './session-tree.mjs';
import {createSessionRoutes} from './session-routes.mjs';
import {createStateQuery} from './state-query.mjs';
import {createSessionModels} from './session-models.mjs';
import { createSessionActions } from './session-actions.mjs';
import {createReplyTiming} from './reply-timing.mjs';
import {createChatTasks} from './chat-tasks.mjs';
import { createSessionEvents } from './session-events.mjs';
import { createSessionCommandOperations } from './session-command-operations.mjs';
import { createSessionAttachments } from './session-attachments.mjs';
import { createSessionQueue } from './session-queue.mjs';
import { isSessionDraft } from './session-files.mjs';
import { createRuntimePool } from './runtime-pool.mjs';
import { createSessionDirectory } from './session-directory.mjs';
import { createPanelBindings } from './panel-bindings.mjs';
import { createPanelRequests } from './panel-requests.mjs';
import { exportSession } from './session-export.mjs';

export function createSessionRegistry({
  buildSession, files, getCurrentCwd, allowsWorkspace = _cwd => true,
  onRecoveryError = _error => {}, onReady = _record => {}, onTranscriptChanged = _file => {}, existingSessionNames = null,
  managers = null, directory = null, attachmentDir = null, draftStore = null, canReopen = _manager => true,
  serverEpoch = null, now = Date.now, idleMs = 10 * 60_000, maxLiveSessions = 20,
  stateQuery, commandsQuery, modelsQuery,
  archived: isArchived = null,
  commandModels: {match: commandModelMatch = null} = {}, clients: initialClients = [],
  reloadResources, resolvePrompts = undefined, applyPendingSettings = _turnBoundary => {}, unread = undefined,
}) {

  if (typeof isArchived !== 'function') throw new Error(t('error.missingArchiveCheck'));
  if (typeof commandModelMatch !== 'function') throw new Error(t('error.missingModelMatch'));

  const tasks = createChatTasks({publish:sendFor, onError:onRecoveryError, onIdle(record) {
    queue.idle(record);
    pool.reclaimReplacedBlank(record);
  }});
  const selection = {current:null, idle:null};
  const panels = createPanelBindings({
    findSession:id => pool.find(id), isCurrent:record => pool.isCurrent(record),
    selected:() => selection.current, idleSelection:() => selection.idle, now,
  });
  const events = createSessionEvents({
    initialClients, touchPanel:panels.touch, isCurrent:record => pool.isCurrent(record), now,
    serverEpoch, getDefaultCwd:() => panels.read(undefined).cwd ?? getCurrentCwd(), panelBinding:panel => panels.records.get(panel),
  });
  const pool = createRuntimePool({
    tasks, buildSession, allowsWorkspace, onRecoveryError, isBlank:manager => sessions.isBlank(manager),
    canReopen:manager => !sessions.isBlank(manager) && canReopen(manager), now, maxLiveSessions, idleMs,
    canDiscard:record => !record.hasCustomOutput && !queue.pending(record.session.sessionId) &&
      sessions.isBlank(record.session.sessionManager) && isSessionDraft(record.session.sessionManager),
    chatPanels:panels.records, connectedPanels:events.connectedPanels, getSelected:() => selection.current,
    subscribe:subscribeAgent, currentSequence:events.currentSequence,
    onRegister(record) {
      sessions.resume(record);
      if (selection.idle?.sessionId === record.session.sessionId) {
        selection.current = record;
        selection.idle = null;
      }
    },
    onDetach(record, preserve) {
      const binding = panels.remember(record);
      if (selection.current === record) {
        selection.idle = binding;
        selection.current = null;
      }
      sessions.retain(record, preserve);
    },
  });
  const sessions = createSessionDirectory({pool, allows:allowsWorkspace, files, draftStore, now, onRecoveryError, onTranscriptChanged});
  const queue = createSessionQueue({onError:onRecoveryError,
    emit(id, cwd, payload) {
      const record = pool.find(id);
      if (!record || !sendFor(record, payload)) events.sendToSession(id, cwd, payload);
    },
    start:(record, item, shouldStart) => sessionRoutes.startQueued(record, item, shouldStart),
    async runInSession(id, cwd, run) {
      if (pool.status(id)?.busy) return;
      applyPendingSettings(true);
      const record = await sessions.open(id, cwd, 'POST');
      if (!record) throw new Error(t('error.sessionInvalid'));
      pool.beginRequest(record);
      try { await run(record); }
      finally { pool.finishRequest(record); }
    },
  });
  const requests = createPanelRequests({pool, panels, directory:sessions, getCurrentCwd, onReady, sendFor, selection, onRecoveryError});
  const {slot} = requests;
  const {assertCurrent, invalidate} = pool;

  function sendFor(record, payload) {
    if (['reset', 'model', 'thinking', 'session'].includes(payload.kind)) sessions.save(record);
    if (['done','session','reset','model','thinking','user'].includes(payload.kind) ||
        (payload.kind === 'event' && ['message_end','agent_end'].includes(payload.event?.type))) {
      onTranscriptChanged(record.session.sessionManager.getSessionFile?.());
    }
    if (payload.kind === 'done' && unread && !isSessionDraft(record.session.sessionManager)) {
      try { payload = {...payload, unread:unread.mark(record.session.sessionId)}; }
      catch (error) { onRecoveryError(error); }
    }
    return events.sendFor(record, payload);
  }

  const queryState = stateQuery && createStateQuery({...stateQuery, promptSnapshot: record => sessionRoutes.snapshot(record),
    readQueue:queue.view, readUnread:id => unread?.list()[id] ?? null});
  function readState(input) {
    const record = slot();
    return queryState(record, input);
  }

  const queryModels = modelsQuery && createSessionModels(modelsQuery);
  async function readModels() {
    const record = slot();
    const available = await queryModels.available(record?.session);
    assertCurrent(record);
    return queryModels.project(record?.session, available);
  }

  function assertConfigured(record) {
    assertCurrent(record);
    if (pool.hasPendingSettings(record)) {
      throw Object.assign(new Error(t('session.settingsReload')), {status:409});
    }
  }

  function assertSelected(record) {
    assertConfigured(record);
    if (!requests.isSelected(record)) {
      throw Object.assign(new Error(t('error.sessionChangedRefresh')), {status:409});
    }
  }

  const actions = createSessionActions({
    tasks, assertCurrent, assertSelected, sendFor, archived:isArchived, matchModel:commandModelMatch,
    reloadSession:pool.reloadSession, resolvePrompts, saveDraft:sessions.save,
    discover: session => {
      if (!modelsQuery?.available) throw new Error(t('error.modelUnavailable'));
      return modelsQuery.available(session);
    },
  });

  async function abortRequest(runId) {
    const record = slot();
    if (!runId || !record || record.runId !== runId || !requests.isSelected(record)) {
      throw Object.assign(new Error(t('error.runChanged')), {status:409});
    }
    queue.pause(record, runId);
    await tasks.stop(record);
  }

  async function changeQueue(panel, cwd, sessionId, action = 'resume', requestId = null, runId = null) {
    const binding = panels.binding(panel);
    const selected = () => {
      const current = panels.read(panel);
      if (!sessionId || pool.stopping || !allowsWorkspace(cwd) || panels.binding(panel) !== binding ||
          current.sessionId !== sessionId || current.cwd !== cwd) {
        throw Object.assign(new Error(t('error.sessionChangedRefresh')), {status:409});
      }
    };
    selected();
    if (await isArchived(sessionId)) throw Object.assign(new Error(t('error.archivedReadOnlyUnarchive')), {status:403});
    selected();
    panels.touch(panel);
    if (action === 'resume') return queue.resume(sessionId);
    if (action === 'discard-blocked') return sessionRoutes.discardQueued(sessionId, requestId);
    if (action === 'remove') return sessionRoutes.removeQueued(sessionId, requestId);
    if (action === 'steer') {
      const record = slot();
      if (!record || record.session.sessionId !== sessionId) {
        throw Object.assign(new Error(t('error.steerNotRunning')), {status:409});
      }
      return sessionRoutes.steerQueued(record, requestId, runId);
    }
    throw Object.assign(new Error(t('chat.queueInvalid')), {status:400});
  }

  async function renameSession(id, cwd, name, validate = undefined) {
    const renamed = await sessions.rename(id, cwd, name, validate);
    if (renamed) events.broadcastWorkspace(cwd, {kind:'session'});
    return renamed;
  }

  const { readCommands, commandOperations } = createSessionCommandOperations({
    slot, assertCurrent, assertSelected, commandsQuery, archivedQuery:isArchived, getCurrentCwd,
    actions, reloadResources:reloadResources ?? (cwd => invalidate(cwd)),
    async renameSession(record, name) {
      const {sessionId, sessionManager} = record.session;
      const renamed = await renameSession(sessionId, sessionManager.getCwd(), name, current => {
        assertSelected(record);
        if (current !== record) {
          throw Object.assign(new Error(t('error.sessionChangedRefresh')), {status:409});
        }
      });
      if (!renamed) throw Object.assign(new Error(t('error.sessionMissing')), {status:404});
    },
  });
  const { openDeliveredFile, uploadInput } = createSessionAttachments({
    slot, inspect:sessions.inspect, assertCurrent, attachmentDir,
  });

  function compactStreamEvent(event) {
    const {type} = event;
    if (type === 'agent_end' || type === 'agent_settled') return {type, willRetry:event.willRetry};
    if (type === 'agent_start') return {type};
    if (type === 'entry_appended' && ['usage', 'compaction', 'branch_summary'].includes(event.entry?.type)) {
      return {type, entry:{type:event.entry.type, usage:event.entry.usage}};
    }
    if (type === 'tool_execution_start') {
      return {type, toolCallId:event.toolCallId, toolName:event.toolName, args:event.args};
    }
    if (type === 'tool_execution_end') {
      return {type, toolCallId:event.toolCallId, isError:event.isError, result:{content:event.result?.content}};
    }
    if (type === 'message_end' && event.message?.role === 'toolResult') {
      return {type, message:{role:'toolResult', usage:event.message.usage}};
    }
    if (event.message?.role !== 'assistant') return null;
    if (type === 'message_start') return {type, message:{role:'assistant'}};
    if (type === 'message_end') return {type, message:event.message, entryId:event.entryId};
    if (type === 'message_update' && event.assistantMessageEvent) {
      const {partial, ...delta} = event.assistantMessageEvent;
      return {type, assistantMessageEvent:delta};
    }
    return null;
  }
  function subscribeAgent(record) {
    const agent = record.session;
    const timing = createReplyTiming(agent.sessionManager, {onError:onRecoveryError});
    const liveToolResults = new Map();
    Object.defineProperty(record, 'liveToolResults', {value:liveToolResults});
    const onEvent = event => {
      if (!pool.isCurrent(record)) return;
      if (event.type === 'web_model_changed') {
        sendFor(record, {kind:'model'});
        return;
      }
      if (event.type === 'web_thinking_changed') {
        sendFor(record, {kind:'thinking'});
        return;
      }
      if (event.entry?.type === 'custom_message' || event.entry?.type === 'custom') return;
      if (event.message?.role === 'custom') {
        const message = visibleCustom(event.message);
        if (event.type === 'message_end' && message) {
          const firstOutput = !record.hasCustomOutput;
          record.hasCustomOutput = true;
          sendFor(record, {kind:'event', event:{type:'message_end', message}});
          if (firstOutput && !record.streaming) sendFor(record, {kind:'session'});
        }
        return;
      }
      event = timing.event(event);
      tasks.agentEvent(record, event);
      if (["message_start", "message_update"].includes(event.type) && event.message?.role === "assistant") tasks.live(record, event.message);
      if (event.type === "message_end") tasks.live(record, null);
      if (event.type === 'web_user_persisted') {
        record.hasCustomOutput = false;
        try { sessionRoutes.userPersisted(record, event.entry); } catch (error) { onRecoveryError(error); }
        return;
      }
      if (event.type === 'tool_execution_end' && !event.parentToolCallId) {
        const {toolCallId, result, isError} = event;
        liveToolResults.set(toolCallId, {toolCallId, content:result?.content ?? [], isError});
      } else if (['turn_end','agent_end','agent_start'].includes(event.type)) liveToolResults.clear();
      const visibleEvent = compactStreamEvent(event);
      if (visibleEvent) sendFor(record, {kind:'event', event:visibleEvent});
    };
    return agent.subscribe(onEvent);
  }

  const host = Object.freeze({
    assertLive:assertConfigured, isSelected:requests.isSelected,
    reserve:pool.reserve, isPublished:id => !!pool.find(id),
    async publishBranch(manager, cwd, reservation, prepare) {
      const record = await pool.open(manager.getSessionId(), cwd, () => ({manager, cwd}), {reservation, prepare});
      return requests.select(record);
    },
  });
  const tree = createSessionTree({tasks, host, archived:isArchived, emit:sendFor});
  const sessionRoutes = createSessionRoutes({
    tasks, host, tree, archived:isArchived, emit:sendFor, onError:onRecoveryError, onChanged:sessions.save,
    acceptSession:sessions.accept, queue,
    rememberFailure:record => isSessionDraft(record.session.sessionManager),
  });
  const sessionFork = createSessionFork({tasks, host, managers, directory,
    archived:isArchived, async existingNames(cwd) {
      const saved = await existingSessionNames?.(cwd);
      return [...(saved ?? []), ...sessions.drafts(cwd).map(row => row.name).filter(Boolean)];
    }, onError:onRecoveryError});

  async function promptRequest(load, ack) {
    await sessionRoutes.send(slot(), load, requests.panel(), ack);
  }

  async function forkRequest(load) {
    return sessionFork.fork(slot(), load);
  }

  const readTree = (id, query) => tree.read(slot(), id, query);
  const navigateTree = load => tree.navigate(slot(), load);
  const retryRequest = (load, ack) => sessionRoutes.send(slot(), load, requests.panel(), ack, {retry:true});

  const configureRequest = input => actions.configure(slot(), input);
  const readSessionSettings = (id, preview = false) => actions.readSettings(slot(), id, preview);
  const saveSessionSettings = (id, input) => actions.saveSettings(slot(), id, input);
  const compactSession = (id, instructions) => actions.compact(slot(), id, instructions);
  const openSessionExport = (id, cwd, format) => sessions.inspect(id, cwd, manager => exportSession(manager, format));
  const startSession = (cwd, copyFrom = null) => {
    const record = slot();
    if (copyFrom !== null && (record?.session.sessionId !== copyFrom || !requests.isSelected(record))) return null;
    return sessions.create(cwd, requests.select, {blank:true, source:copyFrom === null ? null : record.session});
  };

  function deliver(payload) {
    const record = slot();
    if (record && !['auth', 'model'].includes(payload.kind)) return sendFor(record, payload);
    events.broadcast(payload);
  }
  async function requestArchived() {
    const record = slot();
    return record ? !!(await isArchived(record.session.sessionId)) : false;
  }


  let shutdownPromise;
  function shutdown() {
    queue.close();
    if (!shutdownPromise) {
      events.closeAll();
      shutdownPromise = pool.shutdown().finally(() => { requests.clear(); sessions.clear(); });
    }
    return shutdownPromise;
  }

  function metrics() {
    return {
      liveSessions:pool.size, maxLiveSessions, busySessions:pool.busyCount, runningSessions:pool.runningSessions().length,
      panels:panels.records.size, sseClients:events.clientCount(),
    };
  }

  const application = Object.freeze({
    readState, readCommands, readModels, commandOperations,
    readRequestContext:requests.readRequestContext, readPanelContext:panels.read, currentSessionId:requests.currentSessionId,
    readPanelSelection:requests.readPanelSelection,
    isPreparing:pool.isPreparing, drafts:sessions.drafts, status:pool.status, runningSessions:pool.runningSessions,
    readSearchHistory:sessions.readSearchHistory,
    subscribe:events.subscribe, write:events.write, broadcastWorkspace:events.broadcastWorkspace,
    renameSession, selectSession:requests.selectSession, selectLatest:requests.selectLatest, startSession,
    readSessionSettings, saveSessionSettings, compactSession, openSessionExport, changeQueue,
    maintainHistory:(id, cwd, remove, operation) => pool.maintainHistory(id, cwd, {remove, blocked:() => queue.pending(id)}, operation),
    abortRequest, promptRequest, forkRequest, configureRequest, openDeliveredFile, uploadInput,
    readTree, navigateTree, retryRequest,
    runRequest:requests.runRequest, requestArchived, bindRequestPanel:requests.bindRequestPanel,
  });
  return Object.freeze({
    application, metrics, deliver, broadcast:events.broadcast, broadcastWorkspace:events.broadcastWorkspace,
    sendToPanel:events.sendToPanel, invalidate, newChatDefaultsChanged:pool.newChatDefaultsChanged,
    stopIdleResources:pool.stopIdleResources, quiesceResources:pool.quiesceResources,
    sweepIdle() { sessions.prune(); return pool.sweepIdle(); },
    protectsUpload:file => queue.protects(file) || sessionRoutes.protects(file),
    shutdown, hasActiveRequests:pool.hasActiveRequests, hasBusySessions:pool.hasBusySessions, hasBusyProvider:pool.hasBusyProvider,
  });
}
