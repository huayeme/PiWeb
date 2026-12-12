import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeJsonFileAtomic } from '../../../core/json-store.mjs';
import { config, normalizeSchedule, advanceSchedule, validateEvent } from './schedule.js';
import { createRunStore } from './store.js';

const scheduleFile = 'tasks.json';
const runsDirectory = 'runs';
const fileMode = 0o600;

export function createScheduler({ directory, execute, now = Date.now, interval = 1000, onRun = () => {} }) {
  const file = path.join(directory, scheduleFile);
  let state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { tasks: [], pending: [] };
  const records = createRunStore(path.join(directory, runsDirectory));
  const save = () => writeJsonFileAtomic(file, state, { mode: fileMode, trailingNewline: false });
  if (state.active && !records.has(state.active.id)) records.put(state.active);
  for (const run of records.all()) {
    if (config.activeStatuses.includes(run.status)) {
      Object.assign(run, { status: 'interrupted', error: 'Service interrupted; not retried automatically', endedAt: now() });
      records.put(run);
    }
  }
  state.active = null;
  save();
  let active = null;
  let timer;

  const get = id => {
    const task = state.tasks.find(item => item.id === id);
    if (!task) throw new Error('Task not found');
    return task;
  };

  function validateGraph(candidate) {
    const rows = state.tasks.filter(item => item.id !== candidate.id).concat(candidate);
    const byId = new Map(rows.map(item => [item.id, item]));
    for (const link of candidate.links) if (!byId.has(link.taskId)) throw new Error('Linked task not found');
    const visiting = new Set();
    const done = new Set();
    const visit = task => {
      if (visiting.has(task.id)) throw new Error('Task links contain a cycle; remove the link back upstream');
      if (done.has(task.id)) return;
      visiting.add(task.id);
      const ids = task.links.map(link => link.taskId);
      if (task.onComplete) ids.push(...rows.filter(item => item.kind === 'hook' && item.event === task.onComplete && item.owner.sessionId === task.owner.sessionId).map(item => item.id));
      for (const id of ids) {
        const next = byId.get(id);
        if (next) visit(next);
      }
      visiting.delete(task.id);
      done.add(task.id);
    };
    rows.forEach(visit);
  }

  function definition(input, owner, old) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > config.nameLength || typeof input.instruction !== 'string' || !input.instruction.trim() || input.instruction.length > config.instructionLength) {
      throw new Error(`Provide a task name (up to ${config.nameLength} characters) and an instruction (up to ${config.instructionLength} characters)`);
    }
    if (!owner || typeof owner.sessionId !== 'string' || !owner.sessionId || typeof owner.cwd !== 'string' || !owner.cwd) throw new Error('Create tasks from a live conversation');
    if (input.onComplete !== undefined && input.onComplete !== null && input.onComplete !== '') validateEvent(input.onComplete);
    const links = input.links ?? [];
    if (!Array.isArray(links) || links.length > config.maxTasks || links.some(link => !link || typeof link.taskId !== 'string' || !config.linkConditions.includes(link.when)) || new Set(links.map(link => link.taskId)).size !== links.length) {
      throw new Error('Invalid linked tasks or trigger conditions');
    }
    const task = {
      ...old,
      ...normalizeSchedule(input, now()),
      id: old?.id || crypto.randomUUID(),
      revision: (old?.revision || 0) + 1,
      name: input.name.trim(),
      instruction: input.instruction,
      onComplete: input.onComplete || null,
      links: links.map(link => ({ taskId: link.taskId, when: link.when })),
      owner: structuredClone(owner),
      createdAt: old?.createdAt ?? now(),
      updatedAt: now(),
      paused: old?.paused ?? false,
      completed: false,
    };
    validateGraph(task);
    return task;
  }

  function create(input, owner) {
    if (state.tasks.length >= config.maxTasks) throw new Error('Task limit reached');
    const task = definition(input, owner);
    state.tasks.unshift(task);
    save();
    return structuredClone(task);
  }

  function edit(id, input) {
    const old = get(id);
    if (input.revision !== old.revision) throw new Error('Task was changed; reopen it before saving');
    const task = definition(input, old.owner, old);
    state.tasks = state.tasks.map(item => (item === old ? task : item));
    save();
    return structuredClone(task);
  }

  function targets(event, sessionId) {
    return state.tasks.filter(task => task.kind === 'hook' && task.event === event && !task.paused && (!sessionId || task.owner.sessionId === sessionId));
  }

  function enqueue(items) {
    if (state.pending.length + items.length > config.maxPending) throw new Error('Event queue is full');
    state.pending.push(...items.map(item => ({ ...item, id: crypto.randomUUID(), payload: structuredClone(item.payload ?? null) })));
    return items.length;
  }

  function complete(task, run, chain) {
    const payload = { taskId: task.id, runId: run.id, status: run.status, result: run.result, error: run.error, sessionId: run.sessionId };
    const ids = new Set(task.onComplete ? targets(task.onComplete, task.owner.sessionId).map(item => item.id) : []);
    for (const link of task.links) if (link.when === 'finished' || link.when === run.status) ids.add(link.taskId);
    const items = [];
    for (const id of ids) {
      if (!state.tasks.some(item => item.id === id)) continue;
      if (chain.includes(id)) {
        run.notificationError = 'Blocked a cyclic trigger: ' + id;
        continue;
      }
      items.push({ taskId: id, payload, chain });
    }
    enqueue(items);
  }

  function run(id, payload = null, { retryOf = null, task = null, chain = [], queuedId = null, automatic = false } = {}) {
    if (active) throw Object.assign(new Error('Another task run is in progress; try again later'), { code: 'TASK_BUSY' });
    const current = task || get(id);
    if (!retryOf && current.paused) throw new Error('Task is paused; resume it first');
    const snapshot = structuredClone(current);
    const controller = new AbortController();
    const waiting = automatic
      ? records.all().find(item => item.status === 'waiting' && item.automatic && item.taskId === id && item.task.revision === snapshot.revision && item.queueId === queuedId && JSON.stringify(item.payload) === JSON.stringify(payload))
      : null;
    const record = {
      id: waiting?.id || crypto.randomUUID(),
      taskId: id,
      name: snapshot.name,
      status: 'running',
      startedAt: waiting?.startedAt ?? now(),
      payload: structuredClone(payload),
      task: snapshot,
      automatic,
      queueId: queuedId,
      ...(retryOf ? { retryOf } : {}),
    };
    const previous = structuredClone(state);
    const advancement = retryOf ? {} : advanceSchedule(current, now());
    const entry = { run: record, controller };
    active = entry;
    Object.assign(current, advancement);
    if (queuedId) state.pending = state.pending.filter(item => item.id !== queuedId);
    state.active = record;
    try {
      save();
      records.put(record);
    } catch (error) {
      state = previous;
      active = null;
      try { save(); } catch (rollback) { console.error('[tasks] rollback failed', rollback); }
      throw error;
    }
    entry.promise = (async () => {
      let deferred = false;
      try {
        const result = await Promise.resolve().then(() => execute(structuredClone(snapshot), structuredClone(payload), {
          signal: controller.signal,
          onStopError: message => {
            record.stopError = message;
            try { records.put(record); save(); } catch (error) { console.error('[tasks] failed to store stop error', error); }
          },
        }));
        controller.signal.throwIfAborted();
        record.result = typeof result === 'object' && result !== null ? String(result.text ?? '') : String(result ?? '');
        if (result?.sessionId) record.sessionId = result.sessionId;
        record.status = 'success';
      } catch (error) {
        if (error.sessionId) record.sessionId = error.sessionId;
        if (error.code === 'TASK_BUSY' && !controller.signal.aborted) {
          const live = state.tasks.find(item => item.id === id);
          if (live && live.revision === snapshot.revision && !retryOf) {
            live.completed = snapshot.completed;
            live.nextAt = snapshot.nextAt;
          }
          if (queuedId && !state.pending.some(item => item.id === queuedId)) {
            const item = previous.pending.find(entry => entry.id === queuedId);
            if (item) state.pending.push(item);
          }
          record.status = 'waiting';
          record.error = error.message;
          deferred = true;
        } else {
          record.status = controller.signal.aborted && !record.stopError ? 'cancelled' : 'failed';
          record.error = controller.signal.aborted
            ? (record.stopError ? 'Stop request failed: ' + record.stopError + '; this run has now ended' : 'Run stopped by the user')
            : error.message;
        }
      } finally {
        record.endedAt = now();
        if (!deferred) {
          try { complete(snapshot, record, [...chain, id]); } catch (error) { record.notificationError = error.message; }
        }
        try {
          records.put(record);
          state.active = null;
          save();
        } finally {
          active = null;
        }
        try { onRun(structuredClone(record)); } catch (error) { console.error('[tasks] run notification failed', error); }
      }
      if (deferred) throw Object.assign(new Error(record.error), { code: 'TASK_BUSY' });
      return structuredClone(record);
    })();
    return entry.promise;
  }

  function launch(id, payload, options) {
    const promise = run(id, payload, options);
    promise.catch(error => { if (error.code !== 'TASK_BUSY') console.error('[tasks]', error); });
    return structuredClone(active.run);
  }

  function retry(runId) {
    const original = records.get(runId);
    if (!original || !config.retryableStatuses.includes(original.status)) throw new Error('Only failed, interrupted, stopped, or waiting runs can be retried');
    return launch(original.taskId, original.payload, { task: original.task, retryOf: runId });
  }

  function stopRun(runId) {
    if (!active || active.run.id !== runId) throw new Error('This run already finished');
    if (!active.controller.signal.aborted) {
      active.run.status = 'stopping';
      records.put(active.run);
      save();
      active.controller.abort();
    }
    return { ok: true, status: 'stopping' };
  }

  function update(id, action) {
    const task = get(id);
    if (action === 'delete') {
      if (active?.run.taskId === id) throw new Error('Stop the active run before deleting the task');
      if (state.tasks.some(item => item.links.some(link => link.taskId === id))) throw new Error('Remove links from other tasks to this task first');
      state.tasks = state.tasks.filter(item => item !== task);
      state.pending = state.pending.filter(item => item.taskId !== id);
    } else if (action === 'pause') task.paused = true;
    else if (action === 'resume') task.paused = false;
    else throw new Error('Invalid action');
    save();
    return { ok: true };
  }

  async function tick() {
    if (active) return;
    for (const item of [...state.pending]) {
      const task = state.tasks.find(candidate => candidate.id === item.taskId);
      if (!task) {
        state.pending = state.pending.filter(pending => pending.id !== item.id);
        save();
        continue;
      }
      if (task.paused) continue;
      try {
        await run(task.id, item.payload, { chain: item.chain ?? [], queuedId: item.id, automatic: true });
        return;
      } catch (error) {
        if (error.code !== 'TASK_BUSY') throw error;
      }
    }
    for (const task of state.tasks.filter(candidate => !candidate.paused && !candidate.completed && candidate.kind !== 'hook' && candidate.nextAt <= now())) {
      try {
        await run(task.id, null, { automatic: true });
        return;
      } catch (error) {
        if (error.code !== 'TASK_BUSY') throw error;
      }
    }
  }

  async function emit(event, payload, sessionId) {
    validateEvent(event);
    const queued = enqueue(targets(event, sessionId).map(task => ({ taskId: task.id, payload })));
    save();
    return { queued };
  }

  const list = (sessionId) => {
    const latest = records.latestByTask();
    const mine = sessionId ? state.tasks.filter(task => task.owner.sessionId === sessionId) : state.tasks;
    return {
      tasks: structuredClone(mine).map(task => ({ ...task, latestRun: latest.get(task.id) ?? null })),
      runs: records.recent(20).filter(run => !sessionId || run.task.owner.sessionId === sessionId),
      pending: structuredClone(state.pending),
      running: active ? structuredClone(active.run) : null,
      historyTasks: [...new Map(records.all().reverse().map(run => [run.taskId, run.name])).entries()].map(([id, name]) => ({ id, name })),
    };
  };

  return {
    create,
    edit,
    run,
    launch,
    retry,
    stopRun,
    update,
    emit,
    tick,
    list,
    metrics() {
      return { tasks: state.tasks.length, pending: state.pending.length, running: Boolean(active) };
    },
    runs: records.all,
    runDetail: records.get,
    start() {
      if (!timer) {
        timer = setInterval(() => tick().catch(console.error), interval);
        timer.unref();
      }
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}
