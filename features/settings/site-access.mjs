import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';

export function sendSiteJson(res, status, value, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', ...headers,
  }).end(JSON.stringify(value));
}

function validCsrf(req) {
  const header = req.headers['x-csrf-token'];
  const token = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith('csrf='))?.slice(5);
  if (typeof header !== 'string' || !token) return false;
  const left = Buffer.from(header), right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createSiteAccess({ signet, setupFile, readJson, runtime, saveDefault, refreshModels }) {
  // Persist completion independently of the password, so reloading resumes step two.
  let complete;
  try { complete = fs.statSync(setupFile).isFile(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; else complete = false; }
  let busy = false;
  const streams = new Set();
  function finish() {
    fs.mkdirSync(path.dirname(setupFile), { recursive: true });
    fs.writeFileSync(setupFile, 'complete\n', { mode: 0o600 });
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
        console.error('[PiWeb] setup model catalog unavailable:', error.message);
      }
      return sendSiteJson(res, 200, { complete, providers });
    }
    if (req.method !== 'POST') return sendSiteJson(res, 405, { error: 'Method not allowed.' }, { allow: 'GET, POST' });
    if (complete || busy) return sendSiteJson(res, 409, { error: 'Setup is complete or already in progress.' });
    busy = true;
    try {
      const body = await readJson(req, { limit: 8192 });
      if (body.skip !== true) {
        const { provider, model } = body;
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        const rt = await runtime();
        const selected = typeof provider === 'string' && typeof model === 'string' && rt.getModel(provider, model);
        if (!selected || !rt.getProvider(provider)?.auth?.apiKey?.login || !/^[\x21-\x7e]{1,4096}$/.test(apiKey) || apiKey.startsWith('!')) {
          return sendSiteJson(res, 400, { error: 'Choose a provider and model, and enter a valid API key.' });
        }
        const signal = AbortSignal.timeout(20000);
        try {
          const result = await rt.completeSimple(selected, { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] }, {
            apiKey, signal, maxTokens: 32,
          });
          if (signal.aborted || !['stop', 'length'].includes(result.stopReason)) throw new Error('Probe failed');
        } catch {
          return sendSiteJson(res, 422, { error: 'Model connection failed. Check the API key and model, or configure it later in Settings.' });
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
          return sendSiteJson(res, 422, { error: 'Could not save this provider. Try again or configure it later in Settings.' });
        }
        saveDefault({ defaultProvider: provider, defaultModel: model });
        await refreshModels();
      }
      finish();
      return sendSiteJson(res, 200, { complete });
    } finally { busy = false; }
  }

  function unauthorized(res) {
    return sendSiteJson(res, 401, { error: 'Sign in to PiWeb.' }, { 'x-pi-site-entry': 'login' });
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
        sendSiteJson(res, 403, { error: 'PiWeb only supports same-origin requests.' });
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
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !validCsrf(req)) {
        sendSiteJson(res, 403, { error: 'Invalid CSRF token. Refresh the page.' });
        return true;
      }
      if (pathname === '/api/site/setup') { await setup(req, res); return true; }
      if (!complete) {
        sendSiteJson(res, 428, { error: 'Complete PiWeb setup first.' }, { 'x-pi-site-entry': 'setup' });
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
