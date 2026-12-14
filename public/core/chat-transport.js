import { expectApiJson } from './api-json.js';
import { PiApi } from './api-base.js';

export const PiChatTransport = (() => {
  function create({panelId, selection, fetch: request = PiApi.fetch}) {
    const capabilities = Object.freeze({workspaces:true, modelSelection:true, commands:true});
    async function send(url, options = {}, {omitSession = false} = {}) {
      const target = new URL(PiApi.url(String(url)), location.origin);
      const headers = new Headers(options.headers);
      if (target.origin === new URL(PiApi.origin).origin && target.pathname.startsWith('/api/')) {
        const {workspaceId, sessionId} = selection();
        if (workspaceId && !target.searchParams.has('workspace')) target.searchParams.set('workspace', workspaceId);
        headers.set('x-chat-panel',panelId);
        if (!omitSession && !headers.has('x-session-id') && sessionId) headers.set('x-session-id', sessionId);
        if (!headers.has('x-session-id')) headers.set('x-chat-entry', 'blank');
      }
      return request(target.href,{...options,headers});
    }
    async function mentions(query) {
      const response = await send('/api/workspace-files?' + new URLSearchParams({q:query}));
      const data = await expectApiJson(response, {fallback:'file.readFailed'});
      return data;
    }
    function events() {
      const params = new URLSearchParams({panel:panelId});
      const {workspaceId} = selection();
      if (workspaceId) params.set('workspace', workspaceId);
      return PiApi.eventSource('/api/events?' + params);
    }
    return Object.freeze({capabilities,request:send,mentions,events});
  }
  return {create};
})();
