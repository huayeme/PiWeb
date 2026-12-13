const emptyDraft = Object.freeze({text:'', quote:null, mentions:Object.freeze([]), attachments:Object.freeze([]), incomplete:false, steerId:null});
const keyFor = ({sessionId, workspaceId}) => sessionId && workspaceId && JSON.stringify([workspaceId, sessionId]);

export function steeringText({text, quote, mentions, attachments}) {
  const message = text.trim();
  if (quote || mentions.length || attachments.length || message.startsWith('/') || /(?:^|\s)@\S/.test(message)) return null;
  return message;
}

// Unsent input belongs to this tab. Only a submitted prompt moves into the outbox.
export function createComposerDrafts({key, storage = /** @type {Storage} */ (null), warn = () => {}}) {
  const drafts = new Map();
  let closed = false, dirty = false, warned = false, revision = 0, timer;
  try {
    storage ??= globalThis.sessionStorage;
    for (const row of JSON.parse(storage.getItem(key) || '[]')) {
      if (typeof row?.id !== 'string' || typeof row.workspaceId !== 'string' || typeof row.text !== 'string'
        || !Array.isArray(row.mentions) || !Array.isArray(row.attachments)) continue;
      drafts.set(keyFor({sessionId:row.id, workspaceId:row.workspaceId}), {...emptyDraft, ...row, revision:++revision});
    }
  } catch {}

  function flush() {
    clearTimeout(timer);
    if (!dirty || closed) return;
    const rows = [...drafts.values()].map(({revision:_revision, ...row}) => {
      const attachments = row.attachments.filter(item => item.state === 'ready')
        .map(({kind, name, path, data, mimeType}) => ({kind, name, path, data, mimeType, state:'ready'}));
      return {...row, attachments, incomplete:row.incomplete || attachments.length !== row.attachments.length};
    });
    try {
      if (rows.length) storage.setItem(key, JSON.stringify(rows));
      else storage.removeItem(key);
      dirty = warned = false;
    } catch {
      try {
        const compact = rows.map(row => {
          const attachments = row.attachments.filter(item => item.kind === 'file');
          const quote = row.quote && {...row.quote, images:[]};
          return {...row, attachments, quote, incomplete:row.incomplete ||
            attachments.length !== row.attachments.length || !!row.quote?.images?.length};
        });
        storage.setItem(key, JSON.stringify(compact));
      } catch {}
      if (!warned) warn();
      warned = true;
    }
  }

  function schedule() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }

  function read(target) {
    return target && drafts.get(keyFor(target)) || emptyDraft;
  }

  function update(target, patch) {
    const key = target && keyFor(target);
    if (closed || !key) return false;
    const row = {...read(target), ...patch, id:target.sessionId, workspaceId:target.workspaceId, modified:Date.now(), revision:++revision};
    if (row.text || row.quote || row.mentions.length || row.attachments.length || row.incomplete) drafts.set(key, row);
    else if (!drafts.delete(key)) return false;
    schedule();
    return true;
  }

  function replaceAttachment(target, item, replacement) {
    const attachments = read(target).attachments;
    const index = attachments.indexOf(item);
    if (index === -1) return false;
    const next = attachments.slice();
    if (replacement) next[index] = replacement;
    else next.splice(index, 1);
    if (!update(target, {attachments:next})) return false;
    if (!replacement) item.controller?.abort();
    return true;
  }

  function discard(target) {
    const key = target && keyFor(target);
    const row = drafts.get(key);
    if (!drafts.delete(key)) return;
    for (const item of row.attachments) item.controller?.abort();
    dirty = true;
    flush();
  }

  function canRecover(source) {
    const row = read(source);
    return !closed && !row.steerId && row.attachments.every(item => item.state === 'ready') &&
      Boolean(row.text.trim() || row.quote || row.mentions.length || row.attachments.length);
  }

  function recover(source, target) {
    if (!canRecover(source) || source.workspaceId !== target?.workspaceId) return false;
    const destination = keyFor(target);
    if (!destination || drafts.has(destination)) return false;
    const row = read(source);
    drafts.set(destination, {...row, id:target.sessionId, modified:Date.now(), revision:++revision});
    drafts.delete(keyFor(source));
    dirty = true;
    flush();
    return true;
  }

  function list(workspaceId) {
    return [...drafts.values()].filter(row => row.workspaceId === workspaceId)
      .sort((a, b) => b.modified - a.modified)
      .map(({id, text, modified, attachments, mentions}) => ({
        id, workspaceId, modified, draft:true, messageCount:0,
        title:text.trim().slice(0, 60) || attachments[0]?.name || mentions[0]?.name || '',
      }));
  }

  function releaseSteer(target, id, discardText = false) {
    if (!id || read(target).steerId !== id) return false;
    if (!update(target, discardText ? {text:'', steerId:null} : {steerId:null})) return false;
    flush();
    return true;
  }

  return {
    read, update, replaceAttachment, flush, discard, list, canRecover, recover, releaseSteer,
    updateText(target, text) {
      const previous = read(target);
      if (previous.text === text || !update(target, {text, steerId:null})) return null;
      return previous.steerId;
    },
    beginSteer(target, requestId) {
      if (read(target).steerId || !update(target, {steerId:requestId})) return false;
      flush();
      return true;
    },
    settleSteer(item) {
      const accepted = item.state === 'accepted' || item.state === 'handled';
      if (!accepted && item.state !== 'failed') return false;
      return releaseSteer(item, item.id, accepted);
    },
    clear() {
      closed = true;
      clearTimeout(timer);
      for (const row of drafts.values()) {
        for (const item of row.attachments) item.controller?.abort();
      }
      drafts.clear();
      try { storage.removeItem(key); } catch {}
    },
  };
}
