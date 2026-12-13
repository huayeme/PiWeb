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

  return Object.freeze({
    get id() { return id; },
    get workspaceId() { return workspaceId; },
    get archived() { return archived; },
    get scope() { return `${panel}:${version}`; },
    setArchived(value) { archived = !!value; },
    requestScope:() => ({
      workspaceId,
      sessionId:id || initialSession || restored?.sessionId,
      optionalRestore:!id && !initialSession && !!restored?.sessionId,
    }),
    forgetRestore() { restored = null; },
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
      try { sessionStorage.setItem(storageKey, JSON.stringify({sessionId:id, workspaceId})); } catch {}
    },
  });
}
