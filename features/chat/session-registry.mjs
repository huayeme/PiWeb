import { t } from '../../core/i18n.mjs';
import '../../public/chat/chat-rules.js';
const chatRules=globalThis.PiChatRules;
import {createSessionBranches} from './session-branches.mjs';
import {createSessionRoutes} from './session-routes.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {createStateQuery} from './state-query.mjs';
import {createTreeQuery} from './tree-query.mjs';
import {createTargetsQuery} from './targets-query.mjs';
import {createSessionCommands} from './session-commands.mjs';
import {createSessionModels, projectModel, configuredModel} from './session-models.mjs';
import {readOutputFile} from '../../core/output-files.mjs';
import {} from '../../shared/message-content.js';
import {configureRuntime, configureManagement, configurationSnapshot, savedManagement, validateManagement} from './session-configuration.mjs';
import {createReplyTiming} from './reply-timing.mjs';
import {createChatTasks} from './chat-tasks.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveRequestSession } from './session-routing.mjs';

export function createSessionRegistry({clients: initialClients = [], buildSession, recentUnarchived, getCurrentCwd, loadSession, reopenSession, onRecoveryError = () => {}, onReady = () => {}, deliveredFilePrivateDirs = [], existingSessionNames = null, stateQuery, treeQuery, targetsQuery, commandsQuery, modelsQuery, archived: archivedQuery = null, commandModels: {match: commandModelMatch = null} = {}, archivedSessions: archivedLookup = null, managers = null, directory = null, attachmentDir = null}) {

  if (typeof archivedQuery !== 'function') throw new Error(t('error.missingArchiveCheck'));
  if (typeof commandModelMatch !== 'function') throw new Error(t('error.missingModelMatch'));

  const clients = new Map([...initialClients].map(res => [res, res.chatPanelId]));
  function disconnect(res) { clients.delete(res); }
  function write(res, line) {
    try { if (res.destroyed) { disconnect(res); return false; } res.write(line); return true; }
    catch { disconnect(res); return false; }
  }
  function subscribe(res, panel) {
    clients.set(res, panel);
    return () => disconnect(res);
  }
  function broadcast(payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients.keys()) write(res, line);
  }
  const tasks = createChatTasks();
  const sessionContext = new AsyncLocalStorage();
  const liveSessions = new Map();
  let settingsVersion = 0;
  const sessionSettingsVersions = new WeakMap();
  const chatPanels = new Map();
  let commandCaches = new WeakMap();
  let selectedSlot = null;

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
    assertCurrent(record);
    record.session.setSessionName(name);
    assertCurrent(record);
    return true;
  }
  async function selectLoaded(id) {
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
  function configuration(id) {
    return configurationSnapshot(requireLoaded(id).session);
  }
  async function configure(id, {kind, value, discover, match}) {
    const record = requireLoaded(id);
    const result = await configureRuntime(record, {tasks, assertCurrent, kind, value, discover, match});
    assertCurrent(record);
    if (result && !result.invalid) sendFor(record, {kind:kind === 'model' ? 'model' : 'thinking'});
    return result;
  }
  function notify(id, event) {
    if (event?.kind !== 'session' || Object.keys(event).length !== 1) throw new Error(t('error.notificationNotAllowed'));
    return sendFor(requireLoaded(id), {kind:'session'});
  }
  async function compact(id, instructions, signal) {
    const record = requireLoaded(id);
    const release = tasks.begin(record, 'compaction');
    const abort = () => { void tasks.stop(record, {compaction:true}).catch(() => {}); };
    try {
      sendFor(record, {kind:'streaming', value:true});
      signal?.addEventListener('abort', abort, {once:true});
      signal?.throwIfAborted();
      await tasks.compact(record, release, instructions || undefined);
      signal?.throwIfAborted();
      assertCurrent(record);
    } finally {
      signal?.removeEventListener('abort', abort);
      release();
      sendFor(record, {kind:'streaming', value:false});
      sendFor(record, {kind:'reset'});
    }
  }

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

  const queryCommands = commandsQuery && createSessionCommands(commandsQuery);
  function readCommands() {
    const record = slot();
    assertCurrent(record);
    if (!commandCaches.has(record)) {
      const commands = queryCommands.commands(record);

      assertCurrent(record);
      const cached = structuredClone(commands);
      commandCaches.set(record, cached);
      return {commands: structuredClone(cached), cwd: queryCommands.cwd(record)};
    }
    return {commands: structuredClone(commandCaches.get(record)), cwd: queryCommands.cwd(record)};
  }
  function clearCommandCaches() { commandCaches = new WeakMap(); }

  const queryModels = modelsQuery && createSessionModels(modelsQuery);
  async function readModels() {
    await queryModels.sync();
    const available = await queryModels.available();

    const record = slot();
    assertCurrent(record);
    return queryModels.project(record?.session, available);
  }

  function contextOf(record, fallback = null) {
    return Object.freeze({
      sessionId: record?.session.sessionId ?? null,
      streaming: record?.streaming ?? false,
      sequence: record?.sequence ?? null,
      cwd: record?.session.sessionManager.getCwd?.() || fallback,
    });
  }
  const readRequestContext = () => contextOf(slot(), getCurrentCwd());
  // An unbound panel must not inherit another panel's conversation.
  const panelSlot = panel => panel === undefined ? selectedSlot : chatPanels.get(panel);
  const readPanelContext = panel => contextOf(panelSlot(panel));
  const currentSessionId = panel => readPanelContext(panel).sessionId;

  function readSettingsContext(panel) {
    const record = panelSlot(panel);
    const session = record && liveSessions.get(record.session.sessionId) === record ? record.session : null;
    const activeTools = session?.getActiveToolNames?.() ?? [];
    return Object.freeze({
      activeTools: Object.freeze([...activeTools]),
      model: configuredModel(session) ? Object.freeze({id: session.model.id, provider: session.model.provider}) : null,
    });
  }

  const modelDiscovery = modelsQuery?.available ? () => modelsQuery.available()
    : () => { throw new Error(t('error.modelUnavailable')); };

  function managementOperations() {
    const record = slot();
    const check = () => assertCurrent(record);
    const notify = kind => sendFor(record, {kind});

    const lease = kind => {
      check();
      try { return tasks.begin(record, kind); }
      catch (error) {
        if (error.code === 'TASK_BUSY') throw Object.assign(new Error(t('error.stopReplyFirst')), {status:409});
        throw error;
      }
    };
    return Object.freeze({
      busy() { return record.streaming || !record.session.isIdle; },

      snapshot() { check(); return configurationSnapshot(record.session); },
      exportData(format) {
        const release = lease('management');
        try {
          check();
          const saved = savedManagement(record.session);
          if (format === 'json') return {text:JSON.stringify(record.session.sessionManager.getEntries(), null, 2), extension:'json', mime:'application/json'};

          const messages = record.session.sessionManager.getBranch().flatMap(entry => {
            if (entry.type === 'message') return [entry.message];
            return [];
          });
          const text = messages.filter(m => ['user','assistant'].includes(m.role)).map(m => '## ' + (m.role === 'user' ? t('tree.you') : saved.name || chatRules.aiName) + '\n\n' + (typeof m.content === 'string' ? m.content : (m.content || []).filter(p => p.type === 'text').map(p => p.text).join('\n'))).join('\n\n');
          return {text, extension:'md', mime:'text/markdown'};
        } finally { release(); }
      },
      async compact() {
        const release = lease('compaction');
        try {
          check();
          sendFor(record, {kind:'streaming', value:true});
          await tasks.compact(record, release);
          check();
        } finally {
          release();
          sendFor(record, {kind:'streaming', value:false});
          sendFor(record, {kind:'reset'});
        }
      },

      async save(data) {
        const release = lease('management');
        try {
          check();
          const invalid = validateManagement(data);
          if (invalid) throw Object.assign(new Error(invalid), {status:400});
          const result = await configureManagement(record, release, {tasks, assertCurrent, data,
            discover:() => modelDiscovery()});
          if (!result) throw Object.assign(new Error(t('error.modelUnavailable')), {status:400});
          notify('model');
          return result;
        } finally { release(); }
      },
    });
  }

  function commandOperations() {
    const record = slot();
    const check = () => assertCurrent(record);
    const agent = () => { check(); return record.session; };
    return Object.freeze({
      streaming() { return record.streaming; },
      async archived() { check(); return archivedQuery ? !!(await archivedQuery(record.session.sessionId)) : false; },
      readCommandState(kind) {
        const session = agent();
        if (kind === 'name') return session.sessionManager.getSessionName?.() || '';
        if (kind === 'copy') return session.getLastAssistantText?.() || '';
        if (kind === 'thinking') return Object.freeze([...(session.getAvailableThinkingLevels?.() || [])]);
        if (kind === 'session') {
          const totals = session.getSessionStats?.() || {}, tokens = totals.tokens || {};
          return Object.freeze({
            name: session.sessionManager.getSessionName?.() || '',
            sessionId: totals.sessionId || '', sessionFile: totals.sessionFile || '',
            cwd: session.sessionManager.getCwd?.() || getCurrentCwd(),
            model: configuredModel(session) ? `${session.model.provider}/${session.model.id}` : null,
            totalMessages: totals.totalMessages, userMessages: totals.userMessages,
            assistantMessages: totals.assistantMessages, toolCalls: totals.toolCalls,
            tokens: Object.freeze({input:tokens.input, output:tokens.output, cacheRead:tokens.cacheRead, total:tokens.total}),
            cost: totals.cost,
          });
        }
        throw new Error(t('error.unknownCommand'));
      },
      async renameSession(name) {
        agent().setSessionName(name);
        check();
        sendFor(record, {kind:'session'});
      },
      async exportSession(target) {
        const session = agent();
        if (target.endsWith('.jsonl')) return session.exportToJsonl(target);
        return session.exportToHtml(target || undefined);
      },
      async compactSession(instructions) {
        agent();
        const release = tasks.begin(record, 'compaction');
        try {
          sendFor(record, {kind:'streaming', value:true});
          const result = await tasks.compact(record, release, instructions || undefined);
          check();
          return result;
        } finally {
          release();
          sendFor(record, {kind:'streaming', value:false});
          sendFor(record, {kind:'reset'});
        }
      },

      async applySetting(kind, value) {
        agent();
        const result = await configureRuntime(record, {tasks, assertCurrent, kind, value,
          discover:() => modelDiscovery(), match:commandModelMatch});
        if (result && !result.invalid) sendFor(record, {kind: kind === 'model' ? 'model' : 'thinking'});
        return result;
      },
    });
  }

  async function abortRequest() {
    const record = slot();
    await tasks.stop(record, {compaction:true});
  }

  const deliveredPrivateDirs = [...deliveredFilePrivateDirs];
  async function readDeliveredFile({sessionId, target}) {
    const record = sessionId ? liveSessions.get(sessionId) : slot();
    if (!record) throw Object.assign(new Error(t('error.sessionMissing')), {statusCode:404});
    const manager = record.session.sessionManager;
    const declared = target && manager.getEntries().some(entry => entry.type === 'message' && entry.message.role === 'assistant' &&
      globalThis.PiMessageContent.assistantParts(entry.message).some(part => part.attachments?.some(link => link.target === target)));
    if (!declared) throw Object.assign(new Error(t('file.notDelivered')), {statusCode:403});
    const cwd = manager.getCwd();
    const file = await readOutputFile(target, {cwd, privateDirs:deliveredPrivateDirs});
    return {data:Buffer.from(file.data), name:file.name, mimeType:file.mimeType};
  }

  function assertCurrent(record) {
    if (liveSessions.get(record?.session?.sessionId) !== record) throw new Error(t('error.sessionInvalid'));
  }
  function bindPanel(panel, record, {onlyIfAbsent = false} = {}) {
    if (!panel) return;
    if (liveSessions.get(record?.session?.sessionId) !== record) throw new Error(t('error.bindStaleSession'));
    if (!onlyIfAbsent || !chatPanels.has(panel)) chatPanels.set(panel, record);
  }
  function isSelected(record) {
    return record === (chatPanels.get(sessionContext.getStore()?.panel) || selectedSlot);
  }
  const slot = () => sessionContext.getStore()?.slot || selectedSlot;

  function compactStreamEvent(event) {
    if (event.type !== 'message_update' || !event.assistantMessageEvent) return event;
    const { message, assistantMessageEvent, ...rest } = event;
    const { partial, ...delta } = assistantMessageEvent;
    return { ...rest, assistantMessageEvent: delta };
  }
  function registerSession(agent) {
    const version = sessionSettingsVersions.get(agent);
    if (version !== undefined && version !== settingsVersion) {
      agent.dispose();
      throw new Error(t('error.settingsUpdated'));
    }
    const existing = liveSessions.get(agent.sessionId);
    if (existing?.session === agent) return existing;
    if (existing) { existing.unsubscribe(); existing.session.dispose(); }
    const previous = existing || [...chatPanels.values(), selectedSlot].find(record => record?.session.sessionId === agent.sessionId);
    const record = tasks.attach({ session: agent, sequence: previous?.sequence || 0 });
    liveSessions.set(agent.sessionId, record);

    for (const [panel, bound] of chatPanels) {
      if (bound.session.sessionId === agent.sessionId) chatPanels.set(panel, record);
    }
    if (selectedSlot?.session.sessionId === agent.sessionId) selectedSlot = record;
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
  function sendFor(record, payload) {
    if (liveSessions.get(record?.session?.sessionId) !== record) return false;
    const selectedModel = payload.kind === 'model' && configuredModel(record.session) ? projectModel(record.session.model) : undefined;
    const line = `data: ${JSON.stringify({ ...payload, ...(selectedModel ? {selectedModel} : {}), sessionId: record.session.sessionId, sequence: ++record.sequence })}\n\n`;
    for (const [res, panel] of clients) {
      if (payload.kind === 'reset' && payload.panelId && panel !== undefined && panel !== payload.panelId) continue;

      const target = panel === undefined ? null : chatPanels.get(panel);
      if (panel !== undefined && (!target || (target !== record && !['streaming', 'done', 'session', 'archive'].includes(payload.kind)))) continue;
      write(res, line);
    }
    return true;
  }

  async function newSession(manager, cwd = getCurrentCwd()) {
    for (;;) {
      const version = settingsVersion;
      let agent;
      try { agent = await buildSession(manager, cwd); }
      catch (error) {
        if (version !== settingsVersion) continue;
        throw error;
      }
      if (version !== settingsVersion) { agent.dispose(); continue; }
      sessionSettingsVersions.set(agent, version);
      return agent;
    }
  }

  const openingSessions = new Map();
  async function openLiveSession(manager, cwd) {
    const id = manager.getSessionId();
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
    else selectedSlot = record;
    if (context) context.slot = record;
    // A replacement branch affects every panel on this session, unlike selecting another session.
    sendFor(record, branchChanged ? {kind:'reset', reason:'branch-changed', sourcePanelId:context?.panel} :
      {kind:'reset', panelId:context?.panel, reason:'panel-switch'});
  }
  async function init() {
    const cwd = getCurrentCwd();
    selectedSlot = await latestInWorkspace(cwd);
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
  async function rebuildSession() {
    const {manager, cwd} = await reopenSession(slot().session.sessionManager);
    switchSession(await newSession(manager, cwd));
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
    return resolveRequestSession({method, panel, requested, cwd, panels:chatPanels,
      live:liveSessions, selected:selectedSlot, recover, latest:() => latestInWorkspace(cwd ?? getCurrentCwd())});
  }
  function invalidate() {
    settingsVersion++;
    for (const record of liveSessions.values()) {
      record.unsubscribe(); record.session.dispose();
    }
    liveSessions.clear();
    clearCommandCaches();
    selectedSlot = null;
  }

  const isArchived = async id => archivedLookup ? !!(await archivedLookup(id)) : false;
  const host = Object.freeze({
    assertLive(record) { assertCurrent(record); },
    isSelected(record) { return isSelected(record); },
    selected: () => slot(),
    publish: switchSession,
  });
  const sessionRoutes = createSessionRoutes({tasks, host, managers, directory,
    create: (manager, cwd) => newSession(manager, cwd), archived: isArchived, emit: sendFor});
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

  async function uploadInput({name, data}) {
    const record = slot();
    if (record) assertCurrent(record);
    if (!data?.length) throw Object.assign(new Error(t('file.isEmpty')), {status:400});
    await fs.promises.mkdir(attachmentDir, {recursive:true});
    const dest = path.join(attachmentDir, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${name}`);
    await fs.promises.writeFile(dest, data);
    if (record) assertCurrent(record);
    return {ok:true, path:dest, size:data.length};
  }

  async function configureRequest({kind, value, match}) {
    const record = slot();
    assertCurrent(record);
    const result = await configureRuntime(record, {tasks, assertCurrent, kind, value,
      discover:() => modelDiscovery(), match});
    if (result && !result.invalid) sendFor(record, {kind: kind === 'model' ? 'model' : 'thinking'});
    return result;
  }

  function deliver(payload) {
    const record = slot();
    if (record && !['auth', 'model'].includes(payload.kind)) return sendFor(record, payload);
    broadcast(payload);
  }

  async function runRequest({method, panel, requested, cwd}, handler) {
    const record = await resolve({method, panel, requested, cwd});
    if (!record) return false;
    await sessionContext.run({slot:record, panel}, handler);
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

  return {readState, readTree, readTargets, readRequestContext, readPanelContext, currentSessionId, readSettingsContext, managementOperations, commandOperations, abortRequest, readDeliveredFile, captureOperationIdentity, configuration, configure, notify, compact, subscribe, disconnect, write, broadcast, assertCurrent, status, statusByFile, renameLoaded, selectLoaded, stopByFile, listStatus, readCommands, clearCommandCaches, readModels, hasBusySessions:()=>[...liveSessions.values()].some(record=>tasks.busy(record)),
    newSession, openLiveSession, switchSession, ensureDefaultSession, rebuildSession, resolve, invalidate,
    promptRequest, navigateRequest, forkRequest, uploadInput, configureRequest, deliver, runRequest, requestArchived, bindRequestPanel,
    get selected() { return selectedSlot; }};
}
