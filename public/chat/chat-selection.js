export function createChatSelection(href, panel) {
  const initial = new URL(href);
  const storageKey = 'pi-chat-selection:' + panel;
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

  function remember(sessionId, workspaceId, draft = null) {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({sessionId, workspaceId}));
      if (draft) sessionStorage.setItem(storageKey, JSON.stringify({sessionId, workspaceId, draft}));
    } catch {}
  }

  return Object.freeze({
    get id() { return id; },
    get workspaceId() { return workspaceId; },
    get archived() { return archived; },
    get scope() { return `${panel}:${version}`; },
    get pending() { return pending; },
    setArchived(value) { archived = !!value; },
    draftFor(sessionId) {
      if (pending?.sessionId === sessionId) return pending.draft;
      if (restored?.sessionId === sessionId) return restored.draft;
      return null;
    },
    requestScope:() => ({
      workspaceId,
      sessionId:id || initialSession || restored?.sessionId,
      optionalRestore:!id && !initialSession && !!restored?.sessionId,
    }),
    forgetRestore() { restored = null; },
    acknowledge(selection) {
      pending = selection;
      version++;
      remember(pending.sessionId, pending.workspaceId, pending.draft);
      try {
        const page = new URL(location.href);
        if (page.searchParams.has('session') && page.searchParams.get('session') !== pending.sessionId) {
          page.searchParams.set('session', pending.sessionId);
          history.replaceState(history.state, '', page);
        }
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
