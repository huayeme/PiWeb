import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { writeJsonFileAtomic } from '../../core/json-store.mjs';
import { createLogger } from '../../core/logger.mjs';
import { createCustomProviders, isManagedProvider } from '../settings/custom-providers.mjs';

const authLog = createLogger('provider-auth');

export function createProviderAuthService({
  agentDir,
  configDir,
  modelsFile,
  ModelRuntime,
  getSessionRegistry,
  deviceId,
  send,
  broadcast,
  readJson,
  json,
}) {
  const customProviders = createCustomProviders(modelsFile);
  const authFile = path.join(agentDir, 'auth.json');
  const legacyAuthFile = path.join(configDir, 'auth.json');

  // Credentials live where Pi itself keeps them (agent/auth.json), so Pi-native extensions and
  // task sessions share them. Older builds wrote config/auth.json; merge it in once, then drop it.
  function migrateAuth() {
    let legacy;
    try { legacy = JSON.parse(fs.readFileSync(legacyAuthFile, 'utf8')); }
    catch { return; }
    if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) return;
    let current = {};
    try { current = JSON.parse(fs.readFileSync(authFile, 'utf8')); } catch {}
    if (!current || typeof current !== 'object' || Array.isArray(current)) current = {};
    const merged = { ...legacy, ...current };
    try {
      if (Object.keys(merged).length) writeJsonFileAtomic(authFile, merged, { mode: 0o600, indent: 2 });
      fs.rmSync(legacyAuthFile, { force: true });
    } catch (error) {
      authLog.error('auth-migration-failed', { message: error.message });
    }
  }

  function localConfig() {
    fs.mkdirSync(agentDir, { recursive: true });
    return { authPath: authFile, modelsPath: modelsFile };
  }

  migrateAuth();

  let modelRuntimeCache = null;
  let modelsStamp = null;
  let activeFlow = null;
  let savingCustomProviders = false;

  function modelsMtime() {
    try { return fs.statSync(modelsFile).mtimeMs; } catch { return 0; }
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
    const registry = getSessionRegistry();
    if (registry.listStatus().some(r => r.streaming)) return;
    modelRuntimeCache = null;
    await registry.rebuildSession();
  }

  async function refreshModelState() {
    const rt = await runtime();
    try { await rt.refresh?.({ allowNetwork: false }); } catch {}
    getSessionRegistry().clearCommandCaches();
    send({ kind: 'model' });
  }

  const authEvent = event => send({ kind: 'auth', event });

  function authPending(flow, prompt) {
    if (activeFlow !== flow) return Promise.resolve(undefined);
    return new Promise(resolve => {
      flow.pending = resolve;
      authEvent({ type: 'prompt', id: flow.id, prompt: { ...prompt, signal: undefined } });
    });
  }

  async function customProviderRequest(req, res) {
    const registry = getSessionRegistry();
    try {
      if (req.method === 'GET') return json(res, { providers: customProviders.list() }, 200);
      if (req.method !== 'POST' && req.method !== 'DELETE') return json(res, { error: t('error.noEndpoint') }, 405, { allow: 'GET, POST, DELETE' });
      const body = await readJson(req, { limit: 128 * 1024 });
      if (savingCustomProviders || registry.hasBusySessions()) return json(res, { error: t('settings.error.busy') }, 409);
      savingCustomProviders = true;
      try {
        const rt = await runtime();
        if (registry.hasBusySessions()) return json(res, { error: t('settings.error.busy') }, 409);
        const saved = req.method === 'DELETE' ? customProviders.remove(body) : customProviders.save(body);
        modelsStamp = modelsMtime();
        let pending = false;
        try { await rt.refresh({ allowNetwork: false }); }
        catch {
          pending = true;
          modelsStamp = null;
          modelRuntimeCache = null;
        }
        registry.clearCommandCaches();
        broadcast({ kind: 'model' });
        return json(res, { ...saved, pending }, 200);
      } finally { savingCustomProviders = false; }
    } catch (error) {
      if (!error.status) authLog.error('custom-provider-failed', { code: error.code || error.name });
      return json(res, { error: error.status ? error.message : t('custom.failed'), field: error.field }, error.status || 500);
    }
  }

  async function authProviders(res) {
    const rt = await runtime();
    let creds = [];
    try { creds = await rt.listCredentials({ signal: AbortSignal.timeout(15000) }); } catch {}
    const providers = rt.getProviders().filter(p => !isManagedProvider(p.id)).map(p => {
      const status = rt.getProviderAuthStatus(p.id);
      const rec = creds.find(c => c.providerId === p.id);
      return {
        id: p.id,
        name: p.name,
        apiKey: !!p.auth?.apiKey,
        oauth: !!p.auth?.oauth,
        oauthName: p.auth?.oauth?.name,
        loginLabel: p.auth?.oauth?.loginLabel,
        subscription: p.auth?.oauth?.isSubscription === true,
        status: rec
          ? { configured: true, type: rec.type, source: status?.source || 'stored' }
          : { configured: false },
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    json(res, { providers, running: activeFlow !== null });
  }

  async function authTarget(providerId, type) {
    const rt = await runtime();
    const p = rt.getProvider?.(String(providerId || '').trim());
    if (!p) return null;
    const method = kind => (kind === 'api_key' ? p.auth?.apiKey : p.auth?.oauth);
    const chosen = type || (method('oauth') ? 'oauth' : method('api_key') ? 'api_key' : null);
    if (!chosen || !method(chosen)) return null;
    return { provider: p, type: chosen };
  }

  async function authLogin(req, res) {
    const body = await readJson(req);
    const target = await authTarget(body.provider, body.type);
    if (!target) return json(res, { error: t('auth.noSuchLogin') }, 400);
    if (activeFlow) return json(res, { error: t('auth.loginBusy') }, 409);
    const { provider, type: kind } = target;
    const id = crypto.randomUUID();
    const ac = new AbortController();
    const flow = activeFlow = { id, ac, pending: null };
    authEvent({
      type: 'open',
      id,
      providerId: provider.id,
      providerName: provider.name,
      authType: kind,
      oauthName: provider.auth?.oauth?.name,
      loginLabel: provider.auth?.oauth?.loginLabel,
    });
    json(res, { ok: true, id });

    const ask = prompt => authPending(flow, prompt);
    const notify = event => { if (activeFlow === flow) authEvent({ type: 'event', id, event }); };
    try {
      const rt = await runtime();
      if (activeFlow !== flow) return;
      await rt.login(provider.id, kind, { signal: ac.signal, prompt: ask, notify }, { getDeviceId: deviceId, agentName: 'PiWeb' });
      if (activeFlow !== flow) return;
      authEvent({ type: 'done', id, providerId: provider.id, providerName: provider.name });
      await refreshModelState();
    } catch (error) {
      if (activeFlow === flow) authEvent({ type: 'error', id, message: error?.message || String(error) });
    } finally {
      if (activeFlow === flow) activeFlow = null;
    }
  }

  async function authReply(req, res) {
    const { id, value } = await readJson(req);
    const flow = activeFlow;
    if (!flow || flow.id !== id || !flow.pending) return json(res, { error: t('auth.notWaiting') }, 409);
    const resolve = flow.pending;
    flow.pending = null;
    resolve(String(value ?? ''));
    json(res, { ok: true });
  }

  async function authAbort(req, res) {
    const { id } = await readJson(req);
    const flow = activeFlow;
    // Cancellation is idempotent, but must never cancel a different login.
    if (flow && flow.id === id) {
      activeFlow = null;
      flow.pending?.(undefined);
      flow.pending = null;
      try { flow.ac.abort(); } catch {}
      authEvent({ type: 'aborted', id: flow.id });
    }
    json(res, { ok: true });
  }

  async function authLogout(req, res) {
    const { provider } = await readJson(req);
    const rt = await runtime();
    const p = rt.getProvider?.(String(provider || '').trim());
    if (!p) return json(res, { error: t('auth.unknownProvider') }, 404);
    const creds = await rt.listCredentials({ signal: AbortSignal.timeout(15000) }).catch(() => []);
    if (!creds.some(c => c.providerId === p.id)) return json(res, { error: t('auth.notLoggedIn', { provider: p.name }) }, 400);
    try { await rt.logout(p.id, { signal: AbortSignal.timeout(20000) }); }
    catch (error) { return json(res, { error: error?.message || String(error) }, 500); }
    authEvent({ type: 'done', id: crypto.randomUUID(), providerId: p.id, providerName: p.name, logout: true });
    await refreshModelState();
    json(res, { ok: true, provider: p.id });
  }

  return {
    runtime,
    syncModels,
    refreshModelState,
    customProviderRequest,
    authProviders,
    authLogin,
    authReply,
    authAbort,
    authLogout,
  };
}
