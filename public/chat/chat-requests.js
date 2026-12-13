import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';

const viewMutations = new Set(['/api/new', '/api/session', '/api/dir', '/api/fork']);
const chatMutations = new Set(['/api/model', '/api/thinking', '/api/command', '/api/prompt', '/api/upload', '/api/abort']);
const invalidations = new Map([
  ['/api/model', ['models', 'commands']],
  ['/api/thinking', ['commands']],
  ['/api/command', ['state', 'dirs', 'commands']],
  ['/api/workspace/pi-resources', ['models', 'commands']],
]);

const validDraft = draft => typeof draft?.text === 'string' && Array.isArray(draft.images) &&
  draft.images.every(image => typeof image?.data === 'string' && typeof image.mimeType === 'string');
/** @returns {string} */
const defaultRandomId = () => crypto.randomUUID();

export function createChatRequests({transport, view, getData, seedDraft, loadState, stateLoadFailed, randomId = defaultRandomId}) {
  let switching = false;
  let switchQueue = Promise.resolve();
  let recovery = null;
  let forkRecovery = null;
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
    const fork = forkRecovery;
    const scope = view.scope;
    const url = '/api/panel-selection' + (fork ? '?' + new URLSearchParams({fork:fork.id}) : '');
    const response = await transport.request(url, {cache:'no-store', signal:AbortSignal.timeout(15000)});
    const {sessionId, workspaceId, forkDraft} = await expectApiJson(response, {
      validate:data => data.sessionId === null && data.workspaceId === null ||
      typeof data.sessionId === 'string' && typeof data.workspaceId === 'string'});
    const selection = {sessionId, workspaceId};
    if (fork && forkRecovery === fork && view.scope === scope && sessionId && sessionId !== fork.sourceSessionId &&
        workspaceId === fork.workspaceId && forkDraft?.operationId === fork.id &&
        forkDraft.sourceSessionId === fork.sourceSessionId && validDraft(forkDraft)) {
      seedDraft(selection, {text:forkDraft.text, images:forkDraft.images});
      fork.result = selection;
      forkRecovery = null;
    }
    return selection;
  }

  function recoveredFork(fork) {
    if (!fork?.result) return null;
    return Response.json({ok:true, ...fork.result, autoRegenerate:false});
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
      let fork = null;
      try {
        forkRecovery = null;
        if (route === '/api/fork') {
          fork = {id:randomId(), sourceSessionId:view.id, workspaceId:view.workspaceId, result:null};
          const headers = new Headers(options.headers);
          headers.set('x-fork-operation-id', fork.id);
          options = {...options, headers};
          forkRecovery = fork;
        }
        const response = await request(url, {...options, signal:options.signal ?? AbortSignal.timeout(30000)});
        if (response.ok) {
          const selectedId = data => route === '/api/session' ? data.id : data.sessionId;
          const data = await expectApiJson(response.clone(), {validate:data =>
            apiAcknowledged(data) && typeof selectedId(data) === 'string' && !!selectedId(data) && (!fork || validDraft(data))});
          const selection = {sessionId:selectedId(data), workspaceId:data.workspaceId ?? view.workspaceId};
          if (fork) {
            seedDraft(selection, {text:data.text, images:data.images});
            forkRecovery = null;
          }
          view.acknowledge(selection);
          await reloadSelection();
        } else if (response.status === 409 || response.status === 408 || response.status >= 500) {
          await recoverSelection();
          return recoveredFork(fork) ?? response;
        } else if (fork) {
          forkRecovery = null;
        }
        return response;
      } catch (error) {
        // The mutation may have committed even though its response is unavailable.
        // Recover with reads only, including when the response body was truncated.
        await recoverSelection();
        const recovered = recoveredFork(fork);
        if (recovered) return recovered;
        throw error;
      } finally { switching = false; }
    });
    switchQueue = operation.catch(() => {});
    return operation;
  }

  return {request:send, recoverSelection, readPanelSelection, get switching() { return switching || !!view.pending; }};
}
