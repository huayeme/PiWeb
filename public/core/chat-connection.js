export const PiChatConnection = (() => {
  function create({open, receive, reconnect, trace = (_event, _details) => {}, setTimer = setTimeout, clearTimer = clearTimeout}) {
    const source = open();
    let snapshotStarted = false, disposed = false, finish;
    const ready = new Promise(resolve => { finish = resolve; });

    const timer = setTimer(() => finish(), 500);
    const onMessage = message => {
      if (disposed) return;
      let event;
      try { event = JSON.parse(message.data); } catch { return; }
      if (typeof event?.kind === 'string') receive(event);
    };
    const onOpen = () => {
      if (disposed) return;
      trace('sse-open', {reason:snapshotStarted ? 'reconnect' : 'initial', readyState:source.readyState});
      clearTimer(timer); finish();
      if (snapshotStarted) reconnect();
    };
    const onError = () => {
      if (disposed) return;
      trace('sse-error', {readyState:source.readyState});
      clearTimer(timer); finish();
    };

    const usesListenerApi = typeof source?.addEventListener === 'function';
    if (usesListenerApi) {
      source.addEventListener('message', onMessage);
      source.addEventListener('open', onOpen);
      source.addEventListener('error', onError);
    } else {
      source.onmessage = onMessage;
      source.onopen = onOpen;
      source.onerror = onError;
    }

    return Object.freeze({
      ready,
      startSnapshot() { snapshotStarted = true; },
      dispose() {
        if (disposed) return;
        disposed = true; clearTimer(timer); finish();
        // The stream is shared through PiAppEvents; only this listener is removed here.
        if (usesListenerApi) {
          source.removeEventListener?.('message', onMessage);
          source.removeEventListener?.('open', onOpen);
          source.removeEventListener?.('error', onError);
        } else {
          source.onmessage = source.onopen = source.onerror = null;
        }
      },
    });
  }
  return {create};
})();
