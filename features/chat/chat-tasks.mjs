import { randomUUID } from 'node:crypto';
import { t } from '../../core/i18n.mjs';

export function createChatTasks({publish = (_record, _event) => {}, onError = _error => {}, onIdle = _record => {}} = {}) {
  const states = new WeakMap();
  const permits = new WeakMap();

  function state(record) {
    const value = states.get(record);
    if (!value) throw new Error(t('error.sessionNotRegistered'));
    return value;
  }

  const runId = value => value.agentRun?.id ?? value.lease?.pendingRunId ?? null;

  function publishRun(record) {
    const value = state(record);
    const {runId, canSteer} = record;
    const changedRun = value.publishedRunId !== runId;
    if (!changedRun && value.publishedCanSteer === canSteer) return;
    value.publishedRunId = runId;
    value.publishedCanSteer = canSteer;
    try {
      if (changedRun) {
        publish(record, {kind:'streaming', value:runId !== null, runId, canSteer});
        if (runId === null) publish(record, {kind:'done'});
      } else publish(record, {kind:'steering', runId, canSteer});
    } catch (error) { onError(error); }
  }

  function attach(record) {
    const value = {
      lease:null, liveMessage:null, agentRun:null, steering:new Map(),
      publishedRunId:null, publishedCanSteer:false,
    };
    states.set(record, value);
    Object.defineProperties(record, {
      streaming:{enumerable:true, get:() => runId(value) !== null},
      runId:{enumerable:true, get:() => runId(value)},
      canSteer:{enumerable:true, get:() => !!(value.agentRun?.acceptsSteering && record.session.canSteer)},
      liveMessage:{enumerable:true, get:() => value.liveMessage === null ? null : structuredClone(value.liveMessage)},
    });
    return record;
  }

  function resume(record) {
    const {session} = record;
    const value = state(record);
    if (!session.runActive || value.agentRun) return;
    const resumedRun = {id:randomUUID(), stopped:false, acceptsSteering:!!session.canSteer};
    value.agentRun = resumedRun;
    value.liveMessage = session.liveAssistant ?? null;
    publishRun(record);
    // Preparation can fail before Pi emits any agent events.
    void session.waitForIdle?.().then(() => {
      if (value.agentRun === resumedRun && !session.runActive) agentEvent(record, {type:'agent_settled'});
    }).catch(onError);
  }

  function busy(record) {
    const {lease, agentRun} = state(record);
    return !!(lease || agentRun) || record.session.isIdle === false;
  }

  function begin(record, kind = 'prompt', startsRun = kind === 'prompt') {
    const value = state(record);
    if (busy(record)) throw Object.assign(new Error(t('error.conversationBusy')), {status:409, code:'TASK_BUSY'});
    const lease = {
      kind, session:record.session, started:false, cancelled:false,
      pendingRunId:startsRun ? randomUUID() : null,
    };
    value.lease = lease;
    const release = () => {
      if (value.lease !== lease) return;
      value.lease = null;
      publishRun(record);
      if (!busy(record)) onIdle(record);
    };
    permits.set(release, {record, lease});
    publishRun(record);
    return release;
  }

  const beginPrompt = (record, {extension = false} = {}) => begin(record, 'prompt', !extension);

  function assertPermit(record, permit, kind) {
    const granted = permits.get(permit);
    const {lease} = state(record);
    if (!granted || granted.record !== record || granted.lease !== lease || lease.kind !== kind || record.session !== lease.session) {
      throw new Error(t('error.taskTicketInvalid'));
    }
  }

  function claim(record, permit, kind) {
    assertPermit(record, permit, kind);
    const {lease} = state(record);
    if (lease.started) throw new Error(t('error.taskAlreadyStarted'));
    lease.started = true;
  }

  function cancelled(record, permit) {
    const granted = permits.get(permit);
    return granted?.record === record && !!granted.lease.cancelled;
  }

  function prompt(record, permit, text, options) {
    claim(record, permit, 'prompt');
    if (cancelled(record, permit)) throw new Error(t('chat.stopped'));
    return record.session.prompt(text, {
      ...options,
      preflightResult(result) {
        options?.preflightResult?.(result);
        if (result === 'started' && cancelled(record, permit)) void record.session.abort().catch(() => {});
      },
    });
  }

  function compact(record, permit, instructions) {
    claim(record, permit, 'compaction');
    if (cancelled(record, permit)) throw new Error(t('session.compactionCancelled'));
    return record.session.compact(instructions);
  }

  const steerRun = record => record.canSteer ? record.runId : null;

  function steer(record, runId, text, {validate, recheck, queued, dropped}) {
    function check() {
      validate();
      if (steerRun(record) !== runId) throw Object.assign(new Error(t('error.steerNotRunning')), {status:409});
    }
    check();
    return record.session.steer(text, {
      validate:check,
      recheck,
      onQueued(message) {
        queued(message);
        state(record).steering.set(message, dropped);
      },
    });
  }

  function clearSteering(record, settled = false) {
    const {steering} = state(record);
    if (!steering.size) return;
    const removed = record.session.removeSteering(steering);
    // An item already taken out of the native queue can still reach message_end
    // during abort. Keep its receipt alive until Pi has settled.
    for (const message of settled ? steering.keys() : removed) {
      const dropped = steering.get(message);
      steering.delete(message);
      dropped();
    }
  }

  function userPersisted(record, entry) { state(record).steering.delete(entry.message); }
  function live(record, message) { state(record).liveMessage = message; }

  function agentEvent(record, event) {
    const value = state(record);
    if (event.type === 'compaction_start' && event.reason === 'manual' && value.lease?.kind === 'compaction') {
      if (value.lease.cancelled) record.session.abortCompaction?.();
      return;
    }
    if (event.type === 'agent_start') {
      if (!value.agentRun) {
        const pending = value.lease?.pendingRunId;
        value.agentRun = {id:pending ?? randomUUID(), stopped:!!pending && value.lease.cancelled, acceptsSteering:false};
        if (pending) value.lease.pendingRunId = null;
      }
      value.agentRun.acceptsSteering = !value.agentRun.stopped;
    } else if (event.type === 'agent_end') {
      if (value.agentRun) value.agentRun.acceptsSteering = false;
    } else if (event.type === 'agent_settled') {
      value.agentRun = null;
      value.liveMessage = null;
      clearSteering(record, true);
    } else return;
    publishRun(record);
    if (event.type === 'agent_settled' && !busy(record)) onIdle(record);
  }

  async function stop(record) {
    const value = state(record);
    const {lease} = value;
    if (value.agentRun) {
      value.agentRun.stopped = true;
      value.agentRun.acceptsSteering = false;
      publishRun(record);
    }
    if (lease) lease.cancelled = true;
    if (lease?.kind === 'compaction' && !value.agentRun) {
      record.session.abortCompaction?.();
      return;
    }
    if (lease?.kind === 'fork') value.lease = null;
    try { clearSteering(record); }
    finally {
      record.session.abortCompaction?.();
      await record.session.abort();
    }
  }

  return Object.freeze({
    attach, resume, busy, begin, beginPrompt, cancelled, assertPermit, claim, prompt, compact,
    steerRun, steer, userPersisted, live, agentEvent, stop,
  });
}
