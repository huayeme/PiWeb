import { t } from './core/i18n.mjs';
import './public/chat/chat-rules.js';
import './public/core/workspace-link.js';
const chatRules=globalThis.PiChatRules;

import http from "node:http";
import os from "node:os";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from 'node:module';
import { createModuleHealth } from './core/module-health.mjs';
import { findMessageSnippet, searchText } from './features/chat/session-search.mjs';
import { sendText } from './core/http-response.mjs';
import { pipeline } from 'node:stream/promises';
import { outputFileChunks } from './core/output-files.mjs';
import { createSiteAccess, sendSiteJson } from './features/settings/site-access.mjs';
import { createCustomProviders, isManagedProvider } from './features/settings/custom-providers.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.PIWEB_DATA_DIR || DIR);

// One process serves both the browser shell and the API, so PiWeb listens on a single port.
const PUBLIC = path.join(DIR, 'public');
const SIGNET_STYLE = (() => { try { return fileURLToPath(new URL('./public/style.css', import.meta.resolve('node-signet'))); } catch { return null; } })();
// Math typesetting ships inside the katex package; its stylesheet loads fonts relative to itself,
// so the whole dist directory is served under one prefix.
const KATEX_ROOT = (() => { try { return fs.realpathSync(path.dirname(fileURLToPath(import.meta.resolve('katex/dist/katex.min.js')))); } catch { return null; } })();
const ASSETS = new Map([['/message-content.js', 'shared/message-content.js'], ['/i18n.js', 'shared/i18n.js'], ...(SIGNET_STYLE ? [['/signet/style.css', SIGNET_STYLE]] : [])]);
const mimeOf = file => ({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.webmanifest':'application/manifest+json'})[path.extname(file)] || 'application/octet-stream';

// The Pi kernel home is pinned to this instance's agent/ dir; ~/.pi is never read or written. An env var still overrides it.
const AGENT_DIR = (() => {
  const env = process.env.PI_CODING_AGENT_DIR;
  return env ? path.resolve(env.replace(/^~(?=$|[\\/])/, os.homedir())) : path.join(DATA_DIR, "agent");
})();
process.env.PI_CODING_AGENT_DIR = AGENT_DIR;

const health = createModuleHealth();

const load = (module, file) => health.load(module, new URL(file, import.meta.url).href);

const deps = Object.fromEntries(await Promise.all([
  ["newChat", "./features/chat/new-chat.mjs"],
  ["chatManagement", "./features/chat/chat-management.mjs"],
  ["sessionFiles", "./features/chat/session-files.mjs"],
  ["requestJson", "./core/request-json.mjs"],
  ["globalRoutes", "./routes/global-routes.mjs"],
  ["independentRoutes", "./routes/independent-routes.mjs"],
  ["clientDiagnostics", "./features/diagnostics/client-diagnostics.mjs"],
  ["workspaces", "./features/workspace/workspace-directories.mjs"],
  ["sessionArchive", "./features/chat/session-archive.mjs"],
  ["sessionIndex", "./features/chat/session-index.mjs"],
  ["workspaceFiles", "./features/workspace/workspace-files.mjs"],
  ["sessionRegistry", "./features/chat/session-registry.mjs"],
  ["settings", "./features/settings/settings-manager.mjs"],
  ["promptLoader", "./core/prompt-loader.mjs"],
  ["promptSettings", "./features/settings/prompt-settings.mjs"],
].map(([module, file]) => load(module, file).then(namespace => [module, namespace]))));

const { createSavedChat } = deps["newChat"];
const { savedManagement, applyManagement, manageChat } = deps["chatManagement"];
const { createSessionFiles } = deps["sessionFiles"];
const { readJson } = deps["requestJson"];
const { createGlobalRequestHandler } = deps["globalRoutes"];
const { createIndependentRequestHandler } = deps["independentRoutes"];
const { createClientDiagnostics } = deps["clientDiagnostics"];
const { isWorkspaceDirectory, loadWorkspaceDirectories, saveWorkspaceDirectories, removeWorkspaceDirectory } = deps["workspaces"];
const { createSessionArchive } = deps["sessionArchive"];
const { createSessionIndex } = deps["sessionIndex"];
const { workspaceFiles } = deps["workspaceFiles"];
const { createSessionRegistry } = deps["sessionRegistry"];
const { createSettingsManager } = deps["settings"];
const { resourceLoader, promptContext } = deps["promptLoader"];
const { createPromptSettings } = deps["promptSettings"];

const requireSdk = createRequire(import.meta.url);

const SDK_ENTRY = (() => {
  try { return fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")); }
  catch { return null; }
})();
let kernelNamespace;
function kernel() {
  if (kernelNamespace) return kernelNamespace;
  try {
    if (!SDK_ENTRY) throw new Error("Pi kernel entry not found");
    kernelNamespace = requireSdk(SDK_ENTRY);
  } catch (error) { health.record("piKernel", error); kernelNamespace = health.stub("piKernel"); }
  return kernelNamespace;
}
const createAgentSession = (...args) => kernel().createAgentSession(...args);
const sessionEntryToContextMessages = (...args) => kernel().sessionEntryToContextMessages(...args);
const lazyStatic = get => new Proxy({}, { get: (_target, key) => {
  const owner = kernel()[get];
  const value = owner[key];
  return typeof value === 'function' ? value.bind(owner) : value;
} });
const ModelRuntime = lazyStatic('ModelRuntime');
const SessionManager = lazyStatic('SessionManager');

const PI_PKG = (() => {
  try { return path.dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))); }
  catch (error) { health.record("piKernel", error); return null; }
})();
async function piInternal(module, file, key, fallback) {
  try { return (await import(path.join(PI_PKG, file)))[key]; }
  catch (error) { health.record(module, error); return fallback; }
}
const BUILTIN_SLASH_COMMANDS = await piInternal("piSlashCommands", "core/slash-commands.js", "BUILTIN_SLASH_COMMANDS", []);
const clientDiagnostics = health.create("clientDiagnostics", () => createClientDiagnostics(process.env.PIWEB_DIAGNOSTICS_LOG || path.join(DATA_DIR, 'client-diagnostics.log')));
const PORT = Number(process.env.PORT || 5599);
const HOST = process.env.HOST || "127.0.0.1";
const DEFAULT_WORKSPACE = path.resolve(process.env.PIWEB_CWD || path.join(DATA_DIR, "workspace"));
const SESSIONS = path.join(DATA_DIR, "sessions");
const CONFIG = path.join(DATA_DIR, "config");

