import { randomUUID } from 'node:crypto';
import { t } from '../../core/i18n.mjs';

export function createChatTasks() {
  const states = new WeakMap();
  const permits = new WeakMap();

  function state(record) {
    const value = states.get(record);
    if (!value) throw new Error(t('error.sessionNotRegistered'));
    return value;
  }

  function attach(record) {
    const value = {
      lease:null, liveMessage:null, agentRunning:false, agentRunId:null,
      acceptsSteering:false, steering:new Map(),
    };
    states.set(record, value);
    Object.defineProperties(record, {
      streaming:{enumerable:true, get:() => value.agentRunning || value.lease?.kind === 'prompt'},
      runId:{enumerable:true, get:() => value.agentRunId ?? value.lease?.runId ?? null},
      liveMessage:{enumerable:true, get:() => value.liveMessage === null ? null : structuredClone(value.liveMessage)},
    });
    return record;
  }

  function busy(record) {
    return !!state(record).lease || record.session.isIdle === false;
  }

  function begin(record, kind = 'prompt') {
    const value = state(record);
    if (busy(record)) throw Object.assign(new Error(t('error.conversationBusy')), {status:409, code:'TASK_BUSY'});
    const lease = {
      kind, session:record.session, started:false, cancelled:false, settled:false,
      runId:kind === 'prompt' ? randomUUID() : null,
    };
    value.lease = lease;
    const release = () => { if (value.lease === lease) value.lease = null; };
    permits.set(release, {record, lease});
    return release;
  }

  const beginPrompt = record => begin(record, 'prompt');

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

  function steerRun(record) {
    const {agentRunId, acceptsSteering, lease} = state(record);
    return acceptsSteering && !lease?.cancelled && !lease?.settled && record.session.canSteer ? agentRunId : null;
  }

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
    const before = record.streaming;
    const value = state(record);
    if (event.type === 'agent_start') {
      value.agentRunId ??= value.lease?.runId ?? randomUUID();
      value.agentRunning = true;
      value.acceptsSteering = true;
    } else if (event.type === 'agent_end') {
      value.acceptsSteering = false;
    } else if (event.type === 'agent_settled') {
      value.acceptsSteering = value.agentRunning = false;
      value.agentRunId = null;
      if (value.lease) value.lease.settled = true;
      clearSteering(record, true);
    }
    return before !== record.streaming;
  }

  async function stop(record) {
    const value = state(record);
    const {lease} = value;
    value.acceptsSteering = false;
    if (lease) lease.cancelled = true;
    if (lease?.kind === 'fork') value.lease = null;
    try { clearSteering(record); }
    finally {
      record.session.abortCompaction?.();
      await record.session.abort();
    }
  }

  return Object.freeze({
    attach, busy, begin, beginPrompt, cancelled, assertPermit, claim, prompt,
    steerRun, steer, userPersisted, live, agentEvent, stop,
  });
}
