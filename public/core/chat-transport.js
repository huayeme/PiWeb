import { t } from '../../shared/i18n.js';
import { PiApi } from './api-base.js';
import { PiAppEvents } from './app-events.js';

export const PiChatTransport = (() => {
  function create({panelId, sessionId, fetch: request = PiApi.fetch}) {
    const capabilities = Object.freeze({workspaces:true, modelSelection:true, commands:true});
    async function send(url, options = {}) {
      const target = new URL(PiApi.url(String(url)), location.origin);
      const headers = new Headers(options.headers);
      if (target.origin === new URL(PiApi.origin).origin && target.pathname.startsWith('/api/')) {
        const view = new URLSearchParams(location.search);
        if (view.has('workspace')) target.searchParams.set('workspace', view.get('workspace'));
        headers.set('x-chat-panel',panelId);
        const current = sessionId() || (view.has('workspace') ? view.get('session') : null);
        if (!headers.has('x-session-id') && current) headers.set('x-session-id',current);
      }
      return request(target.href,{...options,headers});
    }
    async function mentions(query) {
      const response = await send('/api/workspace-files?' + new URLSearchParams({q:query}));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t('file.readFailed'));
      return data;
    }
    // Shares the PiAppEvents stream: chat and session events use the same /api/events.
    function events() { return PiAppEvents.connect(); }
    return Object.freeze({capabilities,request:send,mentions,events});
  }
  return {create};
})();
