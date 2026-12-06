import { configuredModel, projectModel } from './session-models.mjs';

export function createSessionEvents({ initialClients, touchPanel, isCurrent, panelBinding, now }) {
  const clients = new Map([...initialClients].map(res => [res, res.chatPanelId]));
  function disconnect(res) {
    if (!clients.has(res)) return;
    touchPanel(clients.get(res));
    clients.delete(res);
  }
  function write(res, line) {
    try { if (res.destroyed) { disconnect(res); return false; } res.write(line); return true; }
    catch { disconnect(res); return false; }
  }
  function subscribe(res, panel) {
    clients.set(res, panel);
    touchPanel(panel);
    return () => disconnect(res);
  }
  function broadcast(payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients.keys()) write(res, line);
  }

  function sendFor(record, payload) {
    if (!isCurrent(record)) return false;
    record.lastUsed = now();
    const selectedModel = payload.kind === 'model' && configuredModel(record.session) ? projectModel(record.session.model) : undefined;
    const line = `data: ${JSON.stringify({ ...payload, ...(selectedModel ? {selectedModel} : {}), sessionId: record.session.sessionId, sequence: ++record.sequence })}\n\n`;
    for (const [res, panel] of clients) {
      if (payload.kind === 'reset' && payload.panelId && panel !== undefined && panel !== payload.panelId) continue;

      const binding = panel === undefined ? null : panelBinding(panel);
      if (panel !== undefined && (!binding || (binding.sessionId !== record.session.sessionId && !['streaming', 'done', 'session', 'archive'].includes(payload.kind)))) continue;
      write(res, line);
    }
    return true;
  }

  return {
    subscribe, disconnect, write, broadcast, sendFor,
    connectedPanels: () => new Set(clients.values()),
  };
}
