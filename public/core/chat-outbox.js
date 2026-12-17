import { apiAcknowledged, apiNetworkError, expectApiJson, readApiJson } from './api-json.js';

const keyFor = (id, sessionId, workspaceId) => JSON.stringify([workspaceId, sessionId, id]);
const sessionKey = (sessionId, workspaceId) => keyFor(null, sessionId, workspaceId);
const terminal = new Set(['accepted', 'handled', 'failed', 'queued']);

export const PiChatOutbox = {
  create({request, changed = _item => {}, timeout = () => AbortSignal.timeout(120000)}) {
    const items = new Map();
    const active = new Map();

    function update(item, state, error) {
      item.state = state;
      item.error = error;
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

    async function deliver(item) {
      const {id, sessionId, workspaceId} = item;
      const key = keyFor(id, sessionId, workspaceId);
      const scope = sessionKey(sessionId, workspaceId);
      if (items.get(key) !== item || active.has(scope) || item.state !== 'sending') return false;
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
        if (delivery.status !== 'queued' || ['sending', 'received', 'queued'].includes(item.state)) {
          receive({...delivery, requestId:id}, sessionId, workspaceId);
        }
        return true;
      } catch (error) {
        if (items.get(key) === item && item.state === 'sending') {
          update(item, 'failed', apiNetworkError(error).message);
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
      },
      get:(id, sessionId, workspaceId) => items.get(keyFor(id, sessionId, workspaceId)),
      values:() => items.values(),
      clear() { items.clear(); },
      busy:(sessionId, workspaceId) => active.has(sessionKey(sessionId, workspaceId)) || [...items.values()].some(item =>
        item.sessionId === sessionId && item.workspaceId === workspaceId && (item.state === 'sending' || item.state === 'received')),
      receive,
      forget(id, sessionId, workspaceId) { items.delete(keyFor(id, sessionId, workspaceId)); },
      deliver,
    });
  },
};
