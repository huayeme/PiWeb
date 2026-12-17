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

  function displayText(text, files = []) {
    if (!files?.length) return String(text || '').trim();
    const paths = new Set(files);
    return String(text || '').split('\n').filter(line => !paths.has(line)).join('\n').trim();
  }

  function summarize(item, index, queue) {
    const { text = '', images = [], files = [] } = item.prompt;
    const body = displayText(text, files);
    const trimmed = String(text || '').trim();
    const canSteer = !!trimmed && !trimmed.startsWith('/') && !images.length && !files.length;
    return {
      requestId: item.requestId,
      text: body.slice(0, 300),
      imageCount: images.length,
      fileCount: files.length,
      canSteer,
      blocked: Boolean(index === 0 && queue.error && !queue.running),
    };
  }

  function state(id) {
    const queue = queues.get(id);
    if (!queue) return {count:0, paused:false, error:null, items:[]};
    const pending = queue.items.slice(queue.running ? 1 : 0);
    return {
      count: pending.length,
      paused: queue.paused,
      error: queue.error,
      items: pending.map((item, index) => summarize(item, index, queue)),
      ...(queue.error && !queue.running ? {blockedId:queue.items[0]?.requestId} : {}),
    };
  }

  const view = record => state(key(record));
  const update = (id, queue) => emit(id, queue.cwd, {kind:'queue', queue:state(id)});

  function block(id, queue, message) {
    queue.paused = true;
    queue.error = message;
    update(id, queue);
  }

  function schedule(id) {
    if (closed || scheduled.has(id) || !queues.get(id)?.items.length || queues.get(id).paused) return;
    scheduled.add(id);
    setImmediate(async () => {
      let consumed = false;
      let opened = false;
      const queue = queues.get(id);
      try {
        if (closed || !queue || queue.paused) return;
        await runInSession(id, queue.cwd, async record => {
          opened = true;
          if (closed || queue.paused) return;
          const item = queue.items[0];
          if (!item) return;
          let execute;
          try { execute = await start(record, item, () => !closed && !queue.paused); }
          catch (error) {
            if (error.code === 'TASK_BUSY') return;
            block(id, queue, error.message);
            if (!error.status || error.status >= 500) onError(error);
            return;
          }
          if (!execute) return;
          queue.running = true;
          update(id, queue);
          let result;
          try { result = await execute(); }
          finally {
            if (!closed) {
              queue.running = false;
              const {failure, fromLeafId, nextLeafId} = result ?? {};
              if (fromLeafId && nextLeafId && nextLeafId !== fromLeafId) {
                for (const pending of queue.items) {
                  if (pending.prompt.branchLeafId === fromLeafId) pending.prompt.branchLeafId = nextLeafId;
                }
              }
              if (failure) {
                block(id, queue, failure);
              } else {
                removeHead(id, queue);
                consumed = true;
                update(id, queue);
              }
            }
          }
        });
      } catch (error) {
        if (!opened && !closed && queue?.items.length) block(id, queue, t('chat.queueSessionUnavailable'));
        onError(error);
      }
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
      update(id, queue);
      schedule(id);
    },
    pause(record, runId) {
      stopped.set(record.session.sessionManager, runId);
      const id = key(record), queue = queues.get(id);
      if (!queue) return;
      queue.paused = true;
      update(id, queue);
    },
    peek(id, requestId) {
      const queue = queues.get(id);
      if (!queue || typeof requestId !== 'string') return null;
      const start = queue.running ? 1 : 0;
      const index = queue.items.findIndex((item, i) => i >= start && item.requestId === requestId);
      return index >= 0 ? queue.items[index] : null;
    },
    remove(id, requestId, discarded) {
      const queue = queues.get(id);
      const start = queue?.running ? 1 : 0;
      const index = queue && typeof requestId === 'string'
        ? queue.items.findIndex((item, i) => i >= start && item.requestId === requestId) : -1;
      if (index < 0) throw fail('chat.queueChanged');
      const [removed] = queue.items.splice(index, 1);
      totalBytes -= removed.bytes;
      if (index === 0) queue.error = null;
      if (!queue.items.length) queues.delete(id);
      update(id, queue);
      emit(id, queue.cwd, {kind:'prompt-delivery', delivery:discarded(id, requestId)});
      return state(id);
    },
    discardBlocked(id, requestId, discarded) {
      const queue = queues.get(id);
      if (!queue?.paused || !queue.error || queue.running || typeof requestId !== 'string' ||
          queue.items[0]?.requestId !== requestId) throw fail('chat.queueChanged');
      removeHead(id, queue);
      queue.error = null;
      update(id, queue);
      emit(id, queue.cwd, {kind:'prompt-delivery', delivery:discarded(id, requestId)});
      return state(id);
    },
    resume(id) {
      const queue = queues.get(id);
      if (queue) {
        queue.paused = false;
        queue.error = null;
        update(id, queue);
        schedule(id);
      }
      return state(id);
    },
    idle:record => schedule(key(record)),
    close() {
      closed = true;
      queues.clear();
      totalBytes = 0;
    },
  };
}
