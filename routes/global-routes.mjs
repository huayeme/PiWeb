import { t } from '../core/i18n.mjs';

export function createGlobalRequestHandler({
  json,
  readJson,
  piResources,
  workspaces,
  providerAuth,
  sessionApi,
  settingsGet,
  panelOf,
}) {
  const routes = new Map([
    ['GET /api/auth', (_req, res) => providerAuth.authProviders(res)],
    ['POST /api/auth/login', (req, res) => providerAuth.authLogin(req, res)],
    ['POST /api/auth/logout', (req, res) => providerAuth.authLogout(req, res)],
    ['POST /api/auth/reply', (req, res) => providerAuth.authReply(req, res)],
    ['POST /api/auth/abort', (req, res) => providerAuth.authAbort(req, res)],
    ['GET /api/settings', settingsGet],
    ['GET /api/dirs', (req, res, url) => sessionApi.dirs(req, res, url)],
    ['GET /api/dirs/browse', (req, res, url) => workspaces.browseDirs(req, res, url)],
    ['POST /api/dirs/add', (req, res) => workspaces.addDir(req, res)],
    ['POST /api/dirs/rename', (req, res) => workspaces.renameDir(req, res)],
    ['POST /api/session/star', (req, res, url) => sessionApi.starSession(req, res, url)],
    ['POST /api/session/rename', (req, res, url) => sessionApi.renameSession(req, res, url)],
    ['POST /api/session/archive', (req, res, url) => sessionApi.archiveSession(req, res, url)],
  ]);

  const allowedMethods = new Map();
  for (const key of routes.keys()) {
    const space = key.indexOf(' ');
    const method = key.slice(0, space);
    const route = key.slice(space + 1);
    if (!allowedMethods.has(route)) allowedMethods.set(route, new Set());
    allowedMethods.get(route).add(method);
  }

  return async function handle(req, res, url) {
    if (url.pathname === '/api/workspace/pi-resources') {
      const cwd = workspaces.workspaceForRequest(url, panelOf(req));
      if (req.method === 'GET') return json(res, piResources.trust(cwd));
      if (req.method === 'POST') return json(res, piResources.saveTrust(cwd, await readJson(req)));
      return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET, POST' });
    }
    const handler = routes.get(`${req.method} ${url.pathname}`);
    if (!handler) {
      const methods = allowedMethods.get(url.pathname);
      if (methods?.size) return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: [...methods].join(', ') });
      return false;
    }
    return handler(req, res, url);
  };
}
