import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { t } from '../../core/i18n.mjs';
import { MAX_IMAGE_PREVIEW_BYTES, outputFileChunks } from '../../core/output-files.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';

const panelOf = req => req.headers['x-chat-panel'];
const scopeOf = (req, url) => ({panel:panelOf(req), workspaceId:url.searchParams.get('workspace')});

/** @import {createSessionService} from './session-service.mjs' */
/**
 * @param {object} ports
 * @param {ReturnType<typeof createSessionService>} ports.service
 * @param {typeof import('../../core/request-json.mjs').readJson} ports.readJson
 * @param {typeof import('../../core/http-response.mjs').sendJson} ports.json
 */
export function createSessionApi({service, readJson, json}) {
  async function dirs(req, res, url) {
    const {searchParams} = url;
    const offset = Number(searchParams.get('offset') ?? 0);
    const requestedLimit = Number(searchParams.get('limit') ?? chatRules.sessionListLimit);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) return json(res, {error:t('history.invalidPage')}, 400);
    const body = await service.listDirectories(scopeOf(req, url), {
      offset, limit:Math.min(requestedLimit, chatRules.sessionListLimit * 10),
      archived:searchParams.get('archived') === '1', query:searchParams.get('q') || '', paginate:searchParams.has('offset'),
      draftIds:searchParams.getAll('draft').filter(id => /^[\w-]{1,100}$/.test(id)).slice(0, 100),
    });
    return json(res, body);
  }

  async function searchSessions(req, res, url) {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    res.once('close', cancel);
    if (res.destroyed) cancel();
    try {
      const result = await service.searchSessions(scopeOf(req, url), url.searchParams.get('q') ?? '', abort.signal);
      if (!abort.signal.aborted) return json(res, result);
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally { res.off('close', cancel); }
  }

  async function archiveBatch(req, res, url) {
    const scope = {...scopeOf(req, url), sessionId:req.headers['x-session-id']};
    const confirm = req.method === 'POST';
    const input = confirm ? await readJson(req) : {keep:url.searchParams.get('keep')};
    return json(res, await service.archiveBatch(scope, input, confirm));
  }

  async function pickDir(req, res, url) {
    const {workspaceId} = await readJson(req);
    return json(res, await service.pickWorkspace(scopeOf(req, url), workspaceId));
  }

  async function starSession(req, res, url) {
    const {id, starred} = await readJson(req);
    if (typeof id !== 'string' || typeof starred !== 'boolean') return json(res, {error:t('session.invalidStar')}, 400);
    return json(res, await service.starSession(scopeOf(req, url), id, starred));
  }

  async function renameSession(req, res, url) {
    const input = await readJson(req);
    if (typeof input?.id !== 'string') return json(res, {error:t('error.sessionMissing')}, 400);
    return json(res, await service.renameSession(scopeOf(req, url), input.id, input.name));
  }

  async function archiveSession(req, res, url) {
    const {id, archived} = await readJson(req);
    if (typeof id !== 'string' || typeof archived !== 'boolean') return json(res, {error:t('session.invalidArchive')}, 400);
    return json(res, await service.archiveSession(scopeOf(req, url), id, archived));
  }

  async function pickSession(req, res) {
    const {id} = await readJson(req);
    if (typeof id !== 'string') return json(res, {error:t('error.sessionMissing')}, 404);
    return json(res, await service.selectSession(id));
  }

  async function state(_req, res, url) {
    const {searchParams} = url;
    const input = Object.fromEntries(['rounds', 'before', 'after', 'from', 'entryId', 'messageOrdinal', 'viewLeafId', 'readingTarget', 'readingIndex']
      .map(key => [key, searchParams.get(key)]));
    return json(res, await service.readState(searchParams.get('sessionId'), input));
  }

  async function readTree(_req, res, {searchParams}) {
    const {sessionId, q} = Object.fromEntries(searchParams);
    return json(res, await service.readTree(sessionId, q));
  }

  async function navigateTree(req, res) {
    return json(res, await service.navigateTree(() => readJson(req)));
  }

  async function selection(req, res, _url) {
    const panel = panelOf(req);
    if (typeof panel !== 'string' || !panel) return json(res, {error:t('error.sessionMissing')}, 400);
    return json(res, await service.readPanelSelection(panel));
  }

  async function forkSession(req, res) {
    try { return json(res, await service.fork(() => readJson(req))); }
    catch (error) { return json(res, {error:error.message || t('chat.forkFailed')}, error.status || 500); }
  }

  async function pickModel(req, res) {
    const {id, provider} = await readJson(req);
    return json(res, await service.pickModel(id, provider));
  }

  async function pickThinking(req, res) {
    const {level} = await readJson(req);
    const result = await service.pickThinking(level);
    if (result.invalid) return json(res, {error:t('chat.thinkingUnavailable'), levels:result.levels}, 400);
    return json(res, {ok:true, thinkingLevel:result.thinking});
  }

  async function prompt(req, res, _url, send = service.prompt) {
    let admitted = false;
    try {
      await send(() => readJson(req), body => {
        admitted = true;
        json(res, body);
      });
    } catch (error) {
      if (!res.headersSent) json(res, {error:error.message || t('error.sendFailed'), rejected:!admitted}, error.status || error.statusCode || 500);
    }
  }

  async function runCommand(req, res) {
    const {text} = await readJson(req);
    return json(res, await service.runCommand(text));
  }

  async function sessionSettings(req, res, url) {
    const id = url.searchParams.get('sessionId');
    const result = req.method === 'POST' ? await service.saveSessionSettings(id, await readJson(req)) :
      service.readSessionSettings(id, url.searchParams.get('preview') === '1');
    return json(res, result);
  }

  async function compactSession(req, res, url) {
    const input = await readJson(req);
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'instructions')) {
      return json(res, {error:t('session.settingsInvalid')}, 400);
    }
    return json(res, await service.compactSession(url.searchParams.get('sessionId'), input.instructions));
  }

  async function sessionExport(req, res, url) {
    const {searchParams} = url;
    const file = await service.openSessionExport(scopeOf(req, url), searchParams.get('sessionId'), searchParams.get('format'));
    try {
      if (res.destroyed) return;
      res.writeHead(200, {
        'content-type':file.mime,
        'content-length':file.size,
        'cache-control':'no-store',
        'x-content-type-options':'nosniff',
        'content-disposition':`attachment; filename="${file.fallbackName}"; filename*=UTF-8''${encodeURIComponent(file.name)
            .replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())}`,
      });
      if (file.data) return res.end(file.data);
      try { await pipeline(outputFileChunks(file), res); }
      catch (error) { if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; }
    } finally { await file.cleanup(); }
  }

  async function upload(req, res, url) {
    const name = path.basename(url.searchParams.get('name') || 'file') || 'file';
    try {
      const result = await service.upload({name, req});
      if (!res.destroyed) return json(res, result);
    } catch (error) {
      if (error.code !== 'ECONNRESET' || req.complete) throw error;
    }
  }

  async function deliveredFile(req, res, url) {
    let file;
    try {
      const id = url.searchParams.get('sessionId') || req.headers['x-session-id'];
      file = await service.openDeliveredFile(scopeOf(req, url), id, url.searchParams.get('path'));
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 403) return json(res, {error:error.message}, error.statusCode);
      throw error;
    }
    try {
      if (res.destroyed) return;
      const inline = url.searchParams.get('inline') === '1' && /^image\/(png|jpeg|gif|webp)$/.test(file.mimeType);
      if (inline && file.size > MAX_IMAGE_PREVIEW_BYTES) return json(res, {error:t('file.tooLarge')}, 413);
      res.writeHead(200, {
        'content-type':file.mimeType,
        'content-length':file.size,
        'cache-control':'no-store',
        'x-accel-buffering':'no',
        'x-content-type-options':'nosniff',
        'content-disposition':`${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      });
      try { await pipeline(outputFileChunks(file), res); }
      catch (error) { if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; }
    } finally { await file.handle.close(); }
  }

  async function listWorkspaceFiles(_req, res, url) {
    try { return json(res, await service.readWorkspaceFiles(url.searchParams.get('q') || '')); }
    catch (error) { return json(res, {error:error.code === 'ENOENT' ? t('workspace.missing') : error.message}, 400); }
  }

  async function abortReply(req, res) {
    await service.abort(req.headers['x-run-id']);
    return json(res, {ok:true});
  }

  async function changeQueue(req, res, url, action = 'resume') {
    const {sessionId, requestId, runId} = await readJson(req);
    if (action !== 'resume' && typeof requestId !== 'string') return json(res, {error:t('chat.queueChanged')}, 400);
    const expected = req.headers['x-session-id'];
    if (expected && expected !== sessionId) return json(res, {error:t('error.sessionChangedRefresh')}, 409);
    return json(res, {ok:true, queue:await service.changeQueue(scopeOf(req, url), sessionId, action, requestId ?? null, runId ?? null)});
  }

  async function markRead(req, res, url) {
    const {sessionId, marker} = await readJson(req);
    return json(res, service.readSessionResult(scopeOf(req, url), sessionId, marker));
  }

  async function startSession(req, res) {
    const {workspaceId, copyFrom = null} = await readJson(req);
    if (copyFrom !== null && typeof copyFrom !== 'string') return json(res, {error:t('session.settingsInvalid')}, 400);
    return json(res, await service.startSession(workspaceId, copyFrom));
  }

  function eventStream(req, res, url, site) {
    const panel = url.searchParams.get('panel') ?? panelOf(req);
    service.workspaceFor({panel, workspaceId:url.searchParams.get('workspace')});
    res.writeHead(200, {
      'content-type':'text/event-stream',
      'cache-control':'no-cache, no-transform',
      'x-accel-buffering':'no',
      connection:'keep-alive',
    });
    res.write(':ok\n\n');
    site.watchSession(req, res);
    const events = service.connectEvents(panel, res);
    const heartbeat = setInterval(() => {
      if (!site.getUser(req)) { res.end(); return; }
      events.write(':heartbeat\n\n');
    }, 15000);
    heartbeat.unref();
    res.once('close', () => { clearInterval(heartbeat); events.disconnect(); });
    events.write(`data: ${JSON.stringify(events.state)}\n\n`);
    try {
      for (const entry of events.modules()) events.write(`data: ${JSON.stringify({kind:'module-error', ...entry})}\n\n`);
    } catch {}
  }

  const chatRoutes = new Map([
    ['GET /api/file', deliveredFile],
    ['GET /api/workspace-files', listWorkspaceFiles],
    ['GET /api/state', state],
    ['GET /api/tree', readTree],
    ['POST /api/tree', navigateTree],
    ['POST /api/retry', (req, res, url) => prompt(req, res, url, service.retry)],
    ['GET /api/models', async (_req, res) => json(res, await service.readModels())],
    ['GET /api/commands', (_req, res) => json(res, service.readCommands())],
    ['POST /api/dir', pickDir],
    ['POST /api/session', pickSession],
    ['POST /api/fork', forkSession],
    ['POST /api/model', pickModel],
    ['POST /api/thinking', pickThinking],
    ['POST /api/prompt', prompt],
    ['POST /api/command', runCommand],
    ['GET /api/session-settings', sessionSettings],
    ['POST /api/session-settings', sessionSettings],
    ['POST /api/session-compact', compactSession],
    ['GET /api/session-export', sessionExport],
    ['POST /api/upload', upload],
    ['POST /api/abort', abortReply],
    ['POST /api/new', startSession],
    ['POST /api/queue/resume', (req, res, url) => changeQueue(req, res, url, 'resume')],
    ['POST /api/queue/discard-blocked', (req, res, url) => changeQueue(req, res, url, 'discard-blocked')],
    ['POST /api/queue/remove', (req, res, url) => changeQueue(req, res, url, 'remove')],
    ['POST /api/queue/steer', (req, res, url) => changeQueue(req, res, url, 'steer')],
  ]);

  const chatMethods = new Map();
  for (const key of chatRoutes.keys()) {
    const [method, route] = key.split(' ');
    if (!chatMethods.has(route)) chatMethods.set(route, new Set());
    chatMethods.get(route).add(method);
  }
  const chatPaths = new Set(chatMethods.keys());
  const allowedChatMethods = pathname => [...(chatMethods.get(pathname) || [])].join(', ');
  const archivedWritePaths = new Set(['/api/fork', '/api/model', '/api/thinking', '/api/upload', '/api/session-settings', '/api/session-compact']);

  return {dirs, searchSessions, selection, starSession, renameSession, archiveSession, archiveBatch, markRead,
    eventStream, chatRoutes, chatPaths, allowedChatMethods, archivedWritePaths};
}
