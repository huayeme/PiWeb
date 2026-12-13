import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';

const viewMutations = new Set(['/api/new', '/api/session', '/api/dir', '/api/fork']);
const chatMutations = new Set(['/api/model', '/api/thinking', '/api/command', '/api/prompt', '/api/upload', '/api/abort']);
const invalidations = new Map([
  ['/api/model', ['models', 'commands']],
  ['/api/thinking', ['commands']],
  ['/api/command', ['state', 'targets', 'dirs', 'commands']],
  ['/api/workspace/pi-resources', ['models', 'commands']],
]);

export function createChatRequests({transport, view, getData, seedDraft, loadState, stateLoadFailed}) {
  let switching = false;
  let switchQueue = Promise.resolve();

  async function request(url, options = {}) {
    const target = new URL(String(url), location.origin);
    const route = target.pathname;
    const scope = view.scope;
    const stateSession = route === '/api/state' && target.searchParams.get('sessionId');
    if (stateSession) {
      const headers = new Headers(options.headers);
      headers.set('x-session-id', stateSession);
      options = {...options, headers};
    }
    let response = await transport.request(url, options);
    const knownSelection = view.requestScope().optionalRestore || view.id;
    if (route === '/api/state' && !stateSession && response.status === 409 && view.scope === scope && knownSelection) {
      view.forgetRestore();
      response = await transport.request(url, options, {omitSession:true});
    }
    const affected = invalidations.get(route);
    if (response.ok && options.method === 'POST' && affected && view.scope === scope) getData().invalidate(affected);
    return response;
  }

  function send(url, options = {}) {
    const route = new URL(String(url), location.origin).pathname;
    if (options.method !== 'POST') return request(url, options);
    if (!viewMutations.has(route)) {
      if ((switching || view.pending) && chatMutations.has(route)) {
        // Outbox retries can keep the message as a confirmed unsent item.
        return Promise.reject(Object.assign(new Error(t('chat.sessionChanged')), {rejected:true}));
      }
      return request(url, options);
    }
    const scope = view.scope;
    const operation = switchQueue.then(async () => {
      if (scope !== view.scope || view.pending) throw new DOMException(t('chat.sessionChanged'), 'AbortError');
      switching = true;
      try {
        const response = await request(url, options);
        if (response.ok) {
          const selectedId = data => route === '/api/session' ? data.id : data.sessionId;
          const data = await expectApiJson(response.clone(), {validate:data => apiAcknowledged(data) && typeof selectedId(data) === 'string' && !!selectedId(data)});
          const selection = {sessionId:selectedId(data), workspaceId:data.workspaceId ?? view.workspaceId};
          if (route === '/api/fork') seedDraft(selection, {text:data.text, images:data.images});
          view.acknowledge(selection);
          getData().invalidate(['state', 'targets', 'dirs', 'models', 'commands']);
          try { await loadState({reason:'view-mutation'}); }
          catch (error) { stateLoadFailed(error); }
        }
        return response;
      } finally { switching = false; }
    });
    switchQueue = operation.catch(() => {});
    return operation;
  }

  return {request:send, get switching() { return switching || !!view.pending; }};
}
