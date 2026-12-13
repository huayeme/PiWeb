import { apiAcknowledged, apiNetworkError, expectApiJson } from './api-json.js';

const keyFor = (id, sessionId) => JSON.stringify([sessionId, id]);
const terminal = new Set(['accepted', 'handled', 'failed', 'unknown']);

export const PiChatOutbox = {
  create({request, changed = (/** @type {object} */ _item) => {}, timeout = () => AbortSignal.timeout(120000), storageKey = null, storage = null, storageWarning = (/** @type {boolean} */ _textSaved) => {}}) {
    const items = new Map();
    const active = new Set();
    let storageLimited = false;
    let cache = storage;
    if (storageKey) {
      try {
        cache ??= globalThis.sessionStorage;
        for (const item of JSON.parse(cache.getItem(storageKey) || '[]')) {
          if (item.state === 'sending' || item.state === 'received') item.state = 'unknown';
          items.set(keyFor(item.id, item.sessionId), item);
        }
      } catch {}
    }

    function save() {
      if (!storageKey) return;
      const pending = [...items.values()].map(({el, ...item}) => item);
      try {
        cache.setItem(storageKey, JSON.stringify(pending));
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

    function receive(delivery, sessionId) {
      const item = items.get(keyFor(delivery.requestId, sessionId));
      if (!item || item.sessionId !== sessionId) return false;
      if (delivery.status === 'received') {
        if (item.state === 'sending') update(item, 'received');
      } else if (terminal.has(delivery.status) && !['accepted', 'handled'].includes(item.state)) {
        update(item, delivery.status, delivery.error ?? (item.state === delivery.status ? item.error : undefined));
      }
      return true;
    }

    async function deliver(item) {
      if (item.missingImages || !['sending', 'failed'].includes(item.state) || active.has(item.sessionId)) return false;
      active.add(item.sessionId);
      update(item, 'sending');
      const headers = {'content-type':'application/json', 'x-session-id':item.sessionId};
      try {
        const response = await request('/api/prompt', {
          method:'POST', headers, signal:timeout(),
          body:JSON.stringify({message:item.text, images:item.images, extension:item.extension, sessionId:item.sessionId, requestId:item.id}),
        });
        const delivery = await expectApiJson(response, {
          fallback:'error.sendFailed',
          validate:data => apiAcknowledged(data) && (data.status === 'received' || terminal.has(data.status)),
        });
        receive({...delivery, requestId:item.id}, item.sessionId);
        return true;
      } catch (error) {
        if (item.state === 'sending') {
          const rejected = error.rejected || (error.status >= 400 && error.status < 500 && error.status !== 408);
          update(item, rejected ? 'failed' : 'unknown', apiNetworkError(error).message);
        }
        return item.state === 'accepted' || item.state === 'handled';
      } finally {
        active.delete(item.sessionId);
      }
    }

    return Object.freeze({
      track(item) { items.set(keyFor(item.id, item.sessionId), item); save(); },
      get:(id, sessionId) => items.get(keyFor(id, sessionId)),
      values:() => items.values(),
      busy:sessionId => active.has(sessionId) || [...items.values()].some(item =>
        item.sessionId === sessionId && (item.state === 'sending' || item.state === 'received')),
      unknown(item) { if (item.state === 'received') update(item, 'unknown'); },
      receive,
      forget(id, sessionId) { items.delete(keyFor(id, sessionId)); save(); },
      deliver,
    });
  },
};
