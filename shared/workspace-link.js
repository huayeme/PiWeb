export const PiWorkspaceLink = (() => {
  const isId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
  const isSessionId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
  function fromPath(pathname) {
    const parts = pathname.split('/');
    const [, workspaceId, sessionId] = parts;
    return parts.length === 3 && isId(workspaceId) && isSessionId(sessionId) ? {workspaceId, sessionId} : null;
  }
  function read(url) {
    return fromPath(url.pathname) ?? {
      workspaceId:url.searchParams.get('workspace'), sessionId:url.searchParams.get('session'),
    };
  }
  function path(workspaceId, sessionId) {
    return isId(workspaceId) && isSessionId(sessionId) ? '/' + workspaceId + '/' + sessionId : null;
  }
  function search(value) {
    const {workspaceId, sessionId} = read(new URL(value, 'http://localhost'));
    if (!isId(workspaceId)) return '';
    const target = new URLSearchParams({workspace:workspaceId});
    if (isSessionId(sessionId)) target.set('session', sessionId);
    return '?' + target;
  }
  return Object.freeze({isId, fromPath, read, path, search});
})();
