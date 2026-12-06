

export async function resolveRequestSession({method,panel,requested,cwd,bound,live,selected,recover,latest}) {
  const inWorkspace=record=>record && (cwd === undefined || record.session.sessionManager.getCwd() === cwd);
  if (bound && cwd !== undefined && bound.cwd !== cwd) return null;
  const id=method==='GET' && bound ? bound.sessionId : requested || bound?.sessionId;
  if (!id) return !panel && inWorkspace(selected) ? selected : await latest?.();
  const record=live.get(id) || await recover(id, cwd);
  return inWorkspace(record) ? record : null;
}
