export const promptReceiptType = 'PiWeb-prompt-receipt';
const recentLimit = 2000;
const snapshotLimit = 100;

function storedReceipts(manager) {
  return (manager.getEntries?.() ?? []).filter(entry => entry.type === 'custom' && entry.customType === promptReceiptType)
    .map(entry => entry.data).filter(data => data?.sessionId === manager.getSessionId() && typeof data.requestId === 'string');
}

export function createPromptReceipts({emit, onError, onChanged, rememberFailure = _record => false}) {
  const active = new WeakMap();
  const recent = new Map();
  const keyFor = (record, id) => `${record.session.sessionId}:${id}`;

  function find(record, id) {
    if (!id) return null;
    const pending = active.get(record);
    if (pending?.requestId === id) return pending;
    return recent.get(keyFor(record, id)) ??
      storedReceipts(record.session.sessionManager).findLast(receipt => receipt.requestId === id);
  }

  function begin(record, requestId) {
    const delivery = {requestId, status:'received'};
    active.set(record, delivery);
    return delivery;
  }

  function publish(record, delivery, status, details = {}) {
    const receipt = {sessionId:record.session.sessionId, requestId:delivery.requestId, status, ...details};
    Object.assign(delivery, receipt);
    if (receipt.requestId) {
      const key = keyFor(record, receipt.requestId);
      recent.delete(key);
      recent.set(key, receipt);
      if (recent.size > recentLimit) recent.delete(recent.keys().next().value);
      const persisted = status === 'accepted' || status === 'handled' || (status === 'failed' && rememberFailure(record));
      if (persisted) {
        const stored = {...receipt, error:undefined};
        try { record.session.sessionManager.appendCustomEntry?.(promptReceiptType, stored); }
        catch (error) { onError(error); }
      }
      emit(record, {kind:'prompt-delivery', delivery:receipt});
      if (persisted) onChanged(record);
    }
  }

  function preflight(record, delivery, result) {
    if (result === 'handled') publish(record, delivery, 'handled');
    if (result === 'started' || result === 'queued') {
      delivery.started = true;
      // This marker is flushed no later than the first user entry. A crash between
      // that entry and its receipt must not turn an uncertain send into a fresh one.
      if (delivery.requestId) {
        try { record.session.sessionManager.appendCustomEntry?.(promptReceiptType, {sessionId:record.session.sessionId, requestId:delivery.requestId, status:'unknown'}); }
        catch (error) { onError(error); }
        onChanged(record);
      }
    }
  }

  function userPersisted(record, entry) {
    const delivery = active.get(record);
    if (delivery?.started && delivery.status === 'received') {
      publish(record, delivery, 'accepted', {entryId:entry.id});
    }
    const {content, timestamp} = entry.message;
    const blocks = Array.isArray(content) ? content : [{type:'text', text:content}];
    emit(record, {kind:'user', message:{
      requestId:delivery?.entryId === entry.id ? delivery.requestId : null,
      entryId:entry.id, content:blocks.filter(block => block.type === 'text').map(block => block.text).join(''),
      images:blocks.filter(block => block.type === 'image'), timestamp,
    }});
  }

  function settle(record, delivery, error) {
    if (active.get(record) !== delivery) return;
    try {
      if (delivery.status !== 'received') return;
      publish(record, delivery, error && !delivery.started ? 'failed' : 'unknown', error ? {error} : {});
    } finally {
      active.delete(record);
    }
  }

  function snapshot(record) {
    const manager = record.session.sessionManager;
    const saved = storedReceipts(manager);
    const entryRequests = new Map(saved.filter(receipt => receipt.entryId).map(receipt => [receipt.entryId, receipt.requestId]));
    const prefix = `${record.session.sessionId}:`;
    const deliveries = new Map(saved.slice(-snapshotLimit).map(receipt => [receipt.requestId, receipt]));
    for (const [key, receipt] of recent) {
      if (!key.startsWith(prefix)) continue;
      deliveries.set(receipt.requestId, receipt);
      if (receipt.entryId) entryRequests.set(receipt.entryId, receipt.requestId);
    }
    const pending = active.get(record);
    if (pending?.requestId) deliveries.set(pending.requestId, {requestId:pending.requestId, status:pending.status});
    return {
      entryRequests,
      deliveries:[...deliveries.values()].slice(-snapshotLimit)
        .map(({requestId, status, entryId, error}) => ({requestId, status, entryId, error})),
    };
  }

  return {find, begin, preflight, userPersisted, settle, snapshot};
}
