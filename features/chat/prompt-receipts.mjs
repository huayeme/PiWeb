export const promptReceiptType = 'PiWeb-prompt-receipt';
const recentLimit = 2000;
const snapshotLimit = 100;

function storedReceipts(manager) {
  return (manager.getEntries?.() ?? []).filter(entry => entry.type === 'custom' && entry.customType === promptReceiptType)
    .map(entry => entry.data).filter(data => data?.sessionId === manager.getSessionId() && typeof data.requestId === 'string');
}

export function createPromptReceipts({emit, onError, onChanged, rememberFailure = _record => false}) {
  const active = new WeakMap();
  const steering = new WeakMap();
  const steeredMessages = new WeakMap();
  const recent = new Map();
  const keyFor = (record, id) => `${record.session.sessionId}:${id}`;

  function remember(receipt) {
    const key = `${receipt.sessionId}:${receipt.requestId}`;
    recent.delete(key);
    recent.set(key, receipt);
    if (recent.size > recentLimit) recent.delete(recent.keys().next().value);
    return receipt;
  }

  function find(record, id) {
    if (!id) return null;
    const pending = active.get(record);
    if (pending?.requestId === id) return pending;
    return steering.get(record)?.get(id) ?? recent.get(keyFor(record, id)) ??
      storedReceipts(record.session.sessionManager).findLast(receipt => receipt.requestId === id);
  }

  function begin(record, requestId) {
    const delivery = {requestId, status:'received'};
    active.set(record, delivery);
    return delivery;
  }

  function publish(record, delivery, status, details = {}) {
    const receipt = {sessionId:record.session.sessionId, requestId:delivery.requestId, status, ...details,
      ...(delivery.steer ? {steer:true, runId:delivery.runId} : {})};
    Object.assign(delivery, receipt);
    if (receipt.requestId) {
      remember(receipt);
      const persisted = status === 'accepted' || status === 'handled' ||
        (status === 'failed' && (delivery.steer || rememberFailure(record)));
      if (persisted) {
        const stored = {...receipt, error:undefined};
        try { record.session.sessionManager.appendCustomEntry?.(promptReceiptType, stored); }
        catch (error) { onError(error); }
      }
      emit(record, {kind:'prompt-delivery', delivery:receipt});
      if (persisted) onChanged(record);
    }
  }

  function rememberUnknown(record, delivery) {
    if (!delivery.requestId) return;
    const marker = {sessionId:record.session.sessionId, requestId:delivery.requestId, status:'unknown',
      ...(delivery.steer ? {steer:true, runId:delivery.runId} : {})};
    try { record.session.sessionManager.appendCustomEntry?.(promptReceiptType, marker); }
    catch (error) {
      onError(error);
      if (delivery.steer) throw error;
    }
    onChanged(record);
  }

  function preflight(record, delivery, result) {
    if (result === 'handled') publish(record, delivery, 'handled');
    if (result === 'started' || result === 'queued') {
      delivery.started = true;
      // This marker is flushed no later than the first user entry. A crash between
      // that entry and its receipt must not turn an uncertain send into a fresh one.
      rememberUnknown(record, delivery);
    }
  }

  function beginSteer(record, requestId, runId) {
    const delivery = {requestId, runId, steer:true, status:'received'};
    // Native input hooks may handle the request before any user entry exists.
    rememberUnknown(record, delivery);
    let pending = steering.get(record);
    if (!pending) {
      pending = new Map();
      steering.set(record, pending);
    }
    pending.set(requestId, delivery);
    return delivery;
  }

  function queuedSteer(delivery, message) {
    steeredMessages.set(message, delivery);
  }

  function finishSteer(record, delivery, status, details) {
    if (!steering.get(record)?.delete(delivery.requestId)) return;
    publish(record, delivery, status, details);
  }

  function userPersisted(record, entry) {
    const steered = steeredMessages.get(entry.message);
    const delivery = steered ?? active.get(record);
    if (steered) {
      finishSteer(record, steered, 'accepted', {entryId:entry.id});
    } else if (delivery?.started && delivery.status === 'received') {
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

  function settle(record, delivery, error, queued = false) {
    if (active.get(record) !== delivery) return;
    try {
      if (delivery.status !== 'received') return;
      const unsent = error && !delivery.started;
      if (unsent && queued) return error;
      publish(record, delivery, unsent ? 'failed' : 'unknown', error ? {error} : {});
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
    if (pending?.requestId) deliveries.set(pending.requestId, pending);
    for (const delivery of steering.get(record)?.values() ?? []) deliveries.set(delivery.requestId, delivery);
    return {
      entryRequests,
      deliveries:[...deliveries.values()].slice(-snapshotLimit)
        .map(({requestId, status, entryId, error, steer, runId}) => ({requestId, status, entryId, error,
          ...(steer ? {steer:true, runId} : {})})),
    };
  }

  return {find, begin, preflight, beginSteer, queuedSteer, finishSteer, userPersisted, settle, snapshot,
    // Cancellation only changes the in-memory queue, whose lifetime is the service process.
    discardQueued: (sessionId, requestId) => remember({sessionId, requestId, status:'handled'})};
}
