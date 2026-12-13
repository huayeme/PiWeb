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
  onRetire = record => {},
  canReopen,
  canReleaseViewed = _record => false,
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

  function detach(id, record) {
    if (liveSessions.get(id) !== record) return false;
    const binding = remember(record);
    if (getSelected() === record) onEvictSelected(binding);
    liveSessions.delete(id);
    record.phase = 'closing';
    try { record.unsubscribe(); } catch (error) { onRecoveryError(error); }
    return true;
  }

  function scheduleClose(id, record, shouldStillClose) {
    if (idleClosures.has(id)) return;
    const closing = Promise.resolve().then(async () => {
      if (!shouldStillClose() || !detach(id, record)) return;
      try {
        onRetire(record);
        await stopExtensions(record.session);
      } finally {
        record.phase = 'closed';
        dispose(record.session);
      }
    }).catch(onRecoveryError).finally(() => idleClosures.delete(id));
    idleClosures.set(id, closing);
  }

  function evictOverflow(viewed = viewedSessionIds().viewed) {
    if (!Number.isFinite(maxLiveSessions) || maxLiveSessions < 1 || liveSessions.size <= maxLiveSessions) return;
    const candidates = [];
    for (const [id, record] of liveSessions) {
      if (idleClosures.has(id) || (viewed.has(id) && !canReleaseViewed(record)) || inUse(record)) continue;
      if (!canReopen(record.session.sessionManager, record.session)) continue;
      candidates.push({id, record, viewed:viewed.has(id), lastUsed:record.lastUsed});
    }
    candidates.sort((a, b) => Number(a.viewed) - Number(b.viewed) || a.lastUsed - b.lastUsed);
    const scheduled = [...idleClosures.keys()].filter(id => liveSessions.has(id)).length;
    const excess = Math.max(0, liveSessions.size - maxLiveSessions - scheduled);
    for (const { id, record } of candidates.slice(0, excess)) {
      scheduleClose(id, record, () => liveSessions.get(id) === record && canClose(id, record));
    }
  }

  function canClose(id, record) {
    return !inUse(record) && (canReleaseViewed(record) || !viewedSessionIds().viewed.has(id)) &&
      canReopen(record.session.sessionManager, record.session);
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
      if ((viewed.has(id) && !canReleaseViewed(record)) || inUse(record)) { record.lastUsed = time; continue; }
      const stillIdle = () => liveSessions.get(id) === record && record.lastUsed <= cutoff && canClose(id, record);
      if (!stillIdle()) continue;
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
    detach,
    sweepIdle,
    evictOverflow,
    waitPending,
    getClosure: id => idleClosures.get(id),
  });
}
