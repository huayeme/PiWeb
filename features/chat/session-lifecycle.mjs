export function createSessionLifecycle({
  liveSessions,
  chatPanels,
  tasks,
  connectedPanels,
  getSelected,
  onEvictSelected,
  remember,
  stopExtensions,
  dispose,
  canReopen,
  isRefreshing = /** @param {string} _id */ (_id) => false,
  onRecoveryError,
  now,
  idleMs,
  maxLiveSessions,
}) {
  const idleClosures = new Map();

  const inUse = record => isRefreshing(record.session.sessionId) || record.requests || record.session.isIdle !== true || tasks.busy(record);

  function viewedSessionIds() {
    const connected = connectedPanels();
    const viewed = new Set();
    for (const [panel, binding] of chatPanels) {
      if (connected.has(panel)) viewed.add(binding.sessionId);
    }
    const selected = getSelected();
    if (connected.has(undefined) && selected) viewed.add(selected.session.sessionId);
    return { connected, viewed };
  }

  function scheduleClose(id, record, shouldStillClose) {
    if (idleClosures.has(id)) return;
    const closing = Promise.resolve().then(async () => {
      if (!shouldStillClose()) return;
      await stopExtensions(record.session);
      // A returning request can reserve the chat while shutdown handlers finish.
      if (!shouldStillClose() || !canReopen(record.session.sessionManager, record.session)) return;
      const binding = remember(record);
      if (getSelected() === record) onEvictSelected(binding);
      liveSessions.delete(id);
      record.unsubscribe();
      dispose(record.session);
    }).catch(onRecoveryError).finally(() => idleClosures.delete(id));
    idleClosures.set(id, closing);
  }

  function evictOverflow(viewed = viewedSessionIds().viewed) {
    if (!Number.isFinite(maxLiveSessions) || maxLiveSessions < 1 || liveSessions.size <= maxLiveSessions) return;
    const candidates = [];
    for (const [id, record] of liveSessions) {
      if (idleClosures.has(id) || viewed.has(id) || inUse(record)) continue;
      if (!canReopen(record.session.sessionManager, record.session)) continue;
      candidates.push({ id, record, lastUsed: record.lastUsed });
    }
    candidates.sort((a, b) => a.lastUsed - b.lastUsed);
    const excess = liveSessions.size - maxLiveSessions;
    for (const { id, record } of candidates.slice(0, excess)) {
      scheduleClose(id, record, () => liveSessions.get(id) === record && !viewedSessionIds().viewed.has(id) && !inUse(record));
    }
  }

  function sweepIdle() {
    const time = now(), cutoff = time - idleMs;
    const { connected, viewed } = viewedSessionIds();
    for (const [panel, binding] of chatPanels) {
      const record = liveSessions.get(binding.sessionId);
      if (connected.has(panel)) {
        binding.lastSeen = time;
      } else if (binding.lastSeen <= cutoff && !(record && inUse(record))) {
        chatPanels.delete(panel);
      }
    }
    for (const [id, record] of liveSessions) {
      if (idleClosures.has(id)) continue;
      if (viewed.has(id) || inUse(record)) { record.lastUsed = time; continue; }
      // A new conversation may still have no transcript. Don't discard its unsaved state.
      const stillIdle = () => liveSessions.get(id) === record && record.lastUsed <= cutoff && !inUse(record);
      if (!stillIdle() || !canReopen(record.session.sessionManager, record.session)) continue;
      scheduleClose(id, record, stillIdle);
    }
    evictOverflow(viewed);
    return Promise.all(idleClosures.values());
  }

  async function waitPending() {
    const pending = [...idleClosures.values()];
    if (pending.length) await Promise.allSettled(pending);
  }

  return Object.freeze({
    sweepIdle,
    evictOverflow,
    waitPending,
    hasClosure: id => idleClosures.has(id),
    getClosure: id => idleClosures.get(id),
  });
}
