import { t } from '../../core/i18n.mjs';
import { isSessionDraft } from './session-files.mjs';
import { createSessionLifecycle } from './session-lifecycle.mjs';

export function createRuntimePool({
  tasks, buildSession, allowsWorkspace, onRecoveryError, canReopen, canDiscard = _record => false, now, maxLiveSessions, idleMs,
  chatPanels, connectedPanels, getSelected, onDetach, onRegister, subscribe, currentSequence,
  isBlank = _manager => false,
}) {
  const liveSessions = new Map();
  const replacedSelections = new WeakSet();
  const transitions = new Map();
  const retiring = new WeakMap();
  const preparations = new Map();
  let stopping = false;
  const buildingSessions = new Map();
  let settingsVersion = 0, newChatDefaultsVersion = 0;
  const workspaceSettingsVersions = new Map();
  const settingsVersionFor = cwd => `${settingsVersion}/${workspaceSettingsVersions.get(cwd) || 0}`;
  const sessionSettingsVersions = new WeakMap();
  const sessionDefaultVersions = new WeakMap();
  const staleSessions = new WeakSet();
  const isCurrent = record => !!record && record.phase === 'active' && liveSessions.get(record.session.sessionId) === record;
  const transitionFor = id => transitions.get(id)?.promise;
  const matches = (scope, cwd) => scope === undefined || scope === cwd;

  // Disk reads, metadata writes and runtime replacement all share this barrier.
  function transition(id, cwd, operation) {
    if (transitions.has(id)) throw new Error(t('error.sessionInvalid'));
    const promise = Promise.resolve().then(operation).finally(() => transitions.delete(id));
    transitions.set(id, {cwd, promise});
    return promise;
  }

  function reserve(id) {
    if (!id || stopping || preparations.has(id) || liveSessions.has(id) || transitionFor(id)) throw new Error(t('error.sessionInvalid'));
    const release = () => { if (preparations.get(id) === release) preparations.delete(id); };
    preparations.set(id, release);
    return release;
  }

  async function withSession(id, cwd, operation, reservation = null) {
    while (!stopping && (cwd === undefined || allowsWorkspace(cwd))) {
      if (preparations.has(id) && preparations.get(id) !== reservation) return null;
      const pending = transitionFor(id);
      if (pending) { await pending.catch(() => {}); continue; }
      return transition(id, cwd, () => {
        if (stopping || (cwd !== undefined && !allowsWorkspace(cwd))) return null;
        return operation(liveSessions.get(id));
      });
    }
    return null;
  }

  function retireSession(session, reason) {
    if (!retiring.has(session)) {
      retiring.set(session, Promise.resolve().then(async () => {
        try {
          if (session.runActive) await session.abort();
        } finally {
          try { await session.shutdownExtensions?.(reason); }
          finally { session.dispose?.(); }
        }
      }));
    }
    return retiring.get(session);
  }

  function registerSession(agent, version, defaultsVersion) {
    if (retiring.has(agent) || liveSessions.has(agent.sessionId)) throw new Error(t('error.sessionInvalid'));
    const record = tasks.attach({session:agent, phase:'active', retireWhenIdle:false, sequence:currentSequence(), requests:0, lastUsed:now()});
    record.unsubscribe = subscribe(record);
    sessionSettingsVersions.set(agent, version);
    sessionDefaultVersions.set(agent, defaultsVersion);
    liveSessions.set(agent.sessionId, record);
    try {
      onRegister(record);
      tasks.resume(record);
    } catch (error) {
      // The builder retires the agent. No request may reuse a partially published instance.
      detach(record, true);
      throw error;
    }
    return record;
  }

  function detach(record, preserve) {
    liveSessions.delete(record.session.sessionId);
    record.phase = 'closing';
    try { record.unsubscribe?.(); } catch (error) { onRecoveryError(error); }
    // A failed new conversation or fork has no previous binding or draft to restore.
    if (preparations.has(record.session.sessionId)) return;
    try { onDetach(record, preserve); } catch (error) { onRecoveryError(error); }
  }

  function close(record, {reason = 'quit', rebuild = false, preserve = rebuild} = {}) {
    const {session} = record;
    const id = session.sessionId, manager = session.sessionManager;
    if (transitionFor(id)) return transitionFor(id);
    if (!isCurrent(record)) return Promise.resolve();
    const closing = transition(id, manager.getCwd(), async () => {
      try { await retireSession(session, reason); }
      catch (error) { onRecoveryError(error); }
      finally { record.phase = 'closed'; }
      if (rebuild && !stopping) await buildAndPublish(id, manager, manager.getCwd());
    });
    // Detach synchronously, including before any asynchronous extension shutdown.
    detach(record, preserve);
    return closing;
  }

  const lifecycle = createSessionLifecycle({
    liveSessions, chatPanels, connectedPanels, getSelected, tasks, close,
    isTransitioning:id => preparations.has(id) || !!transitionFor(id),
    canReopen, canDiscard, now, idleMs, maxLiveSessions,
    canReleaseViewed:record => {
      const manager = record.session.sessionManager;
      return !record.hasCustomOutput && typeof manager.getSessionFile === 'function' &&
        typeof manager.getEntries === 'function' && isSessionDraft(manager);
    },
  });

  function status(id) {
    const record = liveSessions.get(id);
    if (!record) return null;
    return Object.freeze({sessionId:id, streaming:record.streaming, busy:tasks.busy(record), sequence:record.sequence});
  }
  function runningSessions() {
    return [...liveSessions.values()].filter(record => record.streaming)
      .map(record => ({id:record.session.sessionId, cwd:record.session.sessionManager.getCwd()}));
  }
  function outputDrafts() {
    return [...liveSessions.values()].filter(record => record.hasCustomOutput)
      .map(({session, lastUsed}) => ({
        id:session.sessionId, cwd:session.sessionManager.getCwd(), modified:new Date(lastUsed),
      }));
  }

  function assertCurrent(record) {
    if (stopping || !isCurrent(record) || !allowsWorkspace(record.session.sessionManager.getCwd())) {
      throw new Error(t('error.sessionInvalid'));
    }
  }
  function beginRequest(record) {
    if (!record.requests) record.requestCompletion = Promise.withResolvers();
    record.requests++;
  }
  function reclaimReplacedBlank(record) {
    if (!stopping && isCurrent(record) && replacedSelections.has(record.session.sessionManager)) {
      void lifecycle.discardUnboundBlank(record)?.catch(onRecoveryError);
    }
  }
  function releaseSelection(record) {
    replacedSelections.add(record.session.sessionManager);
    reclaimReplacedBlank(record);
  }
  function finishRequest(record) {
    if (--record.requests === 0) {
      record.requestCompletion.resolve();
      record.requestCompletion = null;
    }
    record.lastUsed = now();
    reclaimReplacedBlank(record);
  }
  async function buildAndPublish(id, manager, cwd, prepare = null) {
    if (manager.getSessionId() !== id || manager.getCwd() !== cwd) return null;
    buildingSessions.set(cwd, (buildingSessions.get(cwd) ?? 0) + 1);
    try {
      while (!stopping && allowsWorkspace(cwd)) {
        const version = settingsVersionFor(cwd), defaultsVersion = newChatDefaultsVersion;
        const changed = () => version !== settingsVersionFor(cwd) || (isBlank(manager) && defaultsVersion !== newChatDefaultsVersion);
        let agent;
        try { agent = await buildSession(manager, cwd); }
        catch (error) {
          if (changed()) continue;
          throw error;
        }
        if (stopping || !allowsWorkspace(cwd)) {
          await retireSession(agent, 'quit').catch(onRecoveryError);
          return null;
        }
        if (changed()) {
          await retireSession(agent, 'reload').catch(onRecoveryError);
          continue;
        }
        try {
          if (agent.sessionId !== id || agent.sessionManager.getCwd() !== cwd) throw new Error(t('error.sessionInvalid'));
          prepare?.(agent);
          return registerSession(agent, version, defaultsVersion);
        } catch (error) {
          await retireSession(agent, 'quit').catch(onRecoveryError);
          throw error;
        }
      }
      return null;
    }
    finally {
      const remaining = buildingSessions.get(cwd) - 1;
      if (remaining) buildingSessions.set(cwd, remaining);
      else buildingSessions.delete(cwd);
    }
  }

  async function open(id, cwd, load, {reservation = null, prepare = null} = {}) {
    const permitted = workspace => matches(cwd, workspace) && allowsWorkspace(workspace);
    while (!stopping && (cwd === undefined || allowsWorkspace(cwd))) {
      if (preparations.has(id) && preparations.get(id) !== reservation) return null;
      const pending = transitionFor(id);
      if (pending) {
        await pending.catch(() => {});
        continue;
      }
      const existing = liveSessions.get(id);
      if (existing) return permitted(existing.session.sessionManager.getCwd()) ? existing : null;
      return withSession(id, cwd, async record => {
        if (record) return permitted(record.session.sessionManager.getCwd()) ? record : null;
        const target = await load();
        if (!target || !permitted(target.cwd)) return null;
        return buildAndPublish(id, target.manager, target.cwd, prepare);
      }, reservation);
    }
    return null;
  }

  function maintainHistory(id, cwd, {remove, blocked}, operation) {
    return withSession(id, cwd, async record => {
      if (blocked() || (record && (record.requests || tasks.busy(record)))) return false;
      if (remove && record) {
        detach(record, false);
        try { await retireSession(record.session, 'quit'); }
        finally { record.phase = 'closed'; }
      }
      return operation();
    });
  }

  function canUse(record, method) {
    if (stopping || !isCurrent(record) || transitionFor(record.session.sessionId)) return false;
    const {sessionManager:manager} = record.session;
    const cwd = manager.getCwd();
    const currentSettings = !staleSessions.has(record) && sessionSettingsVersions.get(record.session) === settingsVersionFor(cwd);
    const currentDefaults = !isBlank(manager) || sessionDefaultVersions.get(record.session) === newChatDefaultsVersion;
    return allowsWorkspace(cwd) && ((currentSettings && currentDefaults) || tasks.busy(record) ||
      (method === 'GET' && record.requests > 0));
  }

  async function ready(record, method) {
    if (canUse(record, method)) return true;
    const id = record.session.sessionId;
    const pending = transitionFor(id);
    if (pending) { await pending.catch(() => {}); return false; }
    if (stopping || !isCurrent(record) || !allowsWorkspace(record.session.sessionManager.getCwd())) return false;
    if (record.requests) await record.requestCompletion.promise;
    else await close(record, {reason:'reload', rebuild:true});
    return false;
  }

  function stopIdleResources() {
    if (stopping) return;
    for (const record of liveSessions.values()) {
      const {session} = record;
      if (!record.retireWhenIdle || record.requests || tasks.busy(record) || preparations.has(session.sessionId) || transitionFor(session.sessionId)) continue;
      void close(record, {reason:'reload', rebuild:!canReopen(session.sessionManager, session)}).catch(onRecoveryError);
    }
  }

  function invalidate(cwd, { retire = false } = {}) {
    if (cwd === undefined) settingsVersion++;
    else workspaceSettingsVersions.set(cwd, (workspaceSettingsVersions.get(cwd) || 0) + 1);
    if (retire) {
      for (const record of liveSessions.values()) {
        if (cwd === undefined || record.session.sessionManager.getCwd() === cwd) record.retireWhenIdle = true;
      }
      stopIdleResources();
    }
  }

  function hasActiveRequests(cwd) {
    return [...liveSessions.values()].some(({requests, session}) => requests && matches(cwd, session.sessionManager.getCwd())) ||
      [...transitions.values()].some(item => item.cwd === undefined || matches(cwd, item.cwd));
  }

  function hasBusySessions(cwd) {
    return (cwd === undefined ? buildingSessions.size > 0 : buildingSessions.has(cwd)) ||
      [...liveSessions.values()].some(record => matches(cwd, record.session.sessionManager.getCwd()) && tasks.busy(record));
  }

  function hasBusyProvider(provider) {
    return [...liveSessions.values()].some(record => {
      if (!tasks.busy(record)) return false;
      const { model } = record.session;
      return !model?.id || model.id === 'unknown' || model.provider === provider || model.api === 'pi-virtual';
    });
  }

  function quiesceResources(cwd) {
    return Promise.all([...liveSessions.values()]
      .filter(record => matches(cwd, record.session.sessionManager.getCwd()))
      .map(record => close(record, {reason:'reload', preserve:true})));
  }

  async function shutdown() {
    stopping = true;
    await Promise.allSettled([...transitions.values()].map(item => item.promise));
    const records = [...liveSessions.values()];
    await Promise.allSettled(records.filter(record => record.streaming).map(record => tasks.stop(record)));
    await Promise.allSettled(records.flatMap(record => record.requestCompletion ? [record.requestCompletion.promise] : []));
    await Promise.allSettled(records.map(record => close(record)));
  }

  return {
    get stopping() { return stopping; },
    get size() { return liveSessions.size; },
    get busyCount() { return [...liveSessions.values()].filter(tasks.busy).length; },
    find:id => liveSessions.get(id), isCurrent, assertCurrent,
    status, runningSessions, outputDrafts, hasActiveRequests, hasBusySessions, hasBusyProvider, quiesceResources, canUse, ready, beginRequest, finishRequest,
    reserve, isPreparing:id => preparations.has(id), preparingSessionIds:() => [...preparations.keys()],
    open, withSession, maintainHistory, invalidate, newChatDefaultsChanged() { newChatDefaultsVersion++; },
    reloadSession:record => staleSessions.add(record),
    hasPendingSettings:record => staleSessions.has(record), stopIdleResources,
    sweepIdle:lifecycle.sweepIdle, evictOverflow:lifecycle.evictOverflow, releaseSelection, reclaimReplacedBlank, shutdown,
  };
}
