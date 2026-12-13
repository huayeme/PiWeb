import { t } from '../core/i18n.mjs';
import { admitsWork, runWork, workRoute } from '../core/work-admission.mjs';

export function createGlobalRequestHandler({
  json,
  readJson,
  promptSettings,
  piResources,
  workspaces,
  providerAuth,
  sessionApi,
  settingsGet,
  settingsPost,
  settingsModels,
  panelOf,
  beginWork,
}) {
  const write = operation => runWork(beginWork, operation);
  const routes = new Map([
    ['GET /api/auth', (_req, res) => providerAuth.authProviders(res)],
    ['POST /api/auth/login', workRoute((req, res) => providerAuth.authLogin(req, res))],
    ['POST /api/auth/logout', workRoute((req, res) => providerAuth.authLogout(req, res))],
    ['POST /api/auth/reply', (req, res) => providerAuth.authReply(req, res)],
    ['POST /api/auth/abort', (req, res) => providerAuth.authAbort(req, res)],
    ['* /api/custom-providers', workRoute((req, res) => providerAuth.customProviderRequest(req, res))],
    ['GET /api/settings', settingsGet],
    ['POST /api/settings', settingsPost && workRoute(settingsPost)],
    ['GET /api/settings/models', settingsModels],
    ['GET /api/sessions', (req, res, url) => sessionApi.sessions(req, res, url)],
    ['GET /api/dirs', (req, res, url) => sessionApi.dirs(req, res, url)],
    ['GET /api/dirs/browse', (req, res, url) => workspaces.browseDirs(req, res, url)],
    ['POST /api/dirs/add', workRoute((req, res) => workspaces.addDir(req, res))],
    ['POST /api/dirs/rename', workRoute((req, res) => workspaces.renameDir(req, res))],
    ['POST /api/dirs/remove', workRoute((req, res) => workspaces.removeDir(req, res))],
    ['POST /api/session/star', workRoute((req, res, url) => sessionApi.starSession(req, res, url))],
    ['POST /api/session/rename', workRoute((req, res, url) => sessionApi.renameSession(req, res, url))],
    ['POST /api/session/archive', workRoute((req, res, url) => sessionApi.archiveSession(req, res, url))],
    ['GET /api/session/archive-batch', (req, res, url) => sessionApi.batchArchive(req, res, url)],
    ['POST /api/session/archive-batch', workRoute((req, res, url) => sessionApi.batchArchive(req, res, url))],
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
    if (piResources && ['/api/pi-resources', '/api/workspace/pi-resources'].includes(url.pathname)) {
      const global = url.pathname === '/api/pi-resources';
      const cwd = global ? workspaces.defaultCwd() : workspaces.workspaceForRequest(url, panelOf(req));
      if (req.method === 'GET') return json(res, await piResources.list(cwd, global));
      if (req.method === 'POST') return write(async () => json(res, await piResources.save(cwd, global, await readJson(req))));
      return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET, POST' });
    }
    if (url.pathname === '/api/workspace/settings') {
      try {
        if (req.method !== 'POST') return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'POST' });
        return await write(async () => {
          const input = await readJson(req);
          const dir = workspaces.workspaceForRequest(url, panelOf(req));
          return json(res, workspaces.saveSettings(dir, input));
        });
      } catch (error) {
        if (error.code === 'updateDraining') throw error;
        return json(res, { error: error.message }, error.status || 500);
      }
    }
    if (url.pathname === '/api/prompt-settings') {
      try {
        const dir = workspaces.workspaceForRequest(url, panelOf(req));
        if (req.method === 'GET') return json(res, promptSettings.read(url.searchParams.get('scope'), dir));
        if (req.method === 'POST') return await write(async () => json(res, promptSettings.save({ ...await readJson(req), dir })));
        return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET, POST' });
      } catch (error) {
        if (error.code === 'updateDraining') throw error;
        return json(res, { error: error.message }, error.status || 500);
      }
    }
    const handler = routes.get(`${req.method} ${url.pathname}`) ?? routes.get(`* ${url.pathname}`);
    if (!handler) {
      const methods = allowedMethods.get(url.pathname);
      if (methods?.size) return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: [...methods].join(', ') });
      return false;
    }
    return admitsWork(handler, req.method) ? write(() => handler(req, res, url)) : handler(req, res, url);
  };
}
