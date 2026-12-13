import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { admitsWork, runWork } from './core/work-admission.mjs';

import { t } from './core/i18n.mjs';
import { sendJson } from './core/http-response.mjs';
import { acquireInstanceLock, assertInstanceSchema, assertSignetCompatibility, initializeConfigFile, loadInstanceConfig, readActiveRelease, rootServiceId, verifyInstanceSchema } from './core/instance-config.mjs';
import { sameFilesystemPath } from './core/instance-paths.mjs';
import { bindRequestContext, createLogger, isTraceEnabled, runWithRequestContext, setTraceEnabled } from './core/logger.mjs';
import { createModuleHealth } from './core/module-health.mjs';
import { createPiAdapter } from './core/pi-adapter.mjs';
import { createPromptLoader } from './core/prompt-loader.mjs';
import { readJson } from './core/request-json.mjs';
import { createRuntimeRegistry } from './core/runtime-registry.mjs';
import { createStaticFileHandler } from './core/static-files.mjs';
import { inspectUploads, sweepUploads } from './core/uploads-cleanup.mjs';

import { createProviderAuthService } from './features/auth/provider-auth.mjs';
import { savedManagement } from './features/chat/chat-management.mjs';
import { createSessionApi } from './features/chat/session-api.mjs';
import { createSessionArchive } from './features/chat/session-archive.mjs';
import { canReopenSession, createSessionFiles } from './features/chat/session-files.mjs';
import { createSessionIndex } from './features/chat/session-index.mjs';
import { createSessionRegistry } from './features/chat/session-registry.mjs';
import { createPiResources } from './features/workspace/pi-resources.mjs';
import { createClientDiagnostics } from './features/diagnostics/client-diagnostics.mjs';
import { isManagedProvider } from './features/settings/custom-providers.mjs';
import { createPromptSettings } from './features/settings/prompt-settings.mjs';
import { readActiveMemoryLimit } from './features/settings/memory-limit.mjs';
import { createSettingsManager } from './features/settings/settings-manager.mjs';
import { SETTINGS } from './features/settings/settings-schema.mjs';
import { createSiteAccess } from './features/settings/site-access.mjs';
import { createWorkspaceService } from './features/workspace/workspace-service.mjs';

import { dispatchRouteGroups } from './routes/dispatch-route-groups.mjs';
import { createGlobalRequestHandler } from './routes/global-routes.mjs';
import { createIndependentRequestHandler } from './routes/independent-routes.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(DIR, 'package.json'), 'utf8')).version || '0.0.0';
let instanceConfig;
try {
  initializeConfigFile(DIR);
  instanceConfig = loadInstanceConfig(DIR);
  assertInstanceSchema(instanceConfig.dataDir);
} catch (error) {
  console.error(`[PiWeb] Invalid configuration: ${error.message}`);
  process.exit(1);
}

const { host: HOST, port: PORT, paths, cookies } = instanceConfig;
let releaseInstanceLock = () => {};
try {
  releaseInstanceLock = acquireInstanceLock(paths.dataDir, {
    host:HOST, port:PORT, appDir:DIR, appVersion:APP_VERSION, rootDir:instanceConfig.rootDir,
  });
  verifyInstanceSchema(paths.dataDir, {appVersion:APP_VERSION});
} catch (error) {
  console.error(`[PiWeb] Startup failed: ${error.message}`);
  releaseInstanceLock();
  process.exit(1);
}
process.once('exit', () => releaseInstanceLock());

let listeningPort = PORT;
setTraceEnabled(instanceConfig.trace);
const activeRelease = readActiveRelease(instanceConfig.rootDir);
const updateMode = activeRelease && sameFilesystemPath(activeRelease.dir, instanceConfig.appDir)
  ? activeRelease.backend : null;
const activeMemoryLimit = updateMode === 'systemd'
  ? readActiveMemoryLimit(`piweb-${rootServiceId(instanceConfig.rootDir)}.service`)
  : undefined;
