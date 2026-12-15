import crypto from 'node:crypto';
import { t } from '../core/i18n.mjs';
import { bindRequestContext, isTraceEnabled, runWithRequestContext } from '../core/logger.mjs';
import { inspectUploads } from '../core/uploads-cleanup.mjs';
import { dispatchRouteGroups } from './dispatch-route-groups.mjs';

const switchRoutes = new Set(['/api/new', '/api/dir', '/api/session', '/api/fork', '/api/tree', '/api/retry']);
const detachedSessionRoutes = new Set(['/api/file', '/api/session-export', '/api/queue/resume', '/api/queue/discard-blocked']);
export const panelOf = req => req.headers['x-chat-panel'];
const secureCookies = value => (Array.isArray(value) ? value : [value])
  .map(cookie => (/;\s*secure\s*(?:;|$)/i.test(cookie) ? cookie : cookie + '; Secure'));

export function createRequestDispatcher({
  independentRequest, globalRequest, updateRequest, beginWork, site, serveStatic, cookies, serverLog, health, json,
  paths, runtimeRegistry, startedAt, sessionApi, sessionService, providerAuth, assertResourcesAvailable = (_cwd) => {},
  applyPendingSettings = _turnBoundary => {}, recordWorkspaceVisit = _cwd => {}, runtimeStatus = undefined,
}) {
  const routeGroups = [
    ['independentRoutes', (req, res, url) => independentRequest(req, res, url, site)],
    ['globalRoutes', globalRequest],
  ];

  return async function dispatch(req, res) {
    let requestId = '';
    let route = '';
    let finishWork;
    try {
      const requestStarted = performance.now();
      const url = new URL(req.url, 'http://localhost');
      route = url.pathname;
      requestId = crypto.randomUUID();
      return await runWithRequestContext({ requestId, method: req.method, route }, async () => {
        let sessionMs = 0;
        res.setHeader('x-pi-request-id', requestId);
        res.setHeader('x-pi-csrf-cookie', cookies.csrf);
        const secureRequest = req.socket.encrypted === true ||
          String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
        if (secureRequest) {
          const setHeader = res.setHeader.bind(res);
          res.setHeader = (name, value) => setHeader(name, String(name).toLowerCase() === 'set-cookie' ? secureCookies(value) : value);
        }

        if (!url.pathname.startsWith('/api/') && await serveStatic(req, res, url, site)) return;
        if (await site.handle(req, res, url.pathname)) return;
        if (updateRequest && await updateRequest(req, res, url) !== false) return;
        if (sessionApi.chatPaths.has(route) || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
          finishWork = beginWork?.();
        }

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
          const uploads = await inspectUploads(paths.uploadsDir).catch(() => null);
          const subsystems = runtimeRegistry.snapshot();
          return json(res, {
            ...await runtimeStatus?.read(),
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

        // Results and waiting queue entries can be managed without opening the Pi runtime.
        if (detachedSessionRoutes.has(route)) return await chatHandler(req, res, url);
        const panel = panelOf(req);
        const requested = req.headers['x-session-id'];
        const turnBoundary = (route === '/api/prompt' || route === '/api/retry') &&
          (sessionService.turnBoundary?.(panel, requested) ?? false);
        applyPendingSettings(turnBoundary);
        if (['/api/models', '/api/prompt', '/api/model', '/api/retry'].includes(route) ||
            (req.method === 'POST' && route === '/api/session-settings')) await providerAuth.syncModels();
        const cwd = sessionService.workspaceFor({panel, workspaceId:url.searchParams.get('workspace')});
        assertResourcesAvailable(cwd);
        const sessionStarted = performance.now();
        const handled = await sessionService.runRequest({
          method:req.method, panel, requested, cwd, blank:req.headers['x-chat-entry'] === 'blank',
          switchView:req.method === 'POST' && switchRoutes.has(route),
        }, async () => {
          sessionMs = performance.now() - sessionStarted;
          if (req.method === 'POST' && sessionApi.archivedWritePaths.has(url.pathname) && await sessionService.requestArchived()) {
            return json(res, { error: t('error.archivedReadOnlyUnarchive') }, 403);
          }
          if (sessionService.bindRequestPanel()) recordWorkspaceVisit(cwd);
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
      finishWork?.();
    }
  };
}
