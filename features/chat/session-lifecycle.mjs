// Decide which instances can be reclaimed. Only the runtime pool can retire one.
export function createSessionLifecycle({
  liveSessions, chatPanels, connectedPanels, getSelected, tasks,
  canReopen, canDiscard, canReleaseViewed, isTransitioning, close, now, idleMs, maxLiveSessions,
}) {
  function inUse(record) {
    return record.requests || !record.session.isIdle || tasks.busy(record) || isTransitioning(record.session.sessionId);
  }

  function viewedSessions(connected) {
    const ids = new Set();
    for (const [panel, binding] of chatPanels) {
      if (connected.has(panel)) ids.add(binding.sessionId);
    }
    const selected = getSelected();
    if (selected && connected.has(undefined)) ids.add(selected.session.sessionId);
    return ids;
  }

  function boundSessions() {
    return new Set([...chatPanels.values()].map(binding => binding.sessionId));
  }

  function eligible(id, record, viewed, bound) {
    if (inUse(record)) return false;
    if ((!viewed.has(id) || canReleaseViewed(record)) && canReopen(record.session.sessionManager, record.session)) return true;
    return !viewed.has(id) && !bound.has(id) && canDiscard(record);
  }

  function discardUnboundBlank(record) {
    if (getSelected() === record || inUse(record) || !canDiscard(record)) return;
    for (const binding of chatPanels.values()) {
      if (binding.sessionId === record.session.sessionId) return;
    }
    return close(record);
  }

  function evictOverflow(viewed = viewedSessions(connectedPanels())) {
    if (!Number.isFinite(maxLiveSessions) || maxLiveSessions < 1 || liveSessions.size <= maxLiveSessions) return [];
    const bound = boundSessions();
    const candidates = [...liveSessions].filter(([id, record]) => eligible(id, record, viewed, bound));
    candidates.sort(([a, left], [b, right]) =>
      Number(viewed.has(a)) - Number(viewed.has(b)) || left.lastUsed - right.lastUsed);
    return candidates.slice(0, liveSessions.size - maxLiveSessions).map(([, record]) => close(record));
  }

  function sweepIdle() {
    const time = now(), cutoff = time - idleMs;
    const connected = connectedPanels();
    const viewed = viewedSessions(connected);
    for (const [panel, binding] of chatPanels) {
      const record = liveSessions.get(binding.sessionId);
      if (connected.has(panel)) binding.lastSeen = time;
      else if (binding.lastSeen <= cutoff && !(record && inUse(record))) chatPanels.delete(panel);
    }
    const bound = boundSessions();
    const closing = [];
    for (const [id, record] of liveSessions) {
      if (inUse(record) || (viewed.has(id) && !canReleaseViewed(record))) record.lastUsed = time;
      else if (record.lastUsed <= cutoff && eligible(id, record, viewed, bound)) closing.push(close(record));
    }
    return Promise.all([...closing, ...evictOverflow(viewed)]);
  }

  return {sweepIdle, evictOverflow, discardUnboundBlank};
}
