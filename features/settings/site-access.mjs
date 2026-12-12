import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { t } from '../../core/i18n.mjs';
import { sendJson } from '../../core/http-response.mjs';
import { createLogger } from '../../core/logger.mjs';

const siteLog = createLogger('site-access');

export function sendSiteJson(res, status, value, headers = {}) {
  return sendJson(res, value, status, headers);
}

function validCsrf(req, csrfCookie) {
  const header = req.headers['x-csrf-token'];
  const prefix = `${csrfCookie}=`;
  const token = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
  if (typeof header !== 'string' || !token) return false;
  const left = Buffer.from(header), right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createSiteAccess({ signet, setupFile, readJson, runtime, saveDefault, refreshModels, csrfCookie = 'csrf' }) {
  // Persist completion independently of the password, so reloading resumes step two.
  let complete;
  try { complete = fs.statSync(setupFile).isFile(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; else complete = false; }
  let busy = false;
  const streams = new Set();
  function finish() {
    fs.mkdirSync(path.dirname(setupFile), { recursive: true });
    const temporary = `${setupFile}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, 'complete\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, setupFile);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    complete = true;
  }

  async function setup(req, res) {
    if (req.method === 'GET') {
      if (complete) {
        const hasModels = await Promise.resolve().then(runtime)
          .then(rt => rt.getAvailableSnapshot().length > 0).catch(() => false);
        return sendSiteJson(res, 200, { complete, hasModels });
      }
      let providers = [];
      try {
        const rt = await runtime();
        providers = rt.getProviders().filter(p => p.auth?.apiKey?.login).map(p => ({
          id: p.id, name: p.name,
          models: rt.getModels(p.id).map(m => ({ id: m.id, name: m.name || m.id })),
        })).filter(p => p.models.length).sort((a, b) => a.name.localeCompare(b.name));
      } catch (error) {
        siteLog.error('setup-catalog-unavailable', { message: error.message });
      }
      return sendSiteJson(res, 200, { complete, providers });
    }
    if (req.method !== 'POST') return sendSiteJson(res, 405, { error: t('site.methodNotAllowed') }, { allow: 'GET, POST' });
    if (complete || busy) return sendSiteJson(res, 409, { error: t('site.setupUnavailable') });
    busy = true;
    try {
      const body = await readJson(req, { limit: 8192 });
      if (body.skip !== true) {
        const { provider, model } = body;
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        const rt = await runtime();
        const selected = typeof provider === 'string' && typeof model === 'string' && rt.getModel(provider, model);
        if (!selected || !rt.getProvider(provider)?.auth?.apiKey?.login || !/^[\x21-\x7e]{1,4096}$/.test(apiKey) || apiKey.startsWith('!')) {
          return sendSiteJson(res, 400, { error: t('site.modelInvalid') });
        }
        const signal = AbortSignal.timeout(20000);
        try {
          const result = await rt.completeSimple(selected, { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] }, {
            apiKey, signal, maxTokens: 32,
          });
          if (signal.aborted || !['stop', 'length'].includes(result.stopReason)) throw new Error('Probe failed');
        } catch {
          return sendSiteJson(res, 422, { error: t('site.modelFailed') });
        }
        if (!signet.getUser(req)) return unauthorized(res);
        let prompted = false;
        try {
          await rt.login(provider, 'api_key', {
            signal: AbortSignal.timeout(15000),
            prompt: async ({ type }) => {
              if (prompted || type !== 'secret') throw new Error('Provider needs additional configuration');
              prompted = true;
              return apiKey;
            },
          });
        } catch {
          return sendSiteJson(res, 422, { error: t('site.modelFailed') });
        }
        saveDefault({ defaultProvider: provider, defaultModel: model });
        await refreshModels();
      }
      finish();
      return sendSiteJson(res, 200, { complete });
    } finally { busy = false; }
  }

  function unauthorized(res) {
    return sendSiteJson(res, 401, { error: t('site.signInRequired') }, { 'x-pi-site-entry': 'login' });
  }

  return {
    getUser: req => signet.getUser(req),
    // The shell page asks this to decide between the app and the setup page.
    get complete() { return complete; },
    watchSession(req, res) {
      const stream = { req, res };
      streams.add(stream);
      res.once('close', () => streams.delete(stream));
    },
    async handle(req, res, pathname) {
      const site = req.headers['sec-fetch-site'];
      if (site && site !== 'same-origin' && site !== 'none') {
        sendSiteJson(res, 403, { error: t('site.sameOrigin') });
        return true;
      }
      if (await signet.handle(req, res)) {
        if (req.method === 'POST' && res.statusCode === 200 && ['/api/logout', '/api/logout-all', '/api/password'].includes(pathname)) {
          for (const stream of streams) {
            if (!signet.getUser(stream.req)) stream.res.end();
          }
        }
        return true;
      }
      if (!signet.getUser(req)) { unauthorized(res); return true; }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !validCsrf(req, csrfCookie)) {
        sendSiteJson(res, 403, { error: t('site.csrfInvalid') });
        return true;
      }
      if (pathname === '/api/site/setup') { await setup(req, res); return true; }
      if (!complete) {
        sendSiteJson(res, 428, { error: t('site.setupRequired') }, { 'x-pi-site-entry': 'setup' });
        return true;
      }
      if (pathname === '/api/site/access') {
        res.writeHead(204, { 'cache-control': 'no-store' }).end();
        return true;
      }
      return false;
    },
  };
}
