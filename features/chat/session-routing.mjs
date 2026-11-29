

export async function resolveRequestSession({method,panel,requested,cwd,panels,live,selected,recover,latest}) {
  const bound=panels.get(panel);
  const inWorkspace=record=>record && (cwd === undefined || record.session.sessionManager.getCwd() === cwd);
  if (bound && !inWorkspace(bound)) return null;
  const id=method==='GET' && bound ? bound.session.sessionId : requested || bound?.session.sessionId;
  if (!id) return !panel && inWorkspace(selected) ? selected : await latest?.();
  const record=live.get(id) || await recover(id, cwd);
  return inWorkspace(record) ? record : null;
}
