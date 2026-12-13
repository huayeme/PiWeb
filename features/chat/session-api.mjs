import path from 'node:path';
import { createHash } from 'node:crypto';
import { workRoute } from '../../core/work-admission.mjs';
import { pipeline } from 'node:stream/promises';
import { t } from '../../core/i18n.mjs';
import { outputFileChunks } from '../../core/output-files.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { isWorkspaceDirectory } from '../workspace/workspace-directories.mjs';
import { workspaceFiles } from '../workspace/workspace-files.mjs';
import { manageChat } from './chat-management.mjs';
import { sessionName } from './session-actions.mjs';
import { findMessageSnippet, searchText } from './session-search.mjs';
import { createSlashCommandHandler } from './slash-commands.mjs';

export function createSessionApi({
  sessionRegistry,
  sessionIndex,
  sessionArchive,
  sessionStars,
  recentUnarchived,
  SessionManager,
  sessionsDir,
  defaultWorkspace,
  workspaces,
  readJson,
  json,
  broadcastWorkspace,
  health,
  serverEpoch,
  log,
  syncModels,
}) {
  const panelOf = req => req.headers['x-chat-panel'];
  const { newSession, openLiveSession, switchSession } = sessionRegistry;
  const runCommand = createSlashCommandHandler({ sessionRegistry, readJson, json, syncModels });

  async function sessionList(panel, files, cwd) {
    const all = files ?? await sessionIndex.list(cwd);
    const stars = await sessionStars.list();
    const archived = await sessionArchive.list();
    const sessionId = sessionRegistry.currentSessionId(panel);
    const allowedDirs = new Set(workspaces.dirs());
    return all
      .filter(s => allowedDirs.has(path.resolve(s.cwd || defaultWorkspace)))
      .filter(s => s.messageCount > 0 || sessionRegistry.status(s.id)?.streaming)
      .map(s => ({
        id: s.id,
        archived: archived.has(s.id),
        starred: stars.has(s.id),
        current: s.id === sessionId,
        running: sessionRegistry.status(s.id)?.streaming || false,
        workspaceId: workspaces.workspaceIdFor(path.resolve(s.cwd || defaultWorkspace)),
        title: (s.name || (s.messageCount ? s.firstMessage : t('session.untitled')) || '').replace(/\s+/g, ' ').trim().slice(0, chatRules.sessionTitleLength) || t('session.untitled'),
        modified: new Date(s.modified).getTime(),
        messageCount: s.messageCount,
      }))
      .sort((a, b) => b.modified - a.modified);
  }

  async function dirList(panel, cwd, archived, offset = 0) {
    const matches = (await sessionList(panel, null, archived ? cwd : undefined)).filter(s => s.archived === archived);
    const byWorkspace = Map.groupBy(matches, session => session.workspaceId);
    const labels = workspaces.labels();
    // The history dialog belongs to the active workspace. Apply the limit after scoping.
    const dirs = archived ? [cwd] : workspaces.dirs();
    return dirs.map(dir => {
      const id = workspaces.workspaceIdFor(dir);
      const sessions = byWorkspace.get(id) ?? [];
      const end = offset + chatRules.sessionListLimit;
      return {
        id, dir, label: labels[dir] || path.basename(dir) || dir, current: dir === cwd,
        sessions: sessions.slice(offset, end),
        ...(archived ? {nextOffset:end < sessions.length ? end : null} : {}),
      };
    });
  }

  async function dirs(req, res, url) {
    const panel = panelOf(req);
    const cwd = workspaces.workspaceForRequest(url, panel);
    const archived = url.searchParams.get('archived') === '1';
    const offset = archived ? Number(url.searchParams.get('offset') ?? 0) : 0;
    if (!Number.isSafeInteger(offset) || offset < 0) return json(res, {error:t('history.invalidPage')}, 400);
    json(res, {
      dirs: await dirList(panel, cwd, archived, offset),
      current: workspaces.workspaceIdFor(cwd),
      suggestions: workspaces.suggest(),
    });
  }

  async function batchArchive(req, res, url) {
    const panel = panelOf(req);
    const cwd = workspaces.workspaceForRequest(url, panel);
    const input = req.method === 'POST' ? await readJson(req) : { keep:url.searchParams.get('keep') };
    const keep = Number(input?.keep);
    if (!/^\d+$/.test(String(input?.keep ?? '')) || !Number.isSafeInteger(keep)) {
      return json(res, {error:t('session.batchInvalid')}, 400);
    }
    const workspaceId = workspaces.workspaceIdFor(cwd);
    const candidates = (await sessionList(panel, null, cwd)).filter(session => session.workspaceId === workspaceId && !session.archived)
      .slice(keep).filter(session => !session.starred);
    const targets = candidates.filter(session => !sessionRegistry.status(session.id)?.busy).map(session => session.id);
    const revision = createHash('sha256').update(JSON.stringify([workspaceId, keep, targets])).digest('hex');
    const skipped = candidates.length - targets.length;
    if (req.method === 'GET') return json(res, { total:targets.length, skipped, revision });
    if (revision !== input.revision) return json(res, {error:t('session.batchChanged')}, 409);
    await sessionArchive.addAll(targets);
    for (const archiveSessionId of targets) {
      if (sessionRegistry.status(archiveSessionId)) broadcastWorkspace(cwd, {kind:'archive', archiveSessionId, archived:true});
    }
    broadcastWorkspace(cwd, {kind:'session'});
    return json(res, {ok:true, archived:targets.length, skipped});
  }

  async function pickDir(req, res, url) {
    const { workspaceId } = await readJson(req);
    const cwd = workspaces.directoryForId(workspaceId);
    if (!cwd || !isWorkspaceDirectory(cwd)) throw workspaces.unavailableWorkspace();
    if ((panelOf(req) || url.searchParams.has('workspace')) && cwd !== sessionRegistry.readRequestContext().cwd) {
      return json(res, { error: t('workspace.wrongTab') }, 409);
    }
    switchSession(await openLiveSession(await recentUnarchived(cwd), cwd));
    json(res, { ok: true, workspaceId: workspaces.workspaceIdFor(cwd) });
  }

  async function starSession(req, res, url) {
    const { id, starred } = await readJson(req);
    if (typeof id !== 'string' || typeof starred !== 'boolean') return json(res, { error: t('session.invalidStar') }, 400);
    const target = await sessionIndex.find(id);
    if (!target) return json(res, { error: t('error.sessionMissing') }, 404);
    const cwd = workspaces.workspaceForRequest(url, panelOf(req));
    if (path.resolve(target.cwd || defaultWorkspace) !== cwd) return json(res, { error: t('workspace.wrongTab') }, 409);
    await sessionStars.set(id, starred);
    broadcastWorkspace(cwd, { kind: 'star', starSessionId: id, starred });
    return json(res, { ok: true, starred });
  }

  async function renameSession(req, res, url) {
    const input = await readJson(req);
    if (typeof input?.id !== 'string') return json(res, {error:t('error.sessionMissing')}, 400);
    const id = input.id, name = sessionName(input.name);
    const target = await sessionIndex.find(id);
    if (!target || !workspaces.dirs().includes(path.resolve(target.cwd || defaultWorkspace))) {
      return json(res, { error: t('error.sessionMissing') }, 404);
    }
    const cwd = workspaces.workspaceForRequest(url, panelOf(req));
    if (path.resolve(target.cwd || defaultWorkspace) !== cwd) return json(res, { error: t('workspace.wrongTab') }, 409);
    if (!sessionRegistry.renameLoaded(id, name)) {
      SessionManager.open(target.path, sessionsDir, target.cwd).appendSessionInfo(name);
    }
    sessionIndex.markFile?.(target.path);
    broadcastWorkspace(cwd, { kind: 'session' });
    return json(res, { ok: true });
  }

  async function archiveSession(req, res, url) {
    const { id, archived } = await readJson(req);
    if (typeof id !== 'string' || typeof archived !== 'boolean') return json(res, { error: t('session.invalidArchive') }, 400);
    const target = await sessionIndex.find(id);
    if (!target || !workspaces.dirs().includes(path.resolve(target.cwd || defaultWorkspace))) {
      return json(res, { error: t('error.sessionMissing') }, 404);
    }
    const cwd = workspaces.workspaceForRequest(url, panelOf(req));
    if (path.resolve(target.cwd || defaultWorkspace) !== cwd) return json(res, { error: t('workspace.wrongTab') }, 409);
    const identity = sessionRegistry.status(id);
    if (identity?.busy) return json(res, { error: t('session.waitBeforeArchive') }, 409);
    await sessionArchive.set(id, archived);
    broadcastWorkspace(cwd, { kind: 'archive', archiveSessionId: id, archived });
    json(res, { ok: true, archived });
  }

  async function sessions(req, res, url) {
    const rawQuery = url.searchParams.get('q');
    if (rawQuery === null) return json(res, { sessions: await sessionList(panelOf(req)) });
    const panel = panelOf(req);
    const scopedCwd = workspaces.workspaceForRequest(url, panel);
    const workspaceId = workspaces.workspaceIdFor(scopedCwd);
    const query = searchText(rawQuery.slice(0, 160));
    if (!query) return json(res, { titles: [], messages: [] });
    const abort = new AbortController();
    const onClose = () => abort.abort();
    res.once('close', onClose);
    try {
      const files = await sessionIndex.list(scopedCwd);
      const paths = new Map(files.map(file => [file.id, file.path]));
      const visible = (await sessionList(panel, files))
        .filter(session => session.workspaceId === workspaceId && !session.archived);
      const titles = visible.filter(session => searchText(session.title).includes(query)).slice(0, 6);
      const messages = [];
      const searchable = visible.filter(session => session.messageCount > 0);
      const BATCH_SIZE = 6;
      for (let i = 0; i < searchable.length && !abort.signal.aborted && messages.length < 6; i += BATCH_SIZE) {
        const batch = searchable.slice(i, i + BATCH_SIZE);
        const snippets = await Promise.all(
          batch.map(session => findMessageSnippet(paths.get(session.id), query, abort.signal, { includeEntry:true }))
        );
        for (let j = 0; j < batch.length && messages.length < 6; j++) {
          if (snippets[j]) messages.push({ ...batch[j], ...snippets[j] });
        }
      }
      if (!abort.signal.aborted) json(res, { titles, messages });
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally { res.off('close', onClose); }
  }

  async function pickSession(req, res) {
    const { id } = await readJson(req);
    const target = await sessionIndex.find(id);
    if (!target || !workspaces.dirs().includes(path.resolve(target.cwd || defaultWorkspace))) {
      return json(res, { error: t('error.sessionMissing') }, 404);
    }
    target.cwd = path.resolve(target.cwd || defaultWorkspace);
    if (target.cwd !== sessionRegistry.readRequestContext().cwd) return json(res, { error: t('workspace.wrongTab') }, 409);
    if (!await sessionRegistry.selectLoaded(id)) {
      const fresh = await openLiveSession(SessionManager.open(target.path, sessionsDir, target.cwd), target.cwd);
      switchSession(fresh);
    }
    json(res, { ok: true, id });
  }

  async function state(res, url) {
    const input = Object.fromEntries(['entryId', 'sessionId', 'rounds', 'before', 'from']
      .map(key => [key, url?.searchParams.get(key)]));
    try {
      const snapshot = await sessionRegistry.readState(input);
      json(res, { ...snapshot, serverEpoch, log: [...log] });
    } catch (error) {
      if (error.code === 'STATE_PREVIEW') return json(res, { error: error.message }, error.statusCode);
      throw error;
    }
  }

  async function navigateSessionTree(req, res) {
    try { json(res, await sessionRegistry.navigateRequest(() => readJson(req))); }
    catch (error) { json(res, { error: error.message || t('session.switchFailed') }, error.status || 500); }
  }

  async function forkSession(req, res) {
    const started = performance.now();
    try {
      const result = await sessionRegistry.forkRequest(() => readJson(req));
      json(res, { ...result, timings: { ...result.timings, totalMs: Math.round(performance.now() - started) } });
    } catch (error) { json(res, { error: error.message || t('chat.forkFailed') }, error.status || 500); }
  }

  async function pickModel(req, res) {
    const { id, provider } = await readJson(req);
    const result = await sessionRegistry.configureRequest({
      kind: 'model',
      value: id,
      match: (modelId, list) => list.find(m => m.id === modelId && (provider === undefined || m.provider === provider)),
    });
    if (!result) return json(res, { error: t('error.modelUnavailable') }, 404);
    const split = result.model.indexOf('/');
    json(res, { ok: true, model: result.model.slice(split + 1), provider: result.model.slice(0, split) });
  }

  async function pickThinking(req, res) {
    const { level } = await readJson(req);
    const result = await sessionRegistry.configureRequest({ kind: 'thinking', value: level });
    if (result.invalid) return json(res, { error: t('chat.thinkingUnavailable'), levels: result.levels }, 400);
    json(res, { ok: true, thinkingLevel: result.thinking });
  }

  async function prompt(req, res) {
    try { await sessionRegistry.promptRequest(() => readJson(req), body => json(res, body)); }
    catch (error) { json(res, { error: error.message || t('error.sendFailed') }, error.status || 500); }
  }

  async function upload(req, res, url) {
    const name = path.basename(url.searchParams.get('name') || 'file') || 'file';
    try {
      const result = await sessionRegistry.uploadInput({ name, req });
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
      res.writeHead(200, {
        'content-type': file.mimeType,
        'content-length': file.size,
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
        'x-content-type-options': 'nosniff',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      });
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
    const { workspaceId } = await readJson(req);
    const cwd = sessionRegistry.readRequestContext().cwd;
    const id = workspaces.workspaceIdFor(cwd);
    if (workspaceId != null && workspaces.directoryForId(workspaceId) !== cwd) return json(res, { error: t('workspace.wrongTab') }, 409);
    // Keep a fresh chat in memory until the first message is sent so abandoned empty chats never persist.
    switchSession(await newSession(SessionManager.create(cwd, sessionsDir), cwd));
    return json(res, { ok: true, workspaceId: id });
  }

  function eventStream(req, res, url, site) {
    const panel = url.searchParams.get('panel') ?? panelOf(req);
    workspaces.workspaceForRequest(url, panel);
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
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
    res.once('close', () => { clearInterval(heartbeat); disconnect(); });
    try {
      for (const entry of health.status().modules) {
        sessionRegistry.write(res, `data: ${JSON.stringify({ kind: 'module-error', ...entry })}\n\n`);
      }
    } catch {}
  }

  const chatRoutes = new Map([
    ['GET /api/file', deliveredFile],
    ['GET /api/workspace-files', listWorkspaceFiles],
    ['* /api/chat-management', workRoute((req, res) => manageChat(req, res, { json, readJson, management: sessionRegistry.managementOperations() }))],
    ['GET /api/state', (req, res, url) => state(res, url)],
    ['GET /api/targets', (req, res) => json(res, sessionRegistry.readTargets())],
    ['GET /api/models', async (req, res) => json(res, await sessionRegistry.readModels())],
    ['GET /api/commands', (req, res) => json(res, sessionRegistry.readCommands())],
    ['POST /api/dir', workRoute(pickDir)],
    ['POST /api/session', workRoute(pickSession)],
    ['GET /api/tree', (req, res) => json(res, sessionRegistry.readTree())],
    ['POST /api/tree', workRoute(navigateSessionTree)],
    ['POST /api/fork', workRoute(forkSession)],
    ['POST /api/model', workRoute(pickModel)],
    ['POST /api/thinking', workRoute(pickThinking)],
    ['POST /api/prompt', workRoute(prompt)],
    ['POST /api/command', workRoute(runCommand)],
    ['POST /api/upload', workRoute(upload)],
    ['POST /api/abort', abortReply],
    ['POST /api/new', workRoute(startSession)],
  ]);

  const chatMethods = new Map();
  for (const key of chatRoutes.keys()) {
    const space = key.indexOf(' ');
    const method = key.slice(0, space);
    const route = key.slice(space + 1);
    if (!chatMethods.has(route)) chatMethods.set(route, new Set());
    if (method !== '*') chatMethods.get(route).add(method);
  }
  const chatPaths = new Set(chatMethods.keys());
  const allowedChatMethods = pathname => [...(chatMethods.get(pathname) || [])].join(', ');
  const archivedWritePaths = new Set(['/api/prompt', '/api/fork', '/api/tree', '/api/model', '/api/thinking', '/api/upload']);

  return {
    dirs,
    sessions,
    starSession,
    renameSession,
    archiveSession,
    batchArchive,
    eventStream,
    chatRoutes,
    chatPaths,
    allowedChatMethods,
    archivedWritePaths,
  };
}
