import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { t } from './core/i18n.mjs';
import { sendJson } from './core/http-response.mjs';
import { acquireInstanceLock, assertInstanceSchema, assertSignetCompatibility, initializeConfigFile, loadInstanceConfig, readActiveRelease, rootServiceId, verifyInstanceSchema } from './core/instance-config.mjs';
import { sameFilesystemPath } from './core/instance-paths.mjs';
import { createLogger, setTraceEnabled } from './core/logger.mjs';
import { createModuleHealth } from './core/module-health.mjs';
import { createPiAdapter } from './core/pi-adapter.mjs';
import { createPiResources } from './features/workspace/pi-resources.mjs';
import { createPromptSettings, createSystemPromptSettings } from './features/settings/prompt-settings.mjs';
import { createMemoryLimit, readActiveMemoryLimit } from './features/settings/memory-limit.mjs';
import { createAgentSessionService } from './core/agent-session-service.mjs';
import { readJson } from './core/request-json.mjs';
import { createRuntimeRegistry } from './core/runtime-registry.mjs';
import { createStaticFileHandler } from './core/static-files.mjs';
import { sweepUploads } from './core/uploads-cleanup.mjs';

import { createProviderAuthService } from './features/auth/provider-auth.mjs';
import { createSessionApi } from './features/chat/session-api.mjs';
import { createSessionArchive } from './features/chat/session-archive.mjs';
import { canReopenSession, createSessionFiles } from './features/chat/session-files.mjs';
import { createSessionDrafts } from './features/chat/session-drafts.mjs';
import { createSessionIndex } from './features/chat/session-index.mjs';
import { createSessionRegistry } from './features/chat/session-registry.mjs';
import { createSessionSearch, searchText } from './features/chat/session-search.mjs';
import { createSessionService } from './features/chat/session-service.mjs';
import { isManagedProvider } from './features/settings/custom-providers.mjs';
import { createSettingsManager } from './features/settings/settings-manager.mjs';
import { createSiteAccess } from './features/settings/site-access.mjs';
import { createUpdates } from './features/updates/service.mjs';
import { createWorkspaceService } from './features/workspace/workspace-service.mjs';

import { createRequestDispatcher, panelOf } from './routes/request-dispatch.mjs';
import { createGlobalRequestHandler } from './routes/global-routes.mjs';
import { createIndependentRequestHandler } from './routes/independent-routes.mjs';
import { createUpdateRequestHandler } from './routes/update-routes.mjs';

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
process.env.PI_CODING_AGENT_DIR = paths.agentDir;

const health = createModuleHealth();
const pi = createPiAdapter(health);
const { sessionEntryToContextMessages, ModelRuntime, SessionManager, findExactModelReferenceMatch } = pi;
try { fs.mkdirSync(paths.workspaceDir, { recursive: true }); }
catch (error) { health.record('workspaces', error); }
try { fs.mkdirSync(path.join(paths.agentDir, 'skills'), { recursive: true }); }
catch (error) { health.record('piKernel', error); }

const json = sendJson;
const serverEpoch = crypto.randomUUID();
const startedAt = Date.now();
const MAX_LOG_ENTRIES = 100;
const log = [];
const pushLog = entry => {
  log.push(entry);
  if (log.length > MAX_LOG_ENTRIES) log.splice(0, log.length - MAX_LOG_ENTRIES);
};
let activeShutdown = null;

const sessionArchive = createSessionArchive(paths.sessionArchiveFile, {
  onError: error => health.recordTransient('sessionArchive', error),
});
const sessionStars = createSessionArchive(paths.sessionStarsFile, {
  onError: error => health.recordTransient('sessionStars', error),
});
const runtimeRegistry = createRuntimeRegistry();
const serverLog = createLogger('http');
const isArchivedSession = async id => (await sessionArchive.list()).has(id);

let sessionRegistry, updates;
const send = payload => sessionRegistry.deliver(payload);
const broadcast = payload => sessionRegistry.broadcast(payload);