// Pass the configured Pi home to the embedded SDK.
process.env.PI_CODING_AGENT_DIR = paths.agentDir;

const health = createModuleHealth();
const pi = createPiAdapter(health);
const { createAgentSession, sessionEntryToContextMessages, ModelRuntime, SessionManager, findExactModelReferenceMatch } = pi;
const { resourceLoader, promptContext, contextFiles } = health.create('promptLoader', () => createPromptLoader(pi));

try { fs.mkdirSync(paths.workspaceDir, { recursive: true }); }
catch (error) { health.record('workspaces', error); }
try { fs.mkdirSync(path.join(paths.agentDir, 'skills'), { recursive: true }); }
catch (error) { health.record('piKernel', error); }

const json = sendJson;
const panelOf = req => req.headers['x-chat-panel'];
const secureCookies = value => (Array.isArray(value) ? value : [value])
  .map(cookie => (/;\s*secure\s*(?:;|$)/i.test(cookie) ? cookie : cookie + '; Secure'));

const serverEpoch = crypto.randomUUID();
const startedAt = Date.now();
const MAX_LOG_ENTRIES = 100;
const log = [];
const pushLog = entry => {
  log.push(entry);
  if (log.length > MAX_LOG_ENTRIES) log.splice(0, log.length - MAX_LOG_ENTRIES);
};
let activeShutdown = null;

const clientDiagnostics = createClientDiagnostics(paths.diagnosticsLog);
const sessionArchive = createSessionArchive(paths.sessionArchiveFile, {
  onError: error => health.recordTransient('sessionArchive', error),
});
const sessionStars = createSessionArchive(paths.sessionStarsFile, {
  onError: error => health.recordTransient('sessionStars', error),
});
const runtimeRegistry = createRuntimeRegistry();
const serverLog = createLogger('http');
const isArchivedSession = async id => (await sessionArchive.list()).has(id);

let sessionRegistry;
const send = payload => sessionRegistry.deliver(payload);
const broadcast = payload => sessionRegistry.broadcast(payload);

const workspaces = createWorkspaceService({
  dirsFile: paths.directoriesFile,
  defaultWorkspace: paths.workspaceDir,
  getPanelCwd: panel => sessionRegistry.readPanelContext(panel).cwd,
  onDirectoriesChanged: () => sessionIndex.remapWorkspaces(),
  beforeRemove(cwd) {
    if (piResources.blocks(cwd) || sessionRegistry.hasBusySessions(undefined, cwd) || sessionRegistry.hasActiveRequests(cwd)) {
      throw Object.assign(new Error(t('settings.error.busy')), {status:409});
    }
  },
  onRemoved(cwd, id) {
    try { piResources.forgetWorkspace(id); }
    catch (error) { health.recordTransient('piResources', error); }
    reloadPiResources(cwd);
  },
  readJson,
  json,
});

const sessionIndex = createSessionIndex(paths.sessionsDir, paths.sessionIndexFile, {
  defaultWorkspace: workspaces.defaultCwd(),
  resolveWorkspace: workspaces.resolveDirectory,
  onError: error => health.recordTransient('sessionIndex', error),
});
const sessionFiles = createSessionFiles({
  index: sessionIndex,
  archive: sessionArchive,
  managers: SessionManager,
  directory: paths.sessionsDir,
  defaultWorkspace: workspaces.defaultCwd(),
  getAllowedDirs: workspaces.dirs,
  getCurrentCwd: workspaces.defaultCwd,
});

const settingsManager = createSettingsManager({
  piFile: paths.settingsFile,
  localFile: paths.localSettingsFile,
  pendingFile: path.join(paths.configDir, 'pending-pi-settings.json'),
  canChange: () => !sessionRegistry.hasBusySessions() && !sessionRegistry.hasActiveRequests() && !piResources.blocks(),
  onChanged: ({ applied, piChanged, viewPreferences, pendingPi }) => {
    pushLog(`settings: ${applied.join(', ')}`);
    if (piChanged) {
      if (applied.some(key => ['packages','extensions','npmCommand'].includes(key))) reloadPiResources();
      else {
        pi.invalidateResourceReports();
        sessionRegistry.invalidate(undefined, { retire:applied.includes('cacheWarming') });
        broadcast({ kind:'model' });
      }
    }
    if (viewPreferences) broadcast({ kind: 'view-settings', preferences: viewPreferences });
    broadcast({ kind: 'pi-settings', pending: pendingPi });
  },
});

