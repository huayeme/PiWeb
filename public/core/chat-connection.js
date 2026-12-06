export const PiChatConnection = (() => {
  function create({open, receive, reconnect, trace = () => {}, setTimer = setTimeout, clearTimer = clearTimeout}) {
    const source = open();
    let snapshotStarted = false, disposed = false, finish;
    const ready = new Promise(resolve => { finish = resolve; });

    const timer = setTimer(() => finish(), 500);
    source.onmessage = message => {
      if (disposed) return;
      let event;
      try { event = JSON.parse(message.data); } catch { return; }
      if (typeof event?.kind === 'string') receive(event);
    };
    source.onopen = () => {
      if (disposed) return;
      trace('sse-open', {reason:snapshotStarted ? 'reconnect' : 'initial', readyState:source.readyState});
      clearTimer(timer); finish();
      if (snapshotStarted) reconnect();
    };
    source.onerror = () => {
      if (disposed) return;
      trace('sse-error', {readyState:source.readyState});
      clearTimer(timer); finish();
    };
    return Object.freeze({
      ready,
      startSnapshot() { snapshotStarted = true; },
      dispose() {
        if (disposed) return;
        disposed = true; clearTimer(timer); finish();
        // The stream is shared through PiAppEvents; only this listener is removed here.
        source.onmessage = source.onopen = source.onerror = null;
      },
    });
  }
  return {create};
})();
