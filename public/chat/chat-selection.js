import { PiWorkspaceLink } from '../../shared/workspace-link.js';

export function createChatSelection(href) {
  const initial = new URL(href);
  const storageKey = 'pi-chat-selection';
  const {workspaceId:initialWorkspace, sessionId:initialSession} = PiWorkspaceLink.read(initial);
  let restored;
  try { restored = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch {}
  if (initial.searchParams.get('new') === '1' || restored?.workspaceId !== initialWorkspace) restored = null;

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
    },
    observe(snapshot, formal = false) {
      const page = new URL(location.href);
      const sessionPath = formal && PiWorkspaceLink.path(snapshot.workspaceId, snapshot.sessionId);
      page.pathname = sessionPath || '/';
      page.searchParams.delete('session');
      page.searchParams.delete('new');
      if (sessionPath) page.searchParams.delete('workspace');
      else if (snapshot.workspaceId) page.searchParams.set('workspace', snapshot.workspaceId);
      if (page.href !== location.href) history.replaceState(history.state, '', page);
    },
    formalize() {
      if (id && workspaceId && !pending) this.observe({sessionId:id, workspaceId}, true);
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