const sessionIndex = health.create("sessionIndex", () => createSessionIndex(SESSIONS, path.join(CONFIG, "session-index.json")));
const sessionArchive = health.create("sessionArchive", () => createSessionArchive(path.join(CONFIG, "session-archive.json")));
const sessionStars = health.create("sessionArchive", () => createSessionArchive(path.join(CONFIG, 'session-stars.json')));
const DIRS_FILE = path.join(CONFIG, "directories.json");
const LOCAL_FILE = path.join(CONFIG, "PiWeb.json");
const MODELS_PATH = process.env.PI_MODELS_PATH || path.join(AGENT_DIR, "models.json");
const customProviders = createCustomProviders(MODELS_PATH);
const SETTINGS_FILE = path.join(AGENT_DIR, "settings.json");

try { fs.mkdirSync(DEFAULT_WORKSPACE, { recursive: true }); }
catch (error) { health.record("workspaces", error); }
try { fs.mkdirSync(path.join(AGENT_DIR, "skills"), { recursive: true }); }
catch (error) { health.record("piKernel", error); }

let dirState = health.create("workspaces", () => loadWorkspaceDirectories(DIRS_FILE, DEFAULT_WORKSPACE));
function updateDirs(update) {
  const next = structuredClone(dirState);
  update(next);
  saveWorkspaceDirectories(DIRS_FILE, next);
  dirState = next;
}
const workspaceIdFor = cwd => dirState.ids[cwd];
const directoryForId = id => typeof id === 'string' && dirState.dirs.find(dir => workspaceIdFor(dir) === id);
// The saved current directory is the default for an unscoped entry, not the state of an open page.
const defaultCwd = () => dirState.current;
const sessionFiles = health.create("sessionFiles", () => createSessionFiles({index:sessionIndex, archive:sessionArchive,
  managers:SessionManager, directory:SESSIONS, defaultWorkspace:DEFAULT_WORKSPACE,
  getAllowedDirs:() => dirState.dirs, getCurrentCwd:defaultCwd}));
const {recentUnarchived} = sessionFiles;

const unavailableWorkspace = () => Object.assign(new Error(t('workspace.unavailable')), {status:404});
function workspaceForRequest(url, panel) {
  const requested = url.searchParams.get('workspace');
  const bound = sessionRegistry.readPanelContext(panel).cwd;
  // Old bookmarks may name a registered directory. The first snapshot replaces it with its ID.
  const cwd = requested === null ? bound ?? defaultCwd()
    : directoryForId(requested) || (dirState.dirs.includes(requested) ? requested : null);
  if (!cwd || !dirState.dirs.includes(cwd) || !isWorkspaceDirectory(cwd)) throw unavailableWorkspace();
  if (panel && bound && bound !== cwd) throw Object.assign(new Error(t('workspace.wrongTab')), {status:409});
  return cwd;
}

function directoryToRegister(dir) {
  if (typeof dir !== 'string' || !dir.trim()) throw Object.assign(new Error(t('workspace.emptyPath')), {status:400});
  const cwd = path.resolve(dir.trim().replace(/^~(?=\/|$)/, os.homedir()));
  if (!isWorkspaceDirectory(cwd)) throw Object.assign(new Error(t('workspace.missingPath', {path:cwd})), {status:400});
  return cwd;
}

function registerDirectory(cwd) {
  if (!workspaceIdFor(cwd)) updateDirs(next => {
    next.dirs.push(cwd);
    next.ids[cwd] = crypto.randomUUID();
  });
  return workspaceIdFor(cwd);
}

