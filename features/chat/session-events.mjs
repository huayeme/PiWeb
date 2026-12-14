import { configuredModel, projectModel, sessionUsage } from './session-models.mjs';

const DEFAULT_MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const workspaceEvents = new Set(['streaming', 'done', 'session', 'archive']);

export function createSessionEvents({
  initialClients, touchPanel, isCurrent, panelBinding, now, serverEpoch = null, getDefaultCwd = () => undefined,
  maxBufferedBytes = DEFAULT_MAX_BUFFERED_BYTES,
}) {
  let sequence = 0;
  const clients = new Map([...initialClients].map(res => [res, res.chatPanelId]));
  function disconnect(res) {
    if (!clients.has(res)) return;
    touchPanel(clients.get(res));
    clients.delete(res);
  }
  function dropSlow(res) {
    disconnect(res);
    try { res.destroy?.(); } catch {}
    return false;
  }
  function write(res, line) {
    try {
      if (res.destroyed || res.writableEnded) { disconnect(res); return false; }
      if (Number(res.writableLength) > maxBufferedBytes) return dropSlow(res);
      res.write(line);
      if (Number(res.writableLength) > maxBufferedBytes) return dropSlow(res);
      return true;
    } catch {
      disconnect(res);
      return false;
    }
  }
  function subscribe(res, panel) {
    clients.set(res, panel);
    touchPanel(panel);
    return () => disconnect(res);
  }
  function closeAll() {
    for (const res of [...clients.keys()]) {
      disconnect(res);
      try { if (!res.destroyed && !res.writableEnded) res.end(); } catch {}
    }
  }
  function broadcast(payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients.keys()) write(res, line);
  }

  function sendToPanel(panel, payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const [res, owner] of clients) {
      if (owner === panel) write(res, line);
    }
  }

  const workspaceOf = panel => panel === undefined ? getDefaultCwd() : panelBinding(panel)?.cwd;
  function broadcastWorkspace(cwd, payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const [res, panel] of clients) {
      if (workspaceOf(panel) === cwd) write(res, line);
    }
  }

  function sendFor(record, payload) {
    if (!isCurrent(record)) return false;
    record.lastUsed = now();
    if (['model', 'thinking', 'done'].includes(payload.kind)) {
      const model = configuredModel(record.session);
      payload = {...payload, ...sessionUsage(record.session),
        selectedModel:model ? projectModel(model) : null, unavailableModel:record.session.unavailableModel ?? null,
        treeLeafId:record.session.sessionManager.getLeafId?.() ?? null};
    }
    if (payload.kind === 'reset' && payload.reason === 'tree-navigation') {
      payload = {...payload, treeLeafId:record.session.sessionManager.getLeafId?.() ?? null};
    }
    record.sequence = ++sequence;
    sendToSession(record.session.sessionId, record.session.sessionManager.getCwd(), payload, record.sequence);
    return true;
  }

  function sendToSession(sessionId, cwd, payload, eventSequence = ++sequence) {
    const line = `data: ${JSON.stringify({...payload, sessionId, sequence:eventSequence, serverEpoch})}\n\n`;
    for (const [res, panel] of clients) {
      if (payload.kind === 'reset' && payload.panelId && panel !== undefined && panel !== payload.panelId) continue;

      const binding = panel === undefined ? null : panelBinding(panel);
      if (panel !== undefined && !binding) continue;
      if (binding?.sessionId !== sessionId) {
        if (workspaceOf(panel) !== cwd || (panel !== undefined && !workspaceEvents.has(payload.kind))) continue;
      }
      write(res, line);
    }
  }

  return {
    subscribe, write, broadcast, broadcastWorkspace, sendToPanel, sendFor, sendToSession, closeAll,
    currentSequence: () => sequence,
    clientCount: () => clients.size,
    connectedPanels: () => new Set(clients.values()),
  };
}
