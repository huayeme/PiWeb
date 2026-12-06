import { t } from '../../shared/i18n.js';

export const PiChatOutbox = (() => {
  function create({request, changed = () => {}, timeout = () => AbortSignal.timeout(120000)}) {
    const items = new Map(), active = new Map();
    function confirm(id, sessionId) {
      const item = items.get(id);
      if (!item || item.sessionId !== sessionId) return false;
      item.state = 'sent'; delete item.error; changed(item); return true;
    }
    async function deliver(item) {
      if (item.state === 'sent' || active.has(item.sessionId)) return false;
      active.set(item.sessionId, item);
      item.state = 'sending'; delete item.error; changed(item);
      const headers = {'content-type':'application/json','x-session-id':item.sessionId};
      try {
        const response = await request('/api/prompt', {
          method:'POST', headers, signal:timeout(),
          body:JSON.stringify({message:item.text,images:item.images,sessionId:item.sessionId,
            branchLeafId:item.branchLeafId,requestId:item.id}),
        });
        // A proxy in front can answer itself (413 for a body over its limit), with an HTML page:
        // the send must still fail with words the reader can act on.
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || (response.status === 413 ? t('error.tooLarge') : t('error.sendFailed')));
        item.state = 'sent'; delete item.error; changed(item);
        return true;
      } catch (error) {

        if (item.state !== 'sent') { item.state = 'failed'; item.error = error.message; changed(item); }
        return item.state === 'sent';
      } finally { if (active.get(item.sessionId) === item) active.delete(item.sessionId); }
    }
    return Object.freeze({
      track(item) { items.set(item.id, item); },
      get:id => items.get(id),
      values:() => items.values(),
      busy:sessionId => active.has(sessionId),
      confirm,
      forget(id) {
        const item = items.get(id);

        if (item) { item.state = 'sent'; delete item.error; items.delete(id); }
      },
      deliver,
    });
  }
  return {create};
})();