const workspaces = createWorkspaceService({
  dirsFile: paths.directoriesFile,
  defaultWorkspace: paths.workspaceDir,
  getPanelCwd: panel => sessionRegistry.application.readPanelContext(panel).cwd,
  onDirectoriesChanged: () => sessionIndex.remapWorkspaces(),
  beforeRemove(cwd) {
    agentSessions.resources.assertAvailable(cwd);
    if (sessionRegistry.hasBusySessions(cwd) || sessionRegistry.hasActiveRequests(cwd)) {
      throw Object.assign(new Error(t('settings.error.busy')), {status:409});
    }
  },
  onRemoved(cwd) {
    try { agentSessions.reloadResources(cwd); }
    catch (error) { health.recordTransient('piResources', error); }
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
});

const draftStore = createSessionDrafts({
  file:path.join(paths.configDir, 'session-drafts.json'), managers:SessionManager, directory:paths.sessionsDir,
  allowed:workspaces.dirs, readPreferences:pi.readDraftPreferences, restorePreferences:pi.restoreDraftPreferences,
});

const settingsManager = createSettingsManager({
  piFile: paths.settingsFile,
  localFile: paths.localSettingsFile,
  queueFile: path.join(paths.configDir, 'queued-pi-settings.json'),
  canApply: () => {
    if (sessionRegistry.hasBusySessions() || sessionRegistry.hasActiveRequests()) return false;
    try { agentSessions.resources.assertAvailable(undefined); }
    catch (error) { if (error.status === 409) return false; throw error; }
    return true;
  },
  onApplied: keys => {
    if (keys.some(key => !['defaultProvider', 'defaultModel', 'defaultThinkingLevel'].includes(key))) {
      agentSessions.reloadResources();
    } else {
      broadcast({kind:'view-settings'});
    }
  },
  onPending: pending => broadcast({kind:'pending-settings', pending}),
  pi,
});

const agentSessions = createAgentSessionService({
  pi, health, workspaces, paths, settings:settingsManager, createPiResources,
  getRegistry:() => sessionRegistry,
  getModelRuntime:() => providerAuth.sessionRuntime(),
});

function applyPendingSettings() {
  try { settingsManager.applyPending(); }
  catch (error) { health.recordTransient('settings', error); }
}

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

sessionRegistry = createSessionRegistry({
  commandsQuery: { fallbackCwd: workspaces.defaultCwd },
  reloadResources: agentSessions.reloadResources,
  serverEpoch,
  modelsQuery: {
    available: async session => (session?.modelRuntime ?? await providerAuth.runtime()).getAvailable(),
    nameFor: async id => (isManagedProvider(id) ? (await providerAuth.runtime()).getProvider(id)?.name : undefined),
  },
  stateQuery: {
    sessionEntryToContextMessages,
    archived: isArchivedSession,
    workspaceIdFor: workspaces.workspaceIdFor,
  },
  archived: isArchivedSession,
  commandModels: { match: (value, available) => findExactModelReferenceMatch(value, available) },
  existingSessionNames: async cwd => (await sessionIndex.list(cwd)).map(session => session.name).filter(Boolean),
  onTranscriptChanged: file => sessionIndex.markFile(file),
  buildSession:async (manager, cwd) => {
    const finish = updates?.beginWork();
    try { return await agentSessions.build(manager, cwd); }
    finally { finish?.(); }
  },
  files: sessionFiles,
  getCurrentCwd: workspaces.defaultCwd,
  allowsWorkspace:workspaces.allows,
  managers: SessionManager,
  directory: paths.sessionsDir,
  attachmentDir: paths.uploadsDir,
  canReopen: canReopenSession,
  draftStore,
  onRecoveryError: error => serverLog.error('session-recovery', { message: error?.message || String(error) }),
  onReady: record => {
    pushLog('session ready');
    console.log('[PiWeb]', record.session.model?.id, 'in', record.session.sessionManager.getCwd());
  },
});

const sessionService = createSessionService({
  runtime:sessionRegistry.application,
  sessionIndex,
  sessionArchive,
  sessionStars,
  searchSession:createSessionSearch({
    readHistory:sessionRegistry.application.readSearchHistory,
    resolveDirectory:workspaces.resolveDirectory,
    defaultWorkspace:workspaces.defaultCwd(),
  }),
  searchText,
  workspaces,
  moduleStatus:() => health.status().modules,
  serverEpoch,
  log,
  syncModels: providerAuth.syncModels,
});
const sessionApi = createSessionApi({service:sessionService, readJson, json});

const serveStatic = createStaticFileHandler({
  dir: DIR, publicDir: path.join(DIR, 'public'),
});

const independentRequest = await createIndependentRequestHandler({
  configDirectory: paths.configDir,
  onAppearanceChanged: () => broadcast({kind:'appearance'}),
  voiceCacheDir: paths.voiceCacheDir,
  memoryLimit:createMemoryLimit(instanceConfig.rootDir,
    readActiveMemoryLimit('piweb-' + rootServiceId(instanceConfig.rootDir) + '.service')),
  readJson,
  json,
  health,
});

try {
  const active = readActiveRelease(instanceConfig.rootDir);
  const mode = active && sameFilesystemPath(active.dir, instanceConfig.appDir) ? active.backend : 'unmanaged';
  updates = await createUpdates({
    version: APP_VERSION,
    mode,
    rootDir: instanceConfig.rootDir,
    lockFile: paths.updateLockFile,
    statusFile: paths.updateStatusFile,
    hasActiveWork: () => {
      const voice = independentRequest.voiceRuntimeInfo();
      return sessionRegistry.hasBusySessions() || sessionRegistry.hasActiveRequests() || !!(voice?.busy || voice?.preparing);
    },
  });
} catch (error) {
  health.recordTransient('updates', error);
}
const updateRequest = createUpdateRequestHandler({ updates, json, readJson, log: serverLog });

const globalRequest = createGlobalRequestHandler({
  json,
  readJson,
  piResources:agentSessions.resources,
  projectPrompts:createPromptSettings({context:agentSessions.projectContext, agentDir:paths.agentDir}),
  systemPrompts:createSystemPromptSettings(paths.agentDir),
  projectPreferences:agentSessions.projectPreferences,
  workspaces,
  providerAuth,
  sessionApi,
  settings:settingsManager,
  onViewChanged: () => broadcast({kind:'view-settings'}),
  settingsLayers:cwd => pi.settingsLayers(cwd, paths.agentDir, agentSessions.resources.trust(cwd).trusted),
  effectiveImageAutoResize:cwd => {
    const trusted = pi.projectTrust(cwd, paths.agentDir, agentSessions.resources.policy(cwd).trust);
    return pi.imageAutoResize(cwd, paths.agentDir, trusted);
  },
  panelOf,
});

async function bootstrap() {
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
    saveDefault: settingsManager.saveDefault,
    refreshModels: providerAuth.refreshModelState,
  });

  const dispatch = createRequestDispatcher({
    independentRequest, globalRequest, updateRequest, beginWork: updates?.beginWork, site, serveStatic, cookies, serverLog, health, json,
    paths, runtimeRegistry, startedAt, sessionApi, sessionService, providerAuth,
    assertResourcesAvailable:agentSessions.resources.assertAvailable, applyPendingSettings,
  });

  const server = http.createServer((req, res) => {
    dispatch(req, res).catch(error => {
      serverLog.error('dispatch-failed', { message: error?.message || String(error) });
      if (!res.headersSent) res.writeHead(500).end();
      else res.end();
    });
  });

  server.on('error', error => {
    if ('code' in error && error.code === 'EADDRINUSE') {
      console.error(`[PiWeb] Port ${HOST}:${PORT} is already in use. Update "port" in ${instanceConfig.configPath} and try again.`);
      releaseInstanceLock();
      process.exit(1);
    }
    console.error('[PiWeb] listen failed:', error.message);
  });

  let idleSweep, uploadSweep, resourceSweep;
  runtimeRegistry.register('sessions', { metrics: () => sessionRegistry.metrics(), shutdown: () => sessionRegistry.shutdown() });
  runtimeRegistry.register('sessionIndex', { shutdown: () => sessionIndex.close() });
  runtimeRegistry.register('voice', { metrics: () => independentRequest.voiceRuntimeInfo?.() ?? null, shutdown: () => independentRequest.shutdown?.() });

  server.listen(PORT, HOST, () => {
    const address = server.address();
    if (address && typeof address !== 'string') listeningPort = address.port;
    idleSweep = setInterval(async () => {
      try { await sessionRegistry.sweepIdle(); }
      catch (error) { health.recordTransient('sessionRegistry', error); }
    }, 30_000);
    idleSweep.unref();
    const cleanUploads = () => sweepUploads(paths.uploadsDir).catch(error => health.recordTransient('uploadsCleanup', error));
    void cleanUploads();
    uploadSweep = setInterval(cleanUploads, 60 * 60_000);
    uploadSweep.unref();
    const sweepResources = () => {
      applyPendingSettings();
      sessionRegistry.stopIdleResources();
    };
    sweepResources();
    resourceSweep = setInterval(sweepResources, 500);
    resourceSweep.unref();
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
    clearInterval(resourceSweep);
    try { await runtimeRegistry.shutdownAll(); } catch {}
    try { if ('close' in signet && typeof signet.close === 'function') signet.close(); } catch {}
    try { server.closeIdleConnections?.(); } catch {}
    await new Promise(resolve => server.close(() => resolve(undefined)));
    clearTimeout(forceExit);
    releaseInstanceLock();
    process.exit(code);
  };
  activeShutdown = shutdown;
  process.once('SIGTERM', () => void shutdown(0));
  process.once('SIGINT', () => void shutdown(0));
  process.on('message', message => {
    if (message && typeof message === 'object' && 'type' in message && message.type === 'piweb:shutdown') {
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
