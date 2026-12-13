export function createChatSelection(href) {
  const initial = new URL(href);
  const storageKey = 'pi-chat-selection';
  const initialWorkspace = initial.searchParams.get('workspace');
  const initialSession = initial.searchParams.get('session');
  let restored;
  try { restored = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch {}
  if (restored?.workspaceId !== initialWorkspace) restored = null;

  let id = null;
  let workspaceId = initialWorkspace;
  let archived = false;
  let version = 0;
  let pending = null;

  function remember(sessionId, workspaceId) {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({sessionId, workspaceId}));
    } catch {}
  }

  return Object.freeze({
    get id() { return id; },
    get workspaceId() { return workspaceId; },
    get archived() { return archived; },
    get scope() { return `chat:${version}`; },
    get pending() { return pending; },
    setArchived(value) { archived = !!value; },
    requestScope:() => ({
      workspaceId,
      sessionId:id || initialSession || restored?.sessionId,
      optionalRestore:!id && !initialSession && !!restored?.sessionId,
    }),
    forgetRestore() { restored = null; },
    awaitServerSelection() {
      if (pending && pending.sessionId === null) return;
      pending = {sessionId:null, workspaceId};
      version++;
    },
    acknowledge(selection) {
      pending = selection;
      version++;
      remember(pending.sessionId, pending.workspaceId);
      try {
        const page = new URL(location.href);
        if (pending.workspaceId) page.searchParams.set('workspace', pending.workspaceId);
        if (page.searchParams.has('session') && page.searchParams.get('session') !== pending.sessionId) {
          page.searchParams.set('session', pending.sessionId);
        }
        if (page.href !== location.href) history.replaceState(history.state, '', page);
      } catch {}
    },
    observe(snapshot) {
      const page = new URL(location.href);
      if (snapshot.workspaceId) page.searchParams.set('workspace', snapshot.workspaceId);
      if (page.searchParams.has('session') && page.searchParams.get('session') !== snapshot.sessionId) page.searchParams.delete('session');
      if (page.href !== location.href) history.replaceState(history.state, '', page);
    },
    select(snapshot) {
      if (snapshot.sessionId !== id || snapshot.workspaceId !== workspaceId) version++;
      id = snapshot.sessionId;
      workspaceId = snapshot.workspaceId;
      archived = !!snapshot.archived;
      pending = null;
      restored = null;
      remember(id, workspaceId);
    },
  });
}
