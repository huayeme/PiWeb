import { apiAcknowledged, apiNetworkError, expectApiJson, readApiJson } from './api-json.js';

/**
 * @typedef {object} OutboxItem
 * @property {string} id
 * @property {string} sessionId
 * @property {string} workspaceId
 * @property {string} text
 * @property {Array<{data:string, mimeType?:string}>} images
 * @property {number} timestamp
 * @property {'sending'|'received'|'accepted'|'handled'|'failed'|'unknown'|'queued'} state
 * @property {boolean} [extension]
 * @property {boolean} [steer]
 * @property {boolean} [queue]
 * @property {string[]} [files]
 * @property {string} [runId]
 * @property {string} [branchLeafId]
 * @property {string} [editEntryId]
 * @property {string} [serverEpoch]
 * @property {string} [error]
 * @property {number} [missingImages]
 * @property {HTMLElement} [el]
 */

const keyFor = (id, sessionId, workspaceId) => JSON.stringify([workspaceId, sessionId, id]);
const sessionKey = (sessionId, workspaceId) => keyFor(null, sessionId, workspaceId);
const terminal = new Set(['accepted', 'handled', 'failed', 'unknown', 'queued']);

export const PiChatOutbox = {
  create({request, changed = (/** @type {OutboxItem} */ _item) => {}, timeout = () => AbortSignal.timeout(120000), storageKey = null, storage = null, storageWarning = (/** @type {boolean} */ _textSaved) => {}}) {
    /** @type {Map<string, OutboxItem>} */
    const items = new Map();
    const active = new Map();
    let storageLimited = false;
    let cache = storage;
    if (storageKey) {
      try {
        cache ??= globalThis.sessionStorage;
        for (const item of JSON.parse(cache.getItem(storageKey) || '[]')) {
          if (!item?.id || !item.sessionId || !item.workspaceId || typeof item.text !== 'string' || !Array.isArray(item.images)) continue;
          if (item.state === 'sending' || item.state === 'received') item.state = 'unknown';
          items.set(keyFor(item.id, item.sessionId, item.workspaceId), item);
        }
      } catch {}
    }

    function save() {
      if (!storageKey) return;
      const pending = [...items.values()].map(({el, ...item}) => item);
      try {
        if (pending.length) cache.setItem(storageKey, JSON.stringify(pending));
        else cache.removeItem(storageKey);
        storageLimited = false;
      } catch {
        let textSaved = false;
        try {
          const compact = pending.map(item => {
            const missingImages = item.images.length || item.missingImages || 0;
            return missingImages ? {...item, images:[], missingImages} : item;
          });
          cache.setItem(storageKey, JSON.stringify(compact));
          textSaved = true;
        } catch {}
        if (!storageLimited) storageWarning(textSaved);
        storageLimited = true;
      }
    }

    function update(item, state, error) {
      item.state = state;
      item.error = error;
      save();
      changed(item);
    }

    function receive(delivery, sessionId, workspaceId) {
      const item = items.get(keyFor(delivery.requestId, sessionId, workspaceId));
      if (!item) return false;
      if (delivery.status === 'received') {
        if (item.state === 'sending') update(item, 'received');
      } else if (terminal.has(delivery.status) && !['accepted', 'handled'].includes(item.state)) {
        update(item, delivery.status, delivery.error ?? (item.state === delivery.status ? item.error : undefined));
      }
      return true;
    }

    function canAbandonSteer(id, sessionId, workspaceId) {
      const item = items.get(keyFor(id, sessionId, workspaceId));
      return !item || (item.steer && item.state === 'unknown');
    }

    function abandonSteer(id, sessionId, workspaceId) {
      if (!canAbandonSteer(id, sessionId, workspaceId)) return false;
      const key = keyFor(id, sessionId, workspaceId);
      const item = items.get(key);
      if (item) {
        const scope = sessionKey(sessionId, workspaceId);
        if (active.get(scope) === item) active.delete(scope);
        items.delete(key);
        save();
      }
      return true;
    }

    function recoveryState(item) {
      if (item.steer || active.get(sessionKey(item.sessionId, item.workspaceId)) === item) return null;
      if (!item.text.trim() && !item.images.length) return null;
      if (item.state === 'failed') return 'failed';
      return item.state === 'unknown' || item.state === 'received' ? 'unknown' : null;
    }

    function recoverable({sessionId, workspaceId}) {
      return [...items.values()].flatMap(item => {
        if (item.sessionId !== sessionId || item.workspaceId !== workspaceId) return [];
        const state = recoveryState(item);
        return state ? [{kind:'delivery', requestId:item.id, text:item.text, timestamp:item.timestamp, state}] : [];
      }).sort((a,b) => b.timestamp - a.timestamp);
    }

    function recover({sessionId, workspaceId}, {requestId, state}, restore) {
      const key = keyFor(requestId, sessionId, workspaceId);
      const item = items.get(key);
      if (!item || !state || recoveryState(item) !== state || !restore(item)) return false;
      items.delete(key);
      save();
      return true;
    }

    async function deliver(item) {
      const {id, sessionId, workspaceId} = item;
      const key = keyFor(id, sessionId, workspaceId);
      const scope = sessionKey(sessionId, workspaceId);
      if (items.get(key) !== item || item.missingImages || active.has(scope) ||
        (item.steer ? item.state !== 'sending' : !['sending', 'failed'].includes(item.state))) return false;
      active.set(scope, item);
      update(item, 'sending');
      const headers = {'content-type':'application/json', 'x-session-id':sessionId};
      const body = item.steer
        ? {message:item.text, steer:true, runId:item.runId, sessionId, requestId:id}
        : {message:item.text, images:item.images, extension:item.extension, sessionId, requestId:id,
          ...(item.queue ? {queue:true, runId:item.runId} : {}),
          ...(item.files?.length ? {files:item.files} : {}),
          ...(item.editEntryId ? {editEntryId:item.editEntryId, serverEpoch:item.serverEpoch} : {}),
          ...(item.branchLeafId ? {branchLeafId:item.branchLeafId, serverEpoch:item.serverEpoch} : {})};
      try {
        const response = await request('/api/prompt', {
          method:'POST', headers, signal:timeout(), body:JSON.stringify(body),
        });
        const readDelivery = response.ok ? readApiJson : expectApiJson;
        const delivery = await readDelivery(response, {
          fallback:'error.sendFailed',
          validate:data => apiAcknowledged(data) && (!item.steer || data.requestId === id) &&
            (data.status === 'received' || terminal.has(data.status)),
        });
        // An enqueue acknowledgement can arrive after execution has already reported an outcome.
        if (delivery.status !== 'queued' || ['sending', 'received', 'queued'].includes(item.state)) {
          receive({...delivery, requestId:id}, sessionId, workspaceId);
        }
        return true;
      } catch (error) {
        if (items.get(key) === item && item.state === 'sending') {
          const rejected = error.rejected || (error.status >= 400 && error.status < 500 && error.status !== 408);
          update(item, rejected ? 'failed' : 'unknown', apiNetworkError(error).message);
        }
        return item.state === 'accepted' || item.state === 'handled';
      } finally {
        if (active.get(scope) === item) active.delete(scope);
      }
    }

    return Object.freeze({
      track(item, releaseDraft = () => {}) {
        items.set(keyFor(item.id, item.sessionId, item.workspaceId), item);
        releaseDraft();
        save();
      },
      get:(id, sessionId, workspaceId) => items.get(keyFor(id, sessionId, workspaceId)),
      values:() => items.values(),
      clear() { items.clear(); save(); },
      busy:(sessionId, workspaceId) => active.has(sessionKey(sessionId, workspaceId)) || [...items.values()].some(item =>
        item.sessionId === sessionId && item.workspaceId === workspaceId && (item.state === 'sending' || item.state === 'received')),
      unknown(item) { if (item.state === 'received' || item.state === 'queued') update(item, 'unknown'); },
      receive,
      canAbandonSteer, abandonSteer,
      recoverable, recover,
      forget(id, sessionId, workspaceId) { items.delete(keyFor(id, sessionId, workspaceId)); save(); },
      deliver,
    });
  },
};