function dirSuggest() {
  const out = [...dirState.dirs];
  for (const p of ["projects", "code"].map(name=>path.join(os.homedir(), name))) {
    if (fs.existsSync(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

const settingsManager = health.create("settings", () => createSettingsManager({piFile:SETTINGS_FILE,localFile:LOCAL_FILE,
  canChange:()=>!sessionRegistry.hasBusySessions(),
  onChanged:({applied})=>{
    sessionRegistry.invalidate();
    log.push(`settings: ${applied.join(", ")}`);
    send({kind:'model'});
  }}));
const readSettings = settingsManager.readPi;
const readLocal = settingsManager.readLocal;
const promptSettings = health.create("promptSettings", () => createPromptSettings({
  context:promptContext, allowedDirs:() => dirState.dirs, currentDir:defaultCwd,
  readParentAgents:() => readLocal().readParentAgents !== false,
}));

const isArchivedSession = async id => (await sessionArchive.list()).has(id);

const serverEpoch = crypto.randomUUID();
const send = payload => sessionRegistry.deliver(payload);
const broadcast = payload => sessionRegistry.broadcast(payload);

const sessionRegistry = health.create("sessionRegistry", () => createSessionRegistry({treeQuery:{home:os.homedir()}, commandsQuery:{builtinCommands:BUILTIN_SLASH_COMMANDS, fallbackCwd:defaultCwd}, modelsQuery:{sync:() => syncModels(), available:async() => (await runtime()).getAvailable(), nameFor:async id => isManagedProvider(id) ? (await runtime()).getProvider(id)?.name : undefined}, targetsQuery:{sessionEntryToContextMessages}, stateQuery:{sessionEntryToContextMessages,
  archived:isArchivedSession,
  workspaceIdFor},
  archived:isArchivedSession,
  commandModels:{match:(value, available) => findExactModelReferenceMatch(value, available)},
  existingSessionNames:async () => (await sessionIndex.list()).map(session => session.name).filter(Boolean),
  buildSession: (...args) => buildSession(...args),
  recentUnarchived, getCurrentCwd: defaultCwd,
  loadSession: (...args) => sessionFiles.load(...args), reopenSession: manager => sessionFiles.reopen(manager),
  archivedSessions: isArchivedSession,
  managers: SessionManager, directory: SESSIONS, attachmentDir: path.join(os.tmpdir(), "PiWeb-uploads"),
  onRecoveryError: error => console.error("[session-recovery]",error.message),
  onReady: record => {
    log.push("session ready");
    console.log("[PiWeb]", record.session.model?.id, "in", record.session.sessionManager.getCwd());
  }}));
const {newSession, openLiveSession, switchSession, rebuildSession} = sessionRegistry;
const log = [];
const AUTH_FILE = path.join(AGENT_DIR, "auth.json");
const LEGACY_AUTH_FILE = path.join(CONFIG, "auth.json");
// Credentials live where Pi itself keeps them (agent/auth.json), so Pi-native extensions and
// task sessions share them. Older builds wrote config/auth.json; merge it in once, then drop it.
function migrateAuth() {
  let legacy;
  try { legacy = JSON.parse(fs.readFileSync(LEGACY_AUTH_FILE, "utf8")); }
  catch { return; }
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return;
  let current = {};
  try { current = JSON.parse(fs.readFileSync(AUTH_FILE, "utf8")); } catch {}
  if (!current || typeof current !== "object" || Array.isArray(current)) current = {};
  const merged = { ...legacy, ...current };
  try {
    if (Object.keys(merged).length) fs.writeFileSync(AUTH_FILE, JSON.stringify(merged, null, 2), { mode: 0o600 });
    fs.rmSync(LEGACY_AUTH_FILE, { force: true });
  } catch (error) { console.error("[PiWeb] auth migration failed:", error.message); }
}

function localConfig() {
  fs.mkdirSync(AGENT_DIR, { recursive: true });
  return { authPath: AUTH_FILE, modelsPath: MODELS_PATH };
}
migrateAuth();

let modelRuntimeCache = null;
let modelsStamp = null;

function modelsMtime() {
  try { return fs.statSync(MODELS_PATH).mtimeMs; } catch { return 0; }
}

function runtime() {
  if (!modelRuntimeCache) {
    modelsStamp = modelsMtime();
    modelRuntimeCache = ModelRuntime.create(localConfig());
  }
  return modelRuntimeCache;
}

async function syncModels() {
  if (modelsStamp === null) return;
  if (modelsMtime() === modelsStamp) return;
  if (sessionRegistry.listStatus().some((r) => r.streaming)) return;
  modelRuntimeCache = null;
  await rebuildSession();
}

async function buildSession(manager, cwd = defaultCwd()) {

  const loader = resourceLoader(cwd, {
    readParentAgents: readLocal().readParentAgents !== false,
    extensionFactories: [pi => {

      pi.on('before_agent_start', event => {
        const loaded = promptContext(cwd, {readParentAgents:readLocal().readParentAgents !== false});
        event.systemPromptOptions.customPrompt = loaded.systemPrompt;
        event.systemPromptOptions.contextFiles = loaded.contextFiles;
        const prompt = savedManagement({sessionManager:manager}).prompt;
        if (prompt) event.systemPromptOptions.appendSystemPrompt =
          [event.systemPromptOptions.appendSystemPrompt, prompt].filter(Boolean).join("\n\n");
      });
    }],
  });
  await loader.reload();
  const created = await createAgentSession({ cwd, sessionManager: manager, modelRuntime: await runtime(), resourceLoader: loader });
  try {

  if (!(await sessionArchive.list()).has(manager.getSessionId()) && readSettings().defaultThinkingLevel === undefined) created.session.setThinkingLevel?.(chatRules.defaultThinking);
  applyManagement(created.session);
  return created.session;
  } catch(error) { created.session.dispose?.(); throw error; }
}

async function bootstrap() {
  // The socket peer is the real client; a proxy in front must be declared with SIGNET_TRUSTED_PROXIES.
  const { createSignet } = await import('node-signet');
  const authDir = path.join(CONFIG, 'site-auth');
  fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
  const site = createSiteAccess({
    signet: createSignet({ dbPath: path.join(authDir, 'signet.db'), mode: 'single' }),
    setupFile: path.join(authDir, 'setup-complete'), readJson, runtime,
    saveDefault: patch => settingsManager.save({ patch }), refreshModels: refreshModelState,
  });

  const routeFailure = { current: null };
  async function callRoute(module, req, res, url, fn) {
    try { return await fn(); }
    catch (error) {
      if (error?.code !== 'MODULE_UNAVAILABLE') throw error;
      console.error(`[PiWeb] ${module}:`, error.message);
      routeFailure.current = error;
      return false;
    }
  }

  function eventStream(req, res, url) {
    const panel = url.searchParams.get('panel') ?? panelOf(req);
    workspaceForRequest(url, panel);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', connection: 'keep-alive' });
    res.write(':ok\n\n');
    site.watchSession(req, res);
    // Opening or reconnecting the event stream must not select a conversation for the page.
    const disconnect = sessionRegistry.subscribe(res, panel);
    const { sessionId, streaming, sequence } = sessionRegistry.readPanelContext(panel);
    sessionRegistry.write(res, `data: ${JSON.stringify({ kind: 'connection-state', sessionId, value: streaming, serverEpoch, sequence })}\n\n`);
    const heartbeat = setInterval(() => {
      if (!site.getUser(req)) { res.end(); return; }
      sessionRegistry.write(res, ':heartbeat\n\n');
    }, 15000);
    heartbeat.unref();
    req.on('close', () => { clearInterval(heartbeat); disconnect(); });
    try {
      for (const entry of health.status().modules) sessionRegistry.write(res, `data: ${JSON.stringify({ kind: 'module-error', ...entry })}\n\n`);
    } catch {}
  }

  // Chat routes: "* <path>" answers any method, "<METHOD> <path>" only that one.
  const routes = new Map();
  const on = (method, pathname, handler) => routes.set(`${method} ${pathname}`, handler);
  on('GET', '/api/file', deliveredFile);
  on('GET', '/api/workspace-files', listWorkspaceFiles);
  on('*', '/api/chat-management', (req, res) => manageChat(req, res, { json, readJson, management: sessionRegistry.managementOperations() }));
  on('*', '/api/state', (req, res, url) => state(res, url));
  on('GET', '/api/targets', (req, res) => sessionTargets(res));
  on('*', '/api/models', (req, res) => models(res));
  on('*', '/api/commands', (req, res) => commands(res));
  on('POST', '/api/dir', pickDir);
  on('POST', '/api/session', pickSession);
  on('GET', '/api/tree', (req, res) => sessionTree(res));
  on('POST', '/api/tree', navigateSessionTree);
  on('POST', '/api/fork', forkSession);
  on('POST', '/api/model', pickModel);
  on('POST', '/api/thinking', pickThinking);
  on('POST', '/api/prompt', prompt);
  on('POST', '/api/command', runCommand);
  on('POST', '/api/upload', upload);
  on('POST', '/api/abort', abortReply);
  on('POST', '/api/new', startSession);
  const chatPaths = new Set([...routes.keys()].map(key => key.slice(key.indexOf(' ') + 1)));
  const archivedWritePaths = new Set(['/api/chat-management', '/api/prompt', '/api/fork', '/api/tree', '/api/model', '/api/thinking', '/api/upload']);

  async function dispatch(req, res) {
    try {
      const requestStarted = performance.now();
      const url = new URL(req.url, 'http://localhost');
      const requestId = crypto.randomUUID();
      let sessionMs = 0;
      res.setHeader('x-pi-request-id', requestId);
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
        const transfer = phase => console.info('[http-transfer]', JSON.stringify({ time: new Date().toISOString(), requestId, route: url.pathname, phase, status: res.statusCode, totalMs: Math.round(performance.now() - requestStarted), headersMs: Math.round(headersMs), bytes: Number(res.getHeader('content-length')) || 0, encoding: res.getHeader('content-encoding') || 'identity', finished: res.writableFinished, buffered: res.writableLength }));
        transfer('start');
        res.once('finish', () => transfer('finish'));
        res.once('close', () => { if (!res.writableFinished) transfer('aborted'); });
      }
      const writeHead = res.writeHead.bind(res);
      res.writeHead = (...args) => {
        if (!res.headersSent) headersMs = performance.now() - requestStarted;
        if (!res.headersSent) res.setHeader('server-timing', `session;dur=${sessionMs.toFixed(1)}, app;dur=${Math.max(0, performance.now() - requestStarted - sessionMs).toFixed(1)}`);
        return writeHead(...args);
      };
      res.once('finish', () => {
        const totalMs = performance.now() - requestStarted;
        if (totalMs > 1500 && url.pathname !== '/api/events') console.info('[http-slow]', JSON.stringify({ route: url.pathname, status: res.statusCode, totalMs: Math.round(totalMs), sessionMs: Math.round(sessionMs) }));
      });
      routeFailure.current = null;

      if (url.pathname === '/api/custom-providers') return customProviderRequest(req, res);
      if (url.pathname === '/api/modules') return json(res, health.status());
      if (url.pathname === '/api/events') return eventStream(req, res, url);
      if (await callRoute('independentRoutes', req, res, url, () => independentRequest(req, res, url)) !== false) return;
      if (await callRoute('globalRoutes', req, res, url, () => globalRequest(req, res, url)) !== false) return;
      if (!chatPaths.has(url.pathname)) {
        const failure = routeFailure.current;
        return failure && !res.headersSent
          ? json(res, { error: failure.message, code: failure.code, module: failure.module }, 503)
          : json(res, { error: t('error.noEndpoint') }, 404);
      }

      const fileSession = url.pathname === '/api/file' ? url.searchParams.get('sessionId') : null;
      const panel = fileSession ? undefined : panelOf(req);
      const requested = fileSession || req.headers['x-session-id'];
      const cwd = fileSession && !url.searchParams.has('workspace') ? undefined : workspaceForRequest(url, panel);
      const sessionStarted = performance.now();
      const handled = await sessionRegistry.runRequest({ method: req.method, panel, requested, cwd }, async () => {
        sessionMs = performance.now() - sessionStarted;
        if (req.method === 'POST' && archivedWritePaths.has(url.pathname) && await sessionRegistry.requestArchived()) return json(res, { error: t('error.archivedReadOnlyUnarchive') }, 403);
        sessionRegistry.bindRequestPanel();
        const handler = routes.get(`${req.method} ${url.pathname}`) ?? routes.get(`* ${url.pathname}`);
        if (!handler) return res.writeHead(404).end('not found');
        return handler(req, res, url);
      });
      if (!handled) return json(res, { error: t('error.sessionExpired') }, 409);
    } catch (error) {
      if (error?.code === 'MODULE_UNAVAILABLE') {
        console.error('[PiWeb] module:', error.message);
        if (!res.headersSent) return json(res, { error: error.message, code: error.code, module: error.module }, 503);
        return res.end();
      }
      if (!error.status || error.status >= 500) console.error('[PiWeb] request:', error);
      if (!res.headersSent) json(res, { error: error.message }, error.status || 500);
      else res.end();
    }
  }

  const server = http.createServer((req, res) => {
    dispatch(req, res).catch(error => {
      console.error('[PiWeb] dispatch:', error);
      if (!res.headersSent) res.writeHead(500).end();
      else res.end();
    });
  });

  server.on('error', (error) => {
    console.error("[PiWeb] listen failed:", error.message);
    if (error.code === 'EADDRINUSE') process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log(`[PiWeb] http://${HOST}:${server.address().port}`);
  });
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

function sessionTargets(res) {
  json(res, sessionRegistry.readTargets());
}

async function state(res, url) {
  const input = Object.fromEntries(['entryId','sessionId','rounds','before','from']
    .map(key => [key, url?.searchParams.get(key)]));
  try {
    const snapshot = await sessionRegistry.readState(input);

    json(res, {...snapshot, serverEpoch, log:[...log]});
  } catch (error) {
    if (error.code === 'STATE_PREVIEW') return json(res, {error:error.message}, error.statusCode);
    throw error;
  }
}

async function sessionList(panel, files) {
  const all = files ?? await sessionIndex.list();
  const stars = await sessionStars.list();
  const archived = await sessionArchive.list();
  const sessionId = sessionRegistry.currentSessionId(panel);
  return all
    .filter((s) => dirState.dirs.includes(path.resolve(s.cwd || DEFAULT_WORKSPACE)))
    .map((s) => ({
      id: s.id,
      archived: archived.has(s.id),
      starred: stars.has(s.id),
      current: s.id === sessionId,
      running: sessionRegistry.status(s.id)?.streaming || false,
      workspaceId: workspaceIdFor(path.resolve(s.cwd || DEFAULT_WORKSPACE)),
      title: (s.name || (s.messageCount ? s.firstMessage : t('session.untitled')) || "").replace(/\s+/g, " ").trim().slice(0, chatRules.sessionTitleLength) || t('session.untitled'),
      modified: new Date(s.modified).getTime(),
      messageCount: s.messageCount,
    }))
    .sort((a, b) => b.modified - a.modified);
}

async function dirList(panel, cwd, archived) {
  const matches = (await sessionList(panel)).filter(s => s.archived === archived);
  const list = archived ? matches.slice(0, chatRules.sessionListLimit) : matches;
  return dirState.dirs.map((dir) => ({
    id: workspaceIdFor(dir),
    dir,
    label: dirState.labels[dir] || path.basename(dir) || dir,
    current: dir === cwd,
    sessions: list.filter((s) => s.workspaceId === workspaceIdFor(dir)).slice(0, chatRules.sessionListLimit),
  }));
}

const panelOf = req => req.headers['x-chat-panel'];

async function dirs(req, res, url) {
  const panel = panelOf(req), cwd = workspaceForRequest(url, panel);
  json(res, { dirs: await dirList(panel, cwd, url.searchParams.get('archived') === '1'), current: workspaceIdFor(cwd), suggestions: dirSuggest() });
}

async function addDir(req, res) {
  const cwd = directoryToRegister((await readJson(req)).dir);
  json(res, {ok:true, workspaceId:registerDirectory(cwd)});
}

async function pickDir(req, res, url) {
  const {workspaceId} = await readJson(req);
  const cwd = directoryForId(workspaceId);
  if (!cwd || !isWorkspaceDirectory(cwd)) throw unavailableWorkspace();
  if ((panelOf(req) || url.searchParams.has('workspace')) && cwd !== sessionRegistry.readRequestContext().cwd) {
    return json(res, {error:t('workspace.wrongTab')}, 409);
  }
  switchSession(await openLiveSession(await recentUnarchived(cwd), cwd));
  json(res, {ok:true, workspaceId});
}

async function renameDir(req, res) {
  const {workspaceId, name} = await readJson(req);
  const dir = directoryForId(workspaceId);
  if (!dir || typeof name !== 'string' || name.trim().length > chatRules.workspaceNameLength) return json(res, {error:t('workspace.invalidName')}, 400);
  updateDirs(next => {
    if (name.trim()) next.labels[dir] = name.trim();
    else delete next.labels[dir];
  });
  json(res, {ok:true});
}

async function removeDir(req, res) {
  const {workspaceId} = await readJson(req);
  const dir = directoryForId(workspaceId);
  if (!dir) throw unavailableWorkspace();
  updateDirs(next => removeWorkspaceDirectory(next, dir, DEFAULT_WORKSPACE));
  json(res, {ok:true});
}

async function starSession(req, res) {
  const {id, starred} = await readJson(req);
  if (typeof id !== 'string' || typeof starred !== 'boolean') return json(res,{error:t('session.invalidStar')},400);
  const target = await sessionIndex.find(id);
  if (!target) return json(res,{error:t('error.sessionMissing')},404);
  await sessionStars.set(id,starred);
  broadcast({kind:'star',starSessionId:id,starred});
  return json(res,{ok:true,starred});
}
async function renameSession(req, res) {
  const {id, name} = await readJson(req);
  if (typeof id !== 'string' || typeof name !== 'string' || !name.trim() || name.trim().length > chatRules.sessionNameLength) return json(res,{error:t('common.nameError', { limit: chatRules.sessionNameLength })},400);
  const target = await sessionIndex.find(id);
  if (!target || !dirState.dirs.includes(path.resolve(target.cwd || DEFAULT_WORKSPACE))) return json(res,{error:t('error.sessionMissing')},404);
  if (!sessionRegistry.renameLoaded(id, name.trim())) SessionManager.open(target.path, SESSIONS, target.cwd).appendSessionInfo(name.trim());
  broadcast({kind:'session'});
  return json(res,{ok:true});
}
async function archiveSession(req, res) {
  const { id, archived } = await readJson(req);
  if (typeof id !== 'string' || typeof archived !== 'boolean') return json(res, {error:t('session.invalidArchive')},400);
  const target = await sessionIndex.find(id);
  if (!target || !dirState.dirs.includes(path.resolve(target.cwd || DEFAULT_WORKSPACE))) return json(res, {error:t('error.sessionMissing')},404);
  const identity = sessionRegistry.status(id);
  if (identity?.busy) return json(res,{error:t('session.waitBeforeArchive')},409);
  await sessionArchive.set(id, archived);
  broadcast({kind:'archive', archiveSessionId:id, archived});
  json(res, {ok:true,archived});
}
async function sessions(req, res, url) {
  const rawQuery = url.searchParams.get('q');
  if (rawQuery === null) return json(res, {sessions:await sessionList(panelOf(req))});
  const panel = panelOf(req);
  const workspaceId = workspaceIdFor(workspaceForRequest(url, panel));
  const query = searchText(rawQuery.slice(0, 160));
  res.setHeader('cache-control', 'no-store');
  if (!query) return json(res, {titles:[], messages:[]});
  const abort = new AbortController();
  const onClose = () => abort.abort();
  res.once('close', onClose);
  try {
    const files = await sessionIndex.list();
    const paths = new Map(files.map(file => [file.id, file.path]));
    const sessions = (await sessionList(panel, files))
      .filter(session => session.workspaceId === workspaceId && !session.archived);
    const titles = sessions.filter(session => searchText(session.title).includes(query)).slice(0, 6);
    const messages = [];
    for (const session of sessions) {
      if (abort.signal.aborted || messages.length === 6) break;
      if (!session.messageCount) continue;
      const snippet = await findMessageSnippet(paths.get(session.id), query, abort.signal);
      if (snippet) messages.push({...session, snippet});
    }
    if (!abort.signal.aborted) json(res, {titles, messages});
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally { res.off('close', onClose); }
}

async function pickSession(req, res) {
  const { id } = await readJson(req);
  const target = await sessionIndex.find(id);
  if (!target || !dirState.dirs.includes(path.resolve(target.cwd || DEFAULT_WORKSPACE))) return json(res, { error: t('error.sessionMissing') }, 404);
  target.cwd = path.resolve(target.cwd || DEFAULT_WORKSPACE);
  if (target.cwd !== sessionRegistry.readRequestContext().cwd) return json(res, {error:t('workspace.wrongTab')}, 409);
  if (!await sessionRegistry.selectLoaded(id)) {
    const fresh = await openLiveSession(SessionManager.open(target.path, SESSIONS, target.cwd), target.cwd);
    switchSession(fresh);
  }
  json(res, { ok: true, id });
}

function sessionTree(res) {
  json(res, sessionRegistry.readTree());
}
async function navigateSessionTree(req, res) {
  try {json(res,await sessionRegistry.navigateRequest(()=>readJson(req)));}
  catch(e){json(res,{error:e.message||t('session.switchFailed')},e.status||500);}
}

async function forkSession(req, res) {
  const started=performance.now();
  try {
    const result=await sessionRegistry.forkRequest(()=>readJson(req));
    json(res,{...result,timings:{...result.timings,totalMs:Math.round(performance.now()-started)}});
  } catch(e) {json(res,{error:e.message||t('chat.forkFailed')},e.status||500);}
}

async function models(res) {
  json(res, await sessionRegistry.readModels());
}

async function pickModel(req, res) {
  const { id, provider } = await readJson(req);
  const result=await sessionRegistry.configureRequest({kind:'model',value:id,
    match:(id,models)=>models.find(m=>m.id===id && (provider === undefined || m.provider === provider))});
  if(!result)return json(res,{error:t('error.modelUnavailable')},404);
  const split = result.model.indexOf('/');
  json(res,{ok:true,model:result.model.slice(split+1),provider:result.model.slice(0,split)});
}
async function pickThinking(req, res) {
  const { level } = await readJson(req);
  const result=await sessionRegistry.configureRequest({kind:'thinking',value:level});
  if(result.invalid)return json(res,{error:t('chat.thinkingUnavailable'),levels:result.levels},400);
  json(res,{ok:true,thinkingLevel:result.thinking});
}

let AUTH = null, authRunning = false;

const deviceId = settingsManager.deviceId;

const authEvent = (event) => send({ kind: "auth", event });

function authPending(prompt) {
  return new Promise((resolve) => {
    AUTH.pending = resolve;
    authEvent({ type: "prompt", id: AUTH.id, prompt: { ...prompt, signal: undefined } });
  });
}

async function refreshModelState() {
  const rt = await runtime();
  try { await rt.refresh?.({ allowNetwork: false }); } catch {}
  sessionRegistry.clearCommandCaches();
  send({ kind: "model" });
}

let savingCustomProviders = false;
async function customProviderRequest(req, res) {
  const send = (status, data) => sendSiteJson(res, status, data);
  try {
    if (req.method === 'GET') return send(200, {providers:customProviders.list()});
    if (req.method !== 'POST') return sendSiteJson(res, 405, {error:t('error.noEndpoint')}, {allow:'GET, POST'});
    const body = await readJson(req, {limit:128 * 1024});
    if (savingCustomProviders || sessionRegistry.hasBusySessions()) return send(409, {error:t('settings.error.busy')});
    savingCustomProviders = true;
    try {
      const rt = await runtime();
      if (sessionRegistry.hasBusySessions()) return send(409, {error:t('settings.error.busy')});
      const saved = customProviders.save(body);
      modelsStamp = modelsMtime();
      let pending = false;
      try { await rt.refresh({allowNetwork:false}); }
      catch {
        pending = true;
        // Retry catalog loading through the normal model synchronization path.
        modelsStamp = null;
        modelRuntimeCache = null;
      }
      sessionRegistry.clearCommandCaches();
      broadcast({kind:'model'});
      return send(200, {...saved, pending});
    } finally { savingCustomProviders = false; }
  } catch (error) {
    if (!error.status) console.error('[PiWeb custom providers]', error.code || error.name);
    return send(error.status || 500, {error:error.status ? error.message : t('custom.failed'), field:error.field});
  }
}

async function authProviders(res) {
  const rt = await runtime();
  let creds = [];
  try { creds = await rt.listCredentials({ signal: AbortSignal.timeout(15000) }); } catch {}
  const providers = rt.getProviders().filter(p => !isManagedProvider(p.id)).map((p) => {
    const status = rt.getProviderAuthStatus(p.id);
    const rec = creds.find((c) => c.providerId === p.id);
    return {
      id: p.id,
      name: p.name,
      apiKey: !!p.auth?.apiKey,
      oauth: !!p.auth?.oauth,
      oauthName: p.auth?.oauth?.name,
      loginLabel: p.auth?.oauth?.loginLabel,
      subscription: p.auth?.oauth?.isSubscription === true,
      status: rec
        ? { configured: true, type: rec.type, source: status?.source || "stored" }
        : { configured: false },
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  json(res, { providers, running: authRunning });
}

async function authTarget(providerId, type) {
  const rt = await runtime();
  const p = rt.getProvider?.(String(providerId || "").trim());
  if (!p) return null;

  const method = (t) => (t === "api_key" ? p.auth?.apiKey : p.auth?.oauth);
  const t = type || (method("oauth") ? "oauth" : method("api_key") ? "api_key" : null);
  if (!t || !method(t)) return null;
  return { provider: p, type: t };
}

async function authLogin(req, res) {
  const body = await readJson(req);
  const target = await authTarget(body.provider, body.type);
  if (!target) return json(res, { error: t('auth.noSuchLogin') }, 400);
  if (authRunning) return json(res, { error: t('auth.loginBusy') }, 409);
  const { provider, type: kind } = target;
  const id = crypto.randomUUID();
  const ac = new AbortController();
  AUTH = { id, providerId: provider.id, type: kind, ac, pending: null };
  authRunning = true;
  authEvent({ type: "open", id, providerId: provider.id, providerName: provider.name, authType: kind, oauthName: provider.auth?.oauth?.name, loginLabel: provider.auth?.oauth?.loginLabel });
  json(res, { ok: true, id });

  const ask = (prompt) => authPending(prompt);
  const notify = (e) => authEvent({ type: "event", id, event: e });

  try {
    const rt = await runtime();

    await rt.login(provider.id, kind, { signal: ac.signal, prompt: ask, notify }, { getDeviceId: deviceId, agentName: "PiWeb" });
    if (AUTH?.id !== id) return;
    authEvent({ type: "done", id, providerId: provider.id, providerName: provider.name });
    await refreshModelState();
  } catch (e) {
    if (ac.signal.aborted) return;
    authEvent({ type: "error", id, message: e?.message || String(e) });
  } finally {
    if (AUTH?.id === id) AUTH = null;
    authRunning = false;
  }
}

async function authReply(req, res) {
  const { value } = await readJson(req);
  const resolve = AUTH?.pending;
  if (!resolve) return json(res, { error: t('auth.notWaiting') }, 409);
  AUTH.pending = null;
  resolve(String(value ?? ""));
  json(res, { ok: true });
}

function authAbort(res) {
  if (AUTH) {
    AUTH.pending?.(undefined);
    AUTH.pending = null;
    try { AUTH.ac.abort(); } catch {}
    authEvent({ type: "aborted", id: AUTH.id });
  }
  AUTH = null;
  authRunning = false;
  json(res, { ok: true });
}

async function authLogout(req, res) {
  const { provider } = await readJson(req);
  const rt = await runtime();
  const p = rt.getProvider?.(String(provider || "").trim());
  if (!p) return json(res, { error: t('auth.unknownProvider') }, 404);

  const creds = await rt.listCredentials({ signal: AbortSignal.timeout(15000) }).catch(() => []);
  if (!creds.some((c) => c.providerId === p.id)) return json(res, { error: t('auth.notLoggedIn', { provider: p.name }) }, 400);
  try { await rt.logout(p.id, { signal: AbortSignal.timeout(20000) }); }
  catch (e) { return json(res, { error: e?.message || String(e) }, 500); }
  authEvent({ type: "done", id: crypto.randomUUID(), providerId: p.id, providerName: p.name, logout: true });
  await refreshModelState();
  json(res, { ok: true, provider: p.id });
}

// GET settings: only the registry snapshot reaches the payload; HTTP never touches session instances.
async function settingsGet(req, res) {
  json(res,settingsManager.payload(sessionRegistry.readSettingsContext(panelOf(req))));
}

async function settingsPost(req, res) {
  const body = await readJson(req);
  try {return json(res,settingsManager.save(body));}
  catch(error) {return json(res,{error:error.message},error.status||500);}
}

function commands(res) {
  json(res, sessionRegistry.readCommands());
}

let modelResolver;
const findExactModelReferenceMatch = async (query, models) => {
  modelResolver ??= piInternal("piModelResolver", "core/model-resolver.js", "findExactModelReferenceMatch", () => null);
  const match = await modelResolver;
  return match ? match(query, models) : null;
};

async function runCommand(req, res) {
  const commands = sessionRegistry.commandOperations();
  const { text: raw } = await readJson(req);
  const text = String(raw || "").trim();
  const m = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
  if (!m) return json(res, { error: t('cmd.notACommand') }, 400);
  const name = m[1], rest = (m[2] || "").trim();
  if ((await commands.archived()) && !["tree", "session", "copy", "export"].includes(name)) return json(res,{error:t('error.archivedReadOnlyUnarchive')},403);
  const reply = (out) => json(res, { command: name, ...out });
  try {
    if (commands.streaming() && name !== "compact") return reply({ error: t('error.runningStopFirst') });

    if (name === "tree") return reply({ open: "tree" });
    if (name === "model") {
      if (!rest) return reply({ open: "model" });
      const result=await commands.applySetting('model',rest);
      if(!result)return reply({open:'model',query:rest});
      return reply({text:t('cmd.currentModel', {model:result.model.slice(result.model.indexOf('/')+1)})});
    }

    if (name === "thinking") {
      const levels=[...await commands.readCommandState('thinking')];
      if(!rest)return reply({open:'thinking',levels});
      const result=await commands.applySetting('thinking',rest);
      if(result.invalid)return reply({error:t('chat.noSuchThinkingLevel',{level:rest,levels:result.levels.join(' / ')}),levels:result.levels});
      return reply({text:t('chat.thinkingLevelNow',{level:result.thinking}),levels});
    }

    if (name === "settings") return reply({ open: "settings" });
    if (name === "reload") {
      await syncModels();
      return reply({ open: "reload" });
    }
    if (name === "new" || name === "resume") return reply({ open: name });

    if (name === "name") {
      if (!rest) return reply({ text: t('session.currentName', { name: (await commands.readCommandState('name')) || t('session.noName') }) });
      await commands.renameSession(rest);
      return reply({ text: t('session.nameChanged', { name: rest }) });
    }

    if (name === "session") {
      const s = await commands.readCommandState('session');
      const tokens = s.tokens;
      const lines = [
        t('session.info.name', { name: s.name || t('session.noName') }),
        t('session.info.id', { id: s.sessionId || '—' }),
        t('session.info.file', { file: s.sessionFile || t('session.memoryOnly') }),
        t('session.info.cwd', { cwd: s.cwd }),
        t('session.info.model', { model: s.model === null ? '—' : s.model }),
        t('session.info.messages', { total: s.totalMessages ?? '—', user: s.userMessages ?? '—', assistant: s.assistantMessages ?? '—', tools: s.toolCalls ?? '—' }),
        t('session.info.usage', { input: tokens.input ?? 0, output: tokens.output ?? 0, cacheRead: tokens.cacheRead ?? 0, total: tokens.total ?? 0 }),
        t('session.info.cost', { cost: s.cost ?? 0 }),
      ];
      return reply({ text: lines.join("\n") });
    }

    if (name === "copy") {
      const copied = await commands.readCommandState('copy');
      if (!copied) return reply({ error: t('cmd.nothingToCopy') });
      return reply({ copy: copied, text: t('cmd.copiedToClipboard') });
    }

    if (name === "export") {
      const file = await commands.exportSession(rest);
      return reply({ text: t('cmd.exported', { file }) });
    }

    if (name === "compact") {
      const r = await commands.compactSession(rest || undefined);
      return reply({ text: t('cmd.compacted'), detail: r });
    }

    return reply({ send: text });
  } catch (e) {
    return reply({ error: e?.message || String(e) });
  }
}
async function prompt(req, res) {
  try {await sessionRegistry.promptRequest(()=>readJson(req),body=>json(res,body));}
  catch(e){json(res,{error:e.message||t('error.sendFailed')},e.status||500);}
}

async function upload(req, res, url) {
  const name = path.basename(url.searchParams.get("name") || "file") || "file";
  try {
    const result = await sessionRegistry.uploadInput({name, req});
    if (!res.destroyed) return json(res, result);
  } catch (error) {
    if (error.code !== 'ECONNRESET' || req.complete) throw error;
  }
}

async function deliveredFile(req, res, url) {
  let file;
  try {
    file = await sessionRegistry.openDeliveredFile({ sessionId: url.searchParams.get('sessionId'), target: url.searchParams.get('path') });
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 403) return json(res, { error: error.message }, error.statusCode);
    throw error;
  }
  try {
    if (res.destroyed) return;
    const inline = url.searchParams.get('inline') === '1' && /^image\/(png|jpeg|gif|webp)$/.test(file.mimeType);
    res.writeHead(200, { 'content-type': file.mimeType, 'content-length': file.size, 'cache-control': 'no-store',
      'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}` });
    try { await pipeline(outputFileChunks(file), res); }
    catch (error) { if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; }
  } finally { await file.handle.close(); }
}

async function listWorkspaceFiles(req, res, url) {
  try { return json(res, await workspaceFiles(sessionRegistry.readRequestContext().cwd, url.searchParams.get('q') || '')); }
  catch (error) { return json(res, { error: error.code === 'ENOENT' ? t('workspace.missing') : error.message }, 400); }
}

async function abortReply(req, res) {
  await sessionRegistry.abortRequest();
  return json(res, { ok: true });
}

async function startSession(req, res) {
  const {workspaceId} = await readJson(req);
  const cwd = sessionRegistry.readRequestContext().cwd;
  const id = workspaceIdFor(cwd);
  if (workspaceId != null && workspaceId !== id) return json(res, {error:t('workspace.wrongTab')}, 409);
  switchSession(await newSession(createSavedChat(SessionManager, cwd, SESSIONS), cwd));
  return json(res, {ok:true, workspaceId:id});
}

const json = (res, obj, code = 200) => sendText(res, JSON.stringify(obj), { "content-type": "application/json" }, code);
const secureCookies = value => (Array.isArray(value) ? value : [value])
  .map(cookie => (/;\s*secure\s*(?:;|$)/i.test(cookie) ? cookie : cookie + '; Secure'));

// The browser shell and its assets stay outside the API session checks: only the shell page needs
// an account and a finished setup, and it redirects to the setup page instead of returning JSON.
async function serveStatic(req, res, url, site) {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { allow: 'GET, HEAD' }).end(); return true; }
  const { pathname, search } = url;
  if (pathname.startsWith('/vendor/katex/')) {
    if (!KATEX_ROOT) { res.writeHead(404).end(); return true; }
    const wanted = path.resolve(KATEX_ROOT, '.' + pathname.slice('/vendor/katex'.length));
    try {
      if (!wanted.startsWith(KATEX_ROOT + path.sep)) throw Object.assign(new Error('forbidden'), { code: 'EACCES' });
      const real = await fs.promises.realpath(wanted);
      if (!real.startsWith(KATEX_ROOT + path.sep)) throw Object.assign(new Error('forbidden'), { code: 'EACCES' });
      const data = await fs.promises.readFile(real);
      res.writeHead(200, { 'content-type': mimeOf(real), 'content-length': data.length, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) { res.writeHead(['EACCES', 'ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) ? 404 : 500).end(); }
    return true;
  }
  try {
    const decoded = decodeURIComponent(pathname);
    if (decoded === '/' || path.resolve(PUBLIC, '.' + decoded) === path.join(PUBLIC, 'index.html')) {
      if (!site.getUser(req) || !site.complete) {
        res.writeHead(303, { location: '/setup.html' + PiWorkspaceLink.search(search), 'cache-control': 'no-store' }).end();
        return true;
      }
    }
    const asset = ASSETS.get(decoded);
    const file = asset ? path.resolve(DIR, asset) : path.resolve(PUBLIC, '.' + (decoded === '/' ? '/index.html' : decoded));
    if (!asset && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403).end(); return true; }
    const real = await fs.promises.realpath(file);
    const allowed = asset ? await fs.promises.realpath(path.dirname(path.resolve(DIR, asset))) : await fs.promises.realpath(PUBLIC);
    if (!real.startsWith(allowed + path.sep)) { res.writeHead(403).end(); return true; }
    const data = await fs.promises.readFile(real);
    res.writeHead(200, { 'content-type': mimeOf(file), 'content-length': data.length, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    res.writeHead(error instanceof URIError ? 400 : ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) ? 404 : 500).end();
  }
  return true;
}

// Kernel classes must be constructed for real; the lazy proxy forwards static methods only.
const DefaultResourceLoader = class { constructor(config) { const Loader = kernel().DefaultResourceLoader; return new Loader(config); } };
const independentRequest = await health.createAsync("independentRoutes", () => createIndependentRequestHandler({configDirectory:CONFIG,
  clientDiagnostics,json,readJson,health}));

const globalRequest = health.create("globalRoutes", () => createGlobalRequestHandler({json,readJson,promptSettings,requestWorkspace:(req,url) => workspaceForRequest(url,panelOf(req)),authProviders,authLogin,authLogout,authReply,authAbort,settingsGet,settingsPost,sessions,dirs,addDir,removeDir,renameDir,starSession,renameSession,archiveSession}));

function startFallback() {
  const server = http.createServer((_req, res) => {
    sendSiteJson(res, 503, { error: t('error.serviceUnavailable'), code: 'STARTUP_FAILED' });
  });
  server.on('error', (e) => console.error("[PiWeb] fallback server failed:", e.message));
  server.listen(PORT, HOST, () => console.log(`[PiWeb] fallback mode http://${HOST}:${PORT}`));
}

process.on('uncaughtException', (error) => { console.error("[PiWeb] uncaughtException:", error); health.record("process", error); });
process.on('unhandledRejection', (reason) => {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  console.error("[PiWeb] unhandledRejection:", error);
  health.record("process", error);
});

health.subscribe((entry) => {
  try { broadcast({ kind: 'module-error', module: entry.module, message: entry.message, at: entry.at }); }
  catch {}
});

bootstrap().then(() => {
}).catch((e) => {
  console.error("[PiWeb] startup failed:", e);
  health.record("startup", e);
  startFallback();
});