function promptPreferences(cwd) {
  const readParentAgentsOverride = workspaces.readParentAgentsOverride(cwd);
  return {
    readParentAgents: readParentAgentsOverride ?? (settingsManager.readLocal().readParentAgents !== false),
    readParentAgentsOverride,
    trust: piResources.policy(cwd).trust,
  };
}

function reloadPiResources(cwd) {
  pi.clearExtensionCache();
  pi.invalidateResourceReports(cwd);
  sessionRegistry.invalidate(cwd, { retire:true });
  if (cwd === undefined) broadcast({ kind:'model' });
  else sessionRegistry.broadcastWorkspace(cwd, { kind:'model' });
}

const piResources = createPiResources({
  file: path.join(paths.configDir, 'pi-resources.json'),
  agentDir: paths.agentDir,
  workspaceId: workspaces.workspaceIdFor,
  pi,
  settings: SETTINGS.filter(spec => spec.owner === 'pi'),
  changed: reloadPiResources,
  beforeGlobalMaintenance: () => settingsManager.applyPending(),
  quiesce: cwd => sessionRegistry.quiesceResources(cwd),
  busy: cwd => sessionRegistry.hasBusySessions(undefined, cwd) || sessionRegistry.hasActiveRequests(cwd),
});

const promptSettings = createPromptSettings({
  context: promptContext,
  allowedDirs: workspaces.dirs,
  currentDir: workspaces.defaultCwd,
  promptPreferences,
});

const providerAuth = createProviderAuthService({
  agentDir: paths.agentDir,
  modelsFile: paths.modelsFile,
  ModelRuntime,
  getSessionRegistry: () => sessionRegistry,
  deviceId: settingsManager.deviceId,
  send,
  broadcast,
  sendToPanel: (panel, payload) => sessionRegistry.sendToPanel(panel, payload),
  readJson,
  json,
});

async function buildSession(manager, cwd = workspaces.defaultCwd(), previous, options) {
  if (piResources.blocks(cwd)) throw Object.assign(new Error(t('resources.maintenance')), {status:409});
  const loader = resourceLoader(cwd, {
    resourcePolicy: piResources.policy(cwd),
    // Resolve the workspace preference for every new turn without replacing live sessions.
    beforeAgentStart: () => ({
      contextFiles: contextFiles(cwd, promptPreferences(cwd)),
      appendPrompt: savedManagement({ sessionManager: manager }).prompt,
    }),
  });
  await loader.reload();
  const created = await createAgentSession({
    ...options,
    cwd,
    sessionManager: manager,
    modelRuntime: await providerAuth.sessionRuntime(),
    resourceLoader: loader,
    previous,
  });
  return created.session;
}

sessionRegistry = createSessionRegistry({
  treeQuery: { home: os.homedir() },
  commandsQuery: { fallbackCwd: workspaces.defaultCwd },
  reloadResources: reloadPiResources,
  modelsQuery: {
    available: async session => (session?.modelRuntime ?? await providerAuth.runtime()).getAvailable(),
    nameFor: async id => (isManagedProvider(id) ? (await providerAuth.runtime()).getProvider(id)?.name : undefined),
  },
  targetsQuery: { sessionEntryToContextMessages },
  stateQuery: {
    sessionEntryToContextMessages,
    archived: isArchivedSession,
    workspaceIdFor: workspaces.workspaceIdFor,
  },
  archived: isArchivedSession,
  commandModels: { match: (value, available) => findExactModelReferenceMatch(value, available) },
  existingSessionNames: async cwd => (await sessionIndex.list(cwd)).map(session => session.name).filter(Boolean),
  onTranscriptChanged: file => sessionIndex.markFile(file),
  buildSession: (manager, cwd, previous, options) => runWork(independentRequest.beginWork,
    () => buildSession(manager, cwd, previous, options)),
  recentUnarchived: sessionFiles.recentUnarchived,
  getCurrentCwd: workspaces.defaultCwd,
  loadSession: (...args) => sessionFiles.load(...args),
  archivedSessions: isArchivedSession,
  managers: SessionManager,
  directory: paths.sessionsDir,
  attachmentDir: paths.uploadsDir,
  canReopen: canReopenSession,
  onRecoveryError: error => serverLog.error('session-recovery', { message: error?.message || String(error) }),
  onReady: record => {
    pushLog('session ready');
    console.log('[PiWeb]', record.session.model?.id, 'in', record.session.sessionManager.getCwd());
  },
});

