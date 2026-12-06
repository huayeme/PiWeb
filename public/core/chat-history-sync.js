export const PiChatHistorySync = (() => {
  function create() {
    let version = 0, sequence = 0, fingerprint = null, epoch = null, sessionId = null;
    let queued = [];
    return Object.freeze({
      get version() { return version; },
      get sequence() { return sequence; },
      begin() { return ++version; },
      current(token) { return token === version; },
      snapshot(token, state, {reason, fingerprint: nextFingerprint, streaming, preview, currentSessionId}) {
        if (token !== version) return null;
        const confirmed = state.serverEpoch && state.serverEpoch === epoch &&
          state.sessionId === currentSessionId && state.sessionId === sessionId &&
          state.sequence === sequence && !!state.streaming === !!streaming && !!state.preview === !!preview;
        const unchanged = reason === 'sse-reconnect' && state.sessionId === sessionId &&
          (confirmed || nextFingerprint === fingerprint);
        sequence = state.sequence || 0;
        if (!unchanged) {
          fingerprint = nextFingerprint;
          epoch = state.serverEpoch || null;
          sessionId = state.sessionId;
        }
        return {unchanged};
      },
      event(event, {loading, currentSessionId}) {
        if (loading) { queued.push(event); return 'queued'; }
        if (event.sessionId && event.sessionId !== currentSessionId) return 'foreign';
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
