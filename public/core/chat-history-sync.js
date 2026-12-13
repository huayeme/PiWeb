export const PiChatHistorySync = (() => {
  function create() {
    let version = 0, sequence = 0, fingerprint = null, epoch = null, sessionId = null;
    let queued = [], transportEpoch = null;
    return Object.freeze({
      get version() { return version; },
      get sequence() { return sequence; },
      begin() { return ++version; },
      current(token) { return token === version; },
      connection(serverEpoch) {
        if (!serverEpoch) return false;
        transportEpoch = serverEpoch;
        queued = queued.filter(event => !event.serverEpoch || event.serverEpoch === serverEpoch);
        return !!epoch && epoch !== serverEpoch;
      },
      snapshot(token, state, {reason, fingerprint: nextFingerprint, streaming, currentSessionId}) {
        if (token !== version) return null;
        const nextEpoch = state.serverEpoch || null;
        if (transportEpoch && nextEpoch && nextEpoch !== transportEpoch) return {retry:true};
        const sameView = state.sessionId === sessionId && nextEpoch === epoch;
        if (sameView && (state.sequence || 0) < sequence) return {stale:true};
        const unchanged = reason === 'sse-reconnect' && sameView && state.sessionId === currentSessionId &&
          state.sequence === sequence && !!state.streaming === !!streaming &&
          nextFingerprint === fingerprint;
        sequence = state.sequence || 0;
        fingerprint = nextFingerprint;
        epoch = nextEpoch;
        sessionId = state.sessionId;
        return {unchanged};
      },
      event(event, {loading, currentSessionId}) {
        if (event.serverEpoch && transportEpoch && event.serverEpoch !== transportEpoch) return 'foreign';
        if (loading) { queued.push(event); return 'queued'; }
        if (event.sessionId && event.sessionId !== currentSessionId) return 'foreign';
        if (event.serverEpoch && epoch && event.serverEpoch !== epoch) return 'resync';
        if (event.sequence && event.sequence <= sequence) return 'duplicate';
        if (event.sequence) sequence = event.sequence;
        return 'accepted';
      },
      drain(token) {
        if (token !== version) return [];
        const events = queued; queued = []; return events;
      },
      invalidate() { fingerprint = null; },
    });
  }
  return {create};
})();
