export const PiWorkspaceLink = (() => {
  const isId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
  function search(value) {
    const params = new URLSearchParams(value);
    const workspace = params.get('workspace');
    if (!isId(workspace)) return '';
    const target = new URLSearchParams({workspace});
    const session = params.get('session');
    if (session && /^[\w-]{1,128}$/.test(session)) target.set('session', session);
    return '?' + target;
  }
  return Object.freeze({isId, search});
})();