const sessionApi = createSessionApi({
  sessionRegistry,
  sessionIndex,
  sessionArchive,
  sessionStars,
  recentUnarchived: sessionFiles.recentUnarchived,
  SessionManager,
  sessionsDir: paths.sessionsDir,
  defaultWorkspace: paths.workspaceDir,
  workspaces,
  readJson,
  json,
  broadcastWorkspace: (cwd, payload) => sessionRegistry.broadcastWorkspace(cwd, payload),
  health,
  serverEpoch,
  log,
  syncModels: providerAuth.syncModels,
});

const serveStatic = createStaticFileHandler({
  dir: DIR, publicDir: path.join(DIR, 'public'),
});

const independentRequest = await createIndependentRequestHandler({
  configDirectory: paths.configDir,
  voiceCacheDir: paths.voiceCacheDir,
  memoryConfig: { rootDir: instanceConfig.rootDir, active: activeMemoryLimit },
  updateConfig: {
    version: APP_VERSION,
    mode: updateMode ?? 'unmanaged',
    rootDir: instanceConfig.rootDir,
    statusFile: paths.updateStatusFile,
    lockFile: paths.updateLockFile,
    hasActiveWork: () => sessionRegistry.hasBusySessions() || sessionRegistry.hasActiveRequests(),
  },
  clientDiagnostics,
  json,
  readJson,
  health,
});

const globalRequest = createGlobalRequestHandler({
  json,
  readJson,
  promptSettings,
  piResources,
  workspaces,
  providerAuth,
  sessionApi,
  settingsGet: (_req, res) => json(res, { ...settingsManager.payload({ tools:pi.defaultToolOptions(), defaults:pi.settingsDefaults() }), trace: isTraceEnabled() }),
  settingsModels: async (_req, res) => {
    await providerAuth.syncModels();
    const runtime = await providerAuth.runtime();
    const models = (await runtime.getAvailable()).map(({id, name, provider}) =>
      ({id, name, provider, providerName:runtime.getProvider(provider)?.name}));
    return json(res, { models });
  },
  settingsPost: async (req, res) => {
    const body = await readJson(req);
    try {
      const advanced = settingsManager.advancedValues(body);
      const invalid = Object.keys(advanced).length ? await pi.validateSettingsValues(advanced) : null;
      if (invalid) return json(res, {error:t('settings.invalidPiValue', {key:invalid})}, 400);
      const changesModel = ['defaultProvider', 'defaultModel'].some(key =>
        Object.hasOwn(body?.patch ?? {}, key) || body?.remove?.includes?.(key));
      const runtime = changesModel ? await providerAuth.runtime() : null;
      return json(res, settingsManager.save(body, {
        validateModel: runtime ? (provider, model) => !!runtime.getModel(provider, model) : undefined,
        assertWritable(keys) {
          if (keys.includes('packages') && piResources.blocksGlobal()) {
            throw Object.assign(new Error(t('resources.maintenance')), {status:409});
          }
        },
      }));
    }
    catch (error) { return json(res, { error: error.message }, error.status || 500); }
  },
  panelOf,
  beginWork: independentRequest.beginWork,
});

