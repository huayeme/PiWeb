import { t } from '../core/i18n.mjs';
import {pipeline} from 'node:stream/promises';
import { isManagedProvider } from '../features/settings/custom-providers.mjs';

export function createGlobalRequestHandler({
  json,
  readJson,
  piResources,
  projectPrompts,
  systemPrompts,
  projectPreferences,
  currentRolePrompt = (_req, _cwd) => '',
  importSession = undefined,
  workspaces,
  providerAuth,
  sessionApi,
  settings,
  maintenance = undefined,
  backups = undefined,
  restartAfterRestore = _res => false,
  effectiveImageAutoResize,
  onViewChanged = () => {},
  settingsLayers,
  panelOf,
}) {
  async function viewPreferences(req, res, url) {
    const patch = req.method === 'POST' ? await readJson(req) : null;
    const cwd = workspaces.workspaceForRequest(url, panelOf(req));
    if (patch) {
      settings.savePreferences(patch);
      if (!Object.hasOwn(patch, 'imageAutoResize') && !Object.hasOwn(patch, 'defaultThinkingLevel')) onViewChanged();
    }
    return json(res, {values:settings.viewPreferences(), effectiveImageAutoResize:effectiveImageAutoResize(cwd),
      pending:settings.pendingState(), uploadMode:maintenance?.read().uploads.mode ?? 'select'});
  }

  async function advancedSettings(req, res, url) {
    const patch = req.method === 'POST' ? await readJson(req) : null;
    const cwd = url.searchParams.has('workspace') ? workspaces.workspaceForRequest(url, panelOf(req)) : null;
    const result = req.method === 'GET' ? settings.viewAdvanced() : settings.saveAdvanced(patch);
    if ('viewChanged' in result && result.viewChanged) onViewChanged();
    return json(res, {...result, projectValues:cwd ? settings.projectValues(settingsLayers(cwd)) : {}});
  }

  async function systemPrompt(req, res, url) {
    const cwd = workspaces.workspaceForRequest(url, panelOf(req));
    const patch = req.method === 'POST' ? await readJson(req) : null;
    if (workspaces.workspaceForRequest(url, panelOf(req)) !== cwd) throw workspaces.unavailableWorkspace();
    const snapshot = patch ? systemPrompts.save(cwd, patch, patch.action === 'preview' ? currentRolePrompt(req, cwd) : '') : systemPrompts.read(cwd);
    return json(res, {...snapshot, workspaceDirectory:cwd});
  }

  async function defaultModel(req, res) {
    const input = req.method === 'POST' ? await readJson(req) : null;
    await providerAuth.syncModels();
    const runtime = await providerAuth.runtime();
    const withProviderName = model => {
      const providerName = isManagedProvider(model.provider) ? runtime.getProvider?.(model.provider)?.name : undefined;
      return providerName ? { ...model, providerName } : model;
    };
    const models = (await runtime.getAvailable()).map(({provider, id, name}) => withProviderName({provider, id, name}));
    if (req.method === 'POST') {
      if (input?.provider === null && input.id === null) {
        settings.saveDefault({defaultProvider:null, defaultModel:null});
        return json(res, {ok:true, pending:settings.pendingState()});
      }
      const model = models.find(item => item.provider === input?.provider && item.id === input?.id);
      if (!model) return json(res, {error:t('error.modelUnavailable')}, 400);
      settings.saveDefault({defaultProvider:model.provider, defaultModel:model.id});
      return json(res, {ok:true, pending:settings.pendingState()});
    }
    const current = settings.defaultModel();
    return json(res, {models, current:current && withProviderName(current), pending:settings.pendingState()});
  }

  async function agentSettings(req, res, url, owner = undefined) {
    const panel = panelOf(req);
    const resolveWorkspace = () => owner === 'project' ? workspaces.boundWorkspaceForRequest(url, panel)
      : workspaces.workspaceForRequest(url, panel);
    if (!url.searchParams.get('workspace')) return json(res, {error:t('workspace.unavailable')}, 404);
    const cwd = resolveWorkspace();
    // Inventory reads are asynchronous. Recheck the tab and directory before exposing or changing its settings.
    const validate = () => {
      if (resolveWorkspace() !== cwd) throw workspaces.unavailableWorkspace();
    };
    if (req.method === 'GET') return json(res, await piResources.listAgent(cwd, validate, owner));
    const value = await readJson(req);
    if (['remove-package', 'backup-resource'].includes(value?.action)) {
      const bound = () => {
        if (workspaces.boundWorkspaceForRequest(url, panel) !== cwd) throw workspaces.unavailableWorkspace();
      };
      return json(res, await piResources.removeAgentItem(cwd, value, bound, owner));
    }
    return json(res, await piResources.saveAgent(cwd, value, validate, owner));
  }
  const globalAgent = (req, res, url) => agentSettings(req, res, url,
    url.searchParams.get('owner') === 'global' ? 'global' : undefined);
  const projectAgent = (req, res, url) => agentSettings(req, res, url, 'project');

  function boundSettings(read, save) {
    return async (req, res, url) => {
      const panel = panelOf(req);
      const cwd = workspaces.boundWorkspaceForRequest(url, panel);
      if (req.method === 'GET') return json(res, read(cwd));
      const patch = await readJson(req);
      if (workspaces.boundWorkspaceForRequest(url, panel) !== cwd) throw workspaces.unavailableWorkspace();
      return json(res, save(cwd, patch, req));
    };
  }
  const projectPrompt = boundSettings(
    cwd => projectPrompts.read(cwd),
    (cwd, patch, req) => projectPrompts.save(cwd, patch, patch.action === 'preview' ? currentRolePrompt(req, cwd) : ''),
  );
  const workspaceSettings = boundSettings(
    cwd => projectPreferences(cwd),
    (cwd, patch) => {
      workspaces.saveParentAgentsOverride(cwd, patch);
      return {ok:true, ...projectPreferences(cwd)};
    },
  );

  const customProviders = (req, res) => providerAuth.customProviderRequest(req, res);
  const routes = new Map([
    ['GET /api/auth', (_req, res) => providerAuth.authProviders(res)],
    ['POST /api/auth/login', (req, res) => providerAuth.authLogin(req, res)],
    ['POST /api/auth/logout', (req, res) => providerAuth.authLogout(req, res)],
    ['POST /api/auth/reply', (req, res) => providerAuth.authReply(req, res)],
    ['POST /api/auth/abort', (req, res) => providerAuth.authAbort(req, res)],
    ['GET /api/custom-providers', customProviders],
    ['POST /api/custom-providers', customProviders],
    ['DELETE /api/custom-providers', customProviders],
    ['GET /api/settings', viewPreferences],
    ['POST /api/settings', viewPreferences],
    ['GET /api/settings/advanced', advancedSettings],
    ['POST /api/settings/advanced', advancedSettings],
    ['GET /api/settings/maintenance', (_req, res) => json(res, maintenance.read())],
    ['POST /api/settings/maintenance', async (req, res) => {
      const result = maintenance.save(await readJson(req));
      onViewChanged();
      return json(res, result);
    }],
    ['GET /api/settings/backups', (_req, res) => json(res, backups.view())],
    ['POST /api/settings/backups', async (req, res) => {
      const result = backups.save(await readJson(req));
      void backups.sweep();
      return json(res, result);
    }],
    ['GET /api/settings/backups/export', async (_req, res) => {
      const {name, stream} = backups.export();
      res.writeHead(200, {'content-type':'application/octet-stream', 'content-disposition':`attachment; filename="${name}"`,
        'cache-control':'no-store', 'x-content-type-options':'nosniff'});
      try { await pipeline(stream, res); }
      catch (error) { if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; }
    }],
    ['POST /api/settings/backups/stage', async (req, res) => {
      try { return json(res, await backups.stage(req.iterator({destroyOnReturn:false})), 201); }
      catch (error) { req.resume(); throw error; }
    }],
    ['POST /api/settings/backups/restore', async (req, res) => {
      const {id, links} = await readJson(req);
      const result = await backups.requestRestore(id, links);
      const restarting = restartAfterRestore(res);
      return json(res, {...result, restarting});
    }],
    ['GET /api/settings/system-prompt', systemPrompt],
    ['POST /api/settings/system-prompt', systemPrompt],
    ['GET /api/settings/agent', globalAgent],
    ['POST /api/settings/agent', globalAgent],
    ['GET /api/workspace/resources', projectAgent],
    ['POST /api/workspace/resources', projectAgent],
    ['GET /api/settings/default-model', defaultModel],
    ['POST /api/settings/default-model', defaultModel],
    ['GET /api/workspace/project-prompt', projectPrompt],
    ['POST /api/workspace/project-prompt', projectPrompt],
    ['GET /api/workspace/settings', workspaceSettings],
    ['POST /api/workspace/settings', workspaceSettings],
    ['GET /api/sessions', sessionApi.searchSessions],
    ['GET /api/dirs', (req, res, url) => sessionApi.dirs(req, res, url)],
    ['GET /api/panel-selection', (req, res, url) => sessionApi.selection(req, res, url)],
    ['GET /api/dirs/browse', (req, res, url) => workspaces.browseDirs(req, res, url)],
    ['POST /api/dirs/add', (req, res) => workspaces.addDir(req, res)],
    ['POST /api/dirs/rename', (req, res) => workspaces.renameDir(req, res)],
    ['POST /api/dirs/star', (req, res) => workspaces.starDir(req, res)],
    ['POST /api/dirs/remove', (req, res, url) =>
      workspaces.removeDir(req, res, () => workspaces.workspaceForRequest(url, panelOf(req)))],
    ['POST /api/session/star', (req, res, url) => sessionApi.starSession(req, res, url)],
    ['POST /api/session/rename', (req, res, url) => sessionApi.renameSession(req, res, url)],
    ['POST /api/session/archive', (req, res, url) => sessionApi.archiveSession(req, res, url)],
    ['POST /api/session/read', (req, res, url) => sessionApi.markRead(req, res, url)],
    ['POST /api/session-import', async (req, res, url) => {
      const panel = panelOf(req);
      const cwd = workspaces.boundWorkspaceForRequest(url, panel);
      const result = await importSession(req, cwd, () => {
        if (workspaces.boundWorkspaceForRequest(url, panel) !== cwd) throw workspaces.unavailableWorkspace();
      });
      return json(res, result, 201);
    }],
    ['GET /api/session/archive-batch', sessionApi.archiveBatch],
    ['POST /api/session/archive-batch', sessionApi.archiveBatch],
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
