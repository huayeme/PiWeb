import { PiApi } from './api-base.js';
import { PiPanelBridge } from './panel-bridge.js';

export const PiAppEvents = (() => {
  const listeners = new Set();
  let source = null;
  function emit(data) {
    for (const listener of listeners) {
      try { listener(data); } catch (error) { console.error('[app-events]', error); }
    }
  }
  function connect() {
    if (source) return source;
    const panel = PiPanelBridge?.panelId;
    const params = new URLSearchParams();
    if (panel) params.set('panel', panel);
    const workspace = new URLSearchParams(location.search).get('workspace');
    if (workspace !== null) params.set('workspace', workspace);
    source = PiApi.eventSource('/api/events?' + params);
    source.addEventListener('open', () => emit({ kind: 'connected' }));
    source.addEventListener('message', message => {
      let data;
      try { data = JSON.parse(message.data); } catch { return; }
      if (typeof data?.kind === 'string') emit(data);
    });
    return source;
  }
  return Object.freeze({
    connect,
    subscribe(listener) {
      listeners.add(listener);
      connect();
      return () => listeners.delete(listener);
    },
  });
})();