async function bootstrap() {
  // The embedded library reads these settings at import time.
  for (const name of Object.keys(process.env)) {
    if (name.toUpperCase().startsWith('SIGNET_')) delete process.env[name];
  }
  process.env.SIGNET_TRUSTED_PROXIES = instanceConfig.trustedProxies.join(',');
  process.env.SIGNET_COOKIE_SECURE = instanceConfig.secureCookies ? '1' : '0';
  const { createSignet } = await import('node-signet');
  try {
    assertSignetCompatibility(createSignet);
  } catch (error) {
    console.error(`[PiWeb] Startup failed: ${error.message}`);
    releaseInstanceLock();
    process.exit(1);
  }
  fs.mkdirSync(paths.siteAuthDir, { recursive: true, mode: 0o700 });
  const signet = createSignet({
    dbPath: paths.siteAuthDb,
    mode: 'single',
    sessionCookie: cookies.session,
    csrfCookie: cookies.csrf,
  });
  const site = createSiteAccess({
    signet,
    readAppearance: independentRequest.readAppearance,
    csrfCookie: cookies.csrf,
    setupFile: paths.siteSetupFile,
    readJson,
    runtime: providerAuth.runtime,
    saveDefault: patch => settingsManager.save({ patch }),
    refreshModels: providerAuth.refreshModelState,
  });

  const routeGroups = [
    ['independentRoutes', (req, res, url) => independentRequest(req, res, url, site)],
    ['globalRoutes', globalRequest],
  ];

  async function dispatch(req, res) {
    let requestId = '';
    let route = '';
    let endWork;
    try {
      const requestStarted = performance.now();
      const url = new URL(req.url, 'http://localhost');
      route = url.pathname;
      requestId = crypto.randomUUID();
      return await runWithRequestContext({ requestId, method: req.method, route }, async () => {
      let sessionMs = 0;
      res.setHeader('x-pi-request-id', requestId);
      res.setHeader('x-pi-csrf-cookie', cookies.csrf);
      // A TLS-terminating proxy speaks plain HTTP to us, yet the browser's cookie must still be
      // marked Secure; the proxy reports the browser scheme in X-Forwarded-Proto.
      const secureRequest = req.socket.encrypted === true ||
        String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
      if (secureRequest) {
        const setHeader = res.setHeader.bind(res);
        res.setHeader = (name, value) => setHeader(name, String(name).toLowerCase() === 'set-cookie' ? secureCookies(value) : value);
      }

      if (!url.pathname.startsWith('/api/') && await serveStatic(req, res, url, site)) return;
      if (await site.handle(req, res, url.pathname)) return;

      let headersMs = 0;
      if (url.pathname === '/api/state') {
        const trace = isTraceEnabled();
        const transfer = phase => {
          const totalMs = Math.round(performance.now() - requestStarted);
          if (!trace && phase !== 'aborted' && totalMs <= 1500) return;
          serverLog.info('http-transfer', {
            phase, status: res.statusCode, totalMs, headersMs: Math.round(headersMs),
            bytes: Number(res.getHeader('content-length')) || 0, encoding: res.getHeader('content-encoding') || 'identity',
            finished: res.writableFinished, buffered: res.writableLength,
          });
        };
        if (trace) transfer('start');
        res.once('finish', bindRequestContext(() => transfer('finish')));
        res.once('close', bindRequestContext(() => { if (!res.writableFinished) transfer('aborted'); }));
      }
      const writeHead = res.writeHead.bind(res);
      res.writeHead = (...args) => {
        if (!res.headersSent) headersMs = performance.now() - requestStarted;
        if (!res.headersSent) res.setHeader('server-timing', `session;dur=${sessionMs.toFixed(1)}, app;dur=${Math.max(0, performance.now() - requestStarted - sessionMs).toFixed(1)}`);
        return writeHead(...args);
      };
      res.once('finish', bindRequestContext(() => {
        const totalMs = performance.now() - requestStarted;
        if (totalMs > 1500 && url.pathname !== '/api/events') {
          serverLog.warn('http-slow', {
            status: res.statusCode, totalMs: Math.round(totalMs), sessionMs: Math.round(sessionMs),
          });
        }
      }));

      if (url.pathname === '/api/modules') {
        if (req.method !== 'GET') return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET' });
        return json(res, health.status());
      }
      if (url.pathname === '/api/runtime') {
        if (req.method !== 'GET') return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET' });
        const mem = process.memoryUsage();
        const uploads = await inspectUploads(paths.uploadsDir);
        const subsystems = runtimeRegistry.snapshot();
        return json(res, {
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
          ...subsystems,
          uploads,
          modules: { ...health.status(), recentErrors: health.recentErrors() },
        });
      }
      if (url.pathname === '/api/events') {
        if (req.method !== 'GET') return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET' });
        return sessionApi.eventStream(req, res, url, site);
      }

      const { handled: handledByGroup, failure } = await dispatchRouteGroups(routeGroups, req, res, url);
      if (handledByGroup) return;
      if (!sessionApi.chatPaths.has(url.pathname)) {
        return failure && !res.headersSent
          ? json(res, { error: failure.message, code: failure.code, module: failure.module }, 503)
          : json(res, { error: t('error.noEndpoint') }, 404);
      }
      const chatHandler = sessionApi.chatRoutes.get(`${req.method} ${url.pathname}`) ?? sessionApi.chatRoutes.get(`* ${url.pathname}`);
      if (!chatHandler) {
        const allow = sessionApi.allowedChatMethods(url.pathname);
        return json(res, { error: t('site.methodNotAllowed') }, 405, allow ? { allow } : {});
      }
      if (admitsWork(chatHandler, req.method)) {
        endWork = independentRequest.beginWork();
        try { settingsManager.applyPending(); } catch (error) { health.recordTransient('settings', error); }
      }

      const fileSession = url.pathname === '/api/file' ? url.searchParams.get('sessionId') : null;
      if (['/api/models', '/api/prompt', '/api/model', '/api/chat-management'].includes(route)) await providerAuth.syncModels();
      const panel = fileSession ? undefined : panelOf(req);
      const requested = fileSession || req.headers['x-session-id'];
      const cwd = fileSession && !url.searchParams.has('workspace') ? undefined : workspaces.workspaceForRequest(url, panel);
      if (req.method === 'POST' && url.pathname !== '/api/abort' && piResources.blocks(cwd)) {
        return json(res, {error:t('resources.maintenance')}, 409);
      }
      const sessionStarted = performance.now();
      const handled = await sessionRegistry.runRequest({ method: req.method, panel, requested, cwd }, async () => {
        sessionMs = performance.now() - sessionStarted;
        if (req.method === 'POST' && sessionApi.archivedWritePaths.has(url.pathname) && await sessionRegistry.requestArchived()) {
          return json(res, { error: t('error.archivedReadOnlyUnarchive') }, 403);
        }
        if (req.method === 'POST' && url.pathname !== '/api/abort' && piResources.blocks(sessionRegistry.readRequestContext().cwd)) {
          return json(res, {error:t('resources.maintenance')}, 409);
        }
        sessionRegistry.bindRequestPanel();
        return chatHandler(req, res, url);
      });
      if (!handled) return json(res, { error: t('error.sessionExpired') }, 409);
      });
    } catch (error) {
      if (error?.code === 'updateDraining') {
        req.resume();
        return json(res, { error: error.message, code: error.code }, error.status);
      }
      if (error?.code === 'MODULE_UNAVAILABLE') {
        serverLog.error('module-unavailable', { requestId, route, module: error.module, message: error.message });
        if (!res.headersSent) return json(res, { error: error.message, code: error.code, module: error.module }, 503);
        return res.end();
      }
      const status = error.status || error.statusCode;
      if (!status || status >= 500) {
        serverLog.error('request-failed', { requestId, method: req.method, route, status: status || 500, message: error?.message || String(error) });
      }
      if (!res.headersSent) json(res, { error: error.message }, status || 500);
      else res.end();
    } finally {
      endWork?.();
    }
  }

  const server = http.createServer((req, res) => {
    dispatch(req, res).catch(error => {
      serverLog.error('dispatch-failed', { message: error?.message || String(error) });
      if (!res.headersSent) res.writeHead(500).end();
      else res.end();
    });
  });

  server.on('error', error => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[PiWeb] Port ${HOST}:${PORT} is already in use. Update "port" in ${instanceConfig.configPath} and try again.`);
      releaseInstanceLock();
      process.exit(1);
    }
    console.error('[PiWeb] listen failed:', error.message);
  });

  let idleSweep, uploadSweep, settingsSweep;
  runtimeRegistry.register('sessions', { metrics: () => sessionRegistry.metrics(), shutdown: () => sessionRegistry.shutdown() });
  runtimeRegistry.register('sessionIndex', { shutdown: () => sessionIndex.close() });
  runtimeRegistry.register('voice', { metrics: () => independentRequest.voiceRuntimeInfo?.() ?? null, shutdown: () => independentRequest.shutdown?.() });

  server.listen(PORT, HOST, () => {
    listeningPort = server.address().port;
    idleSweep = setInterval(async () => {
      try { await sessionRegistry.sweepIdle(); }
      catch (error) { health.recordTransient('sessionRegistry', error); }
    }, 30_000);
    idleSweep.unref();
    const cleanUploads = () => sweepUploads(paths.uploadsDir).catch(error => health.recordTransient('uploadsCleanup', error));
    void cleanUploads();
    uploadSweep = setInterval(cleanUploads, 60 * 60_000);
    uploadSweep.unref();
    const applyPending = () => {
      try { settingsManager.applyPending(); }
      catch (error) { health.recordTransient('settings', error); }
      sessionRegistry.stopIdleResources();
    };
    applyPending();
    settingsSweep = setInterval(applyPending, 500);
    settingsSweep.unref();
    console.log(`[PiWeb] http://${HOST}:${listeningPort} (v${APP_VERSION}, root: ${instanceConfig.rootDir})`);
  });

  let shuttingDown = false;
  const shutdown = async (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceExit = setTimeout(() => {
      releaseInstanceLock();
      process.exit(code);
    }, 5_000);
    forceExit.unref();
    clearInterval(idleSweep);
    clearInterval(uploadSweep);
    clearInterval(settingsSweep);
    try { await runtimeRegistry.shutdownAll(); } catch {}
    try { signet.close?.(); } catch {}
    try { server.closeIdleConnections?.(); } catch {}
    await new Promise(resolve => server.close(() => resolve()));
    clearTimeout(forceExit);
    releaseInstanceLock();
    process.exit(code);
  };
  activeShutdown = shutdown;
  process.once('SIGTERM', () => void shutdown(0));
  process.once('SIGINT', () => void shutdown(0));
  process.on('message', message => {
    if (message && typeof message === 'object' && message.type === 'piweb:shutdown') {
      void shutdown(0);
    }
  });
}

function startFallback() {
  const server = http.createServer((_req, res) => {
    json(res, { error: t('error.serviceUnavailable'), code: 'STARTUP_FAILED' }, 503);
  });
  server.on('error', error => console.error('[PiWeb] fallback server failed:', error.message));
  server.listen(PORT, HOST, () => console.log(`[PiWeb] fallback mode http://${HOST}:${PORT}`));
}

process.on('uncaughtException', error => {
  console.error('[PiWeb] uncaughtException:', error);
  health.recordTransient('process', error);
  if (activeShutdown) void activeShutdown(1);
});
process.on('unhandledRejection', reason => {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  console.error('[PiWeb] unhandledRejection:', error);
  health.recordTransient('process', error);
});

health.subscribe(entry => {
  try { broadcast({ kind: 'module-error', module: entry.module, message: entry.message, at: entry.at }); }
  catch {}
});

bootstrap().catch(error => {
  releaseInstanceLock();
  console.error('[PiWeb] startup failed:', error);
  health.record('startup', error);
  startFallback();
});
