const emptyDraft = Object.freeze({text:'', quote:null, mentions:Object.freeze([]), attachments:Object.freeze([])});
const keyFor = ({sessionId, workspaceId}) => sessionId && workspaceId && JSON.stringify([workspaceId, sessionId]);
const hasContent = ({text, quote, mentions, attachments}) => !!(text.trim() || quote || mentions.length || attachments.length);

export function steeringText({text, quote, mentions, attachments}) {
  const message = text.trim();
  if (quote || mentions.length || attachments.length || message.startsWith('/') || /(?:^|\s)@\S/.test(message)) return null;
  return message;
}

export function createComposerDrafts() {
  const drafts = new Map();
  const edits = new Map();
  const records = target => target?.editing ? edits : drafts;

  function read(target) {
    return target && records(target).get(keyFor(target)) || emptyDraft;
  }

  function update(target, patch) {
    const key = target && keyFor(target);
    if (!key) return false;
    const row = {...read(target), ...patch, id:target.sessionId, workspaceId:target.workspaceId, modified:Date.now()};
    const targetRecords = records(target);
    if (hasContent(row)) targetRecords.set(key, row);
    else if (!targetRecords.delete(key)) return false;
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
    const targetRecords = records(target);
    const row = targetRecords.get(key);
    if (!targetRecords.delete(key)) return;
    for (const item of row.attachments) item.controller?.abort();
  }

  function list(workspaceId) {
    return [...drafts.values()].filter(row => row.workspaceId === workspaceId && hasContent(row))
      .sort((a, b) => b.modified - a.modified)
      .map(({id, text, modified, attachments, mentions}) => ({
        id, workspaceId, modified, draft:true, messageCount:0,
        title:text.trim().slice(0, 60) || attachments[0]?.name || mentions[0]?.name || '',
      }));
  }

  return {
    read, update, replaceAttachment, discard, list,
    updateText(target, text) {
      if (read(target).text === text) return false;
      return update(target, {text});
    },
    clear() {
      for (const row of drafts.values()) {
        for (const item of row.attachments) item.controller?.abort();
      }
      drafts.clear();
      edits.clear();
    },
  };
}
