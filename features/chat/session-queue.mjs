import {t} from '../../core/i18n.mjs';
import {PiChatRules} from '../../shared/chat-rules.js';

const fail = (key, status = 409) => Object.assign(new Error(t(key)), {status});

export function createSessionQueue({runInSession, start, emit, onError}) {
  const queues = new Map();
  const scheduled = new Set();
  const stopped = new WeakMap();
  const key = record => record.session.sessionId;
  let totalBytes = 0;
  let closed = false;

  function view(record) {
    const queue = queues.get(key(record));
    if (!queue) return {count:0, paused:false, error:null};
    return {count:queue.items.length - Number(!!queue.running), paused:queue.paused, error:queue.error,
      ...(queue.error && !queue.running ? {blockedId:queue.items[0]?.requestId} : {})};
  }

  function update(record) { emit(record, {kind:'queue', queue:view(record)}); }

  function schedule(id) {
    if (closed || scheduled.has(id) || !queues.get(id)?.items.length || queues.get(id).paused) return;
    scheduled.add(id);
    setImmediate(async () => {
      let consumed = false;
      try {
        const queue = queues.get(id);
        if (closed || !queue || queue.paused) return;
        await runInSession(id, queue.cwd, async record => {
          if (closed || queue.paused) return;
          const item = queue.items[0];
          if (!item) return;
          let execute;
          try { execute = await start(record, item, () => !closed && !queue.paused); }
          catch (error) {
            if (error.code === 'TASK_BUSY') return;
            queue.paused = true;
            queue.error = error.message;
            update(record);
            if (!error.status || error.status >= 500) onError(error);
            return;
          }
          if (!execute) return;
          queue.running = true;
          update(record);
          let failure;
          try { failure = await execute(); }
          finally {
            if (!closed) {
              queue.running = false;
              if (failure) {
                queue.paused = true;
                queue.error = failure;
              } else {
                removeHead(id, queue);
                consumed = true;
              }
              update(record);
            }
          }
        });
      } catch (error) { onError(error); }
      finally {
        scheduled.delete(id);
        if (consumed) schedule(id);
      }
    });
  }

  function find(record, id) {
    return queues.get(key(record))?.items.some(item => item.requestId === id) ?? false;
  }

  function removeHead(id, queue) {
    totalBytes -= queue.items.shift().bytes;
    if (!queue.items.length) queues.delete(id);
  }

  return {
    view, find,
    pending:id => !!queues.get(id)?.items.length,
    protects:file => [...queues.values()].some(queue => queue.items.some(item => item.prompt.files?.includes(file))),
    receipts(record) {
      const queue = queues.get(key(record));
      return (queue?.items.slice(queue.running ? 1 : 0) ?? []).map(item => ({requestId:item.requestId, status:'queued'}));
    },
    insert(record, requestId, prompt, runId) {
      if (closed) throw fail('chat.queueUnavailable');
      const id = key(record);
      if (find(record, requestId)) return;
      let queue = queues.get(id);
      const bytes = 1024 + Buffer.byteLength(prompt.text) + prompt.images.reduce((sum, image) => sum + Buffer.byteLength(image.data), 0);
      if ((queue?.items.length ?? 0) >= 100 || totalBytes + bytes > PiChatRules.maxPromptJsonBytes * 4) throw fail('chat.queueFull', 413);
      if (!queue) {
        const manager = record.session.sessionManager;
        queue = {cwd:manager.getCwd(), items:[], paused:!!runId && stopped.get(manager) === runId, error:null};
        queues.set(id, queue);
      }
      queue.items.push({requestId, prompt, bytes});
      totalBytes += bytes;
      update(record);
      schedule(id);
    },
    pause(record, runId) {
      stopped.set(record.session.sessionManager, runId);
      const queue = queues.get(key(record));
      if (!queue) return;
      queue.paused = true;
      update(record);
    },
    discardBlocked(record, requestId) {
      const id = key(record), queue = queues.get(id);
      if (!queue?.paused || !queue.error || queue.running || typeof requestId !== 'string' ||
          queue.items[0]?.requestId !== requestId) throw fail('chat.queueChanged');
      removeHead(id, queue);
      queue.error = null;
      update(record);
      return view(record);
    },
    resume(record) {
      const id = key(record);
      const queue = queues.get(id);
      if (queue) {
        queue.paused = false;
        queue.error = null;
        update(record);
        schedule(id);
      }
      return view(record);
    },
    idle:record => schedule(key(record)),
    close() {
      closed = true;
      queues.clear();
      totalBytes = 0;
    },
  };
}
