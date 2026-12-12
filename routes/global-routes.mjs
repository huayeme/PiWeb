import { t } from '../core/i18n.mjs';

export function createGlobalRequestHandler({
  json,
  readJson,
  promptSettings,
  workspaces,
  providerAuth,
  sessionApi,
  settingsGet,
  settingsPost,
  panelOf,
}) {
  const routes = new Map([
    ['GET /api/auth', (_req, res) => providerAuth.authProviders(res)],
    ['POST /api/auth/login', (req, res) => providerAuth.authLogin(req, res)],
    ['POST /api/auth/logout', (req, res) => providerAuth.authLogout(req, res)],
    ['POST /api/auth/reply', (req, res) => providerAuth.authReply(req, res)],
    ['POST /api/auth/abort', (req, res) => providerAuth.authAbort(req, res)],
    ['* /api/custom-providers', (req, res) => providerAuth.customProviderRequest(req, res)],
    ['GET /api/settings', settingsGet],
    ['POST /api/settings', settingsPost],
    ['GET /api/sessions', (req, res, url) => sessionApi.sessions(req, res, url)],
    ['GET /api/dirs', (req, res, url) => sessionApi.dirs(req, res, url)],
    ['GET /api/dirs/browse', (req, res, url) => workspaces.browseDirs(req, res, url)],
    ['POST /api/dirs/add', (req, res) => workspaces.addDir(req, res)],
    ['POST /api/dirs/rename', (req, res) => workspaces.renameDir(req, res)],
    ['POST /api/dirs/remove', (req, res) => workspaces.removeDir(req, res)],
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
    if (method !== '*') allowedMethods.get(route).add(method);
  }

  return async function handle(req, res, url) {
    if (url.pathname === '/api/workspace/settings') {
      try {
        if (req.method !== 'POST') return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'POST' });
        const input = await readJson(req);
        const dir = workspaces.workspaceForRequest(url, panelOf(req));
        return json(res, workspaces.saveSettings(dir, input));
      } catch (error) {
        return json(res, { error: error.message }, error.status || 500);
      }
    }
    if (url.pathname === '/api/prompt-settings') {
      try {
        const dir = workspaces.workspaceForRequest(url, panelOf(req));
        if (req.method === 'GET') return json(res, promptSettings.read(url.searchParams.get('scope'), dir));
        if (req.method === 'POST') return json(res, promptSettings.save({ ...await readJson(req), dir }));
        return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET, POST' });
      } catch (error) {
        return json(res, { error: error.message }, error.status || 500);
      }
    }
    const handler = routes.get(`${req.method} ${url.pathname}`) ?? routes.get(`* ${url.pathname}`);
    if (!handler) {
      const methods = allowedMethods.get(url.pathname);
      if (methods?.size) return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: [...methods].join(', ') });
      return false;
    }
    return handler(req, res, url);
  };
}
