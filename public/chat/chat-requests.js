import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';

const viewMutations = new Set(['/api/new', '/api/session', '/api/dir', '/api/fork']);
const invalidations = new Map([
  ['/api/model', ['models', 'commands']],
  ['/api/thinking', ['commands']],
  ['/api/command', ['state', 'targets', 'dirs', 'commands']],
  ['/api/workspace/pi-resources', ['models', 'commands']],
]);

export function createChatRequests({transport, view, getData, loadState}) {
  let switching = false;
  let switchQueue = Promise.resolve();

  async function request(url, options = {}) {
    const route = new URL(String(url), location.origin).pathname;
    const scope = view.scope;
    let response = await transport.request(url, options);
    const knownSelection = view.requestScope().optionalRestore || view.id;
    const scopedPage = new URL(String(url), location.origin).searchParams.has('sessionId');
    if (route === '/api/state' && !scopedPage && response.status === 409 && view.scope === scope && knownSelection) {
      view.forgetRestore();
      response = await transport.request(url, options, {omitSession:true});
    }
    const affected = invalidations.get(route);
    if (response.ok && options.method === 'POST' && affected && view.scope === scope) getData().invalidate(affected);
    return response;
  }

  function send(url, options = {}) {
    const route = new URL(String(url), location.origin).pathname;
    if (options.method !== 'POST' || !viewMutations.has(route)) return request(url, options);
    const scope = view.scope;
    const operation = switchQueue.then(async () => {
      if (scope !== view.scope) throw new DOMException(t('chat.sessionChanged'), 'AbortError');
      switching = true;
      try {
        const response = await request(url, options);
        if (response.ok) {
          await expectApiJson(response.clone(), {validate:apiAcknowledged});
          getData().invalidate(['state', 'targets', 'dirs', 'models', 'commands']);
          await loadState({reason:'view-mutation'});
        }
        return response;
      } finally { switching = false; }
    });
    switchQueue = operation.catch(() => {});
    return operation;
  }

  return {request:send, get switching() { return switching; }};
}
