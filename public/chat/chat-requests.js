import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';

const viewMutations = new Set(['/api/new', '/api/session', '/api/dir', '/api/fork']);
const branchMutations = new Set(['/api/tree', '/api/retry']);
const chatMutations = new Set(['/api/model', '/api/thinking', '/api/command', '/api/prompt', '/api/upload', '/api/abort',
  '/api/session-settings', '/api/session-compact', '/api/queue/resume', '/api/queue/discard-blocked']);
const invalidations = new Map([
  ['/api/model', ['models', 'commands']],
  ['/api/thinking', ['commands']],
  ['/api/command', ['state', 'dirs', 'commands']],
  ['/api/session-settings', ['state', 'dirs', 'models', 'commands']],
  ['/api/session-compact', ['state', 'dirs']],
  ['/api/workspace/pi-resources', ['models', 'commands']],
]);

const validDraft = draft => typeof draft?.text === 'string' && Array.isArray(draft.images) &&
  draft.images.every(image => typeof image?.data === 'string' && typeof image.mimeType === 'string');

export function createChatRequests({transport, view, getData, seedDraft, loadState, stateLoadFailed, onSwitchingChange}) {
  let switching = false;
  let switchQueue = Promise.resolve();
  let recovery = null;
  const affectedSelection = ['state', 'dirs', 'models', 'commands'];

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
    const omitSession = route === '/api/state' && !stateSession && view.pending?.sessionId === null;
    let response = await transport.request(url, options, {omitSession});
    const knownSelection = view.requestScope().optionalRestore || view.id;
    if (route === '/api/state' && !stateSession && !omitSession && response.status === 409 && view.scope === scope && knownSelection) {
      view.forgetRestore();
      response = await transport.request(url, options, {omitSession:true});
    }
    const affected = invalidations.get(route);
    if (response.ok && options.method === 'POST' && affected && view.scope === scope) getData().invalidate(affected);
    return response;
  }

  async function reloadSelection() {
    getData().invalidate(affectedSelection);
    try { await loadState({reason:'view-mutation'}); }
    catch (error) { stateLoadFailed(error); }
  }

  function recoverSelection() {
    if (recovery) return recovery;
    view.awaitServerSelection();
    recovery = reloadSelection().finally(() => { recovery = null; });
    return recovery;
  }

  async function readPanelSelection() {
    const response = await transport.request('/api/panel-selection', {cache:'no-store', signal:AbortSignal.timeout(15000)});
    const {sessionId, workspaceId} = await expectApiJson(response, {
      validate:data => data.sessionId === null && data.workspaceId === null ||
      typeof data.sessionId === 'string' && typeof data.workspaceId === 'string'});
    return {sessionId, workspaceId};
  }

  function send(url, options = {}) {
    const route = new URL(String(url), location.origin).pathname;
    if (options.method !== 'POST') return request(url, options);
    if (branchMutations.has(route)) {
      if (switching || view.pending) return Promise.reject(new DOMException(t('chat.sessionChanged'), 'AbortError'));
      const scope = view.scope;
      const operation = switchQueue.then(async () => {
        if (scope !== view.scope || view.pending) throw new DOMException(t('chat.sessionChanged'), 'AbortError');
        switching = true;
        onSwitchingChange?.();
        let clearPreview = true;
        try {
          const response = await request(url, {...options, signal:options.signal ?? AbortSignal.timeout(30000)});
          if (response.status >= 400 && response.status < 500 && response.status !== 408) clearPreview = false;
          return response;
        } finally {
          try {
            getData().invalidate(['state']);
            await loadState({reason:'tree-navigation', clearPreview});
          } catch (error) { stateLoadFailed(error); }
          finally { switching = false; onSwitchingChange?.(); }
        }
      });
      switchQueue = operation.catch(() => {});
      return operation;
    }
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
      onSwitchingChange?.();
      try {
        const response = await request(url, {...options, signal:options.signal ?? AbortSignal.timeout(30000)});
        if (response.ok) {
          const selectedId = data => route === '/api/session' ? data.id : data.sessionId;
          const data = await expectApiJson(response.clone(), {validate:data =>
            apiAcknowledged(data) && typeof selectedId(data) === 'string' && !!selectedId(data) &&
            (route !== '/api/fork' || validDraft(data))});
          const selection = {sessionId:selectedId(data), workspaceId:data.workspaceId ?? view.workspaceId};
          if (route === '/api/fork' && (data.text || data.images.length)) {
            seedDraft(selection, {text:data.text, images:data.images});
          }
          view.acknowledge(selection);
          await reloadSelection();
        } else if (response.status === 409 || response.status === 408 || response.status >= 500) {
          await recoverSelection();
        }
        return response;
      } catch (error) {
        // The mutation may have committed even though its response is unavailable.
        // Recover with reads only, including when the response body was truncated.
        await recoverSelection();
        throw error;
      } finally { switching = false; onSwitchingChange?.(); }
    });
    switchQueue = operation.catch(() => {});
    return operation;
  }

  return {request:send, recoverSelection, readPanelSelection, get switching() { return switching || !!view.pending; }};
}
