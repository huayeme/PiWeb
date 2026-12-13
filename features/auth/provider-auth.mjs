import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { createLogger } from '../../core/logger.mjs';
import { createCustomProviders, isManagedProvider } from '../settings/custom-providers.mjs';

const authLog = createLogger('provider-auth');

export function createProviderAuthService({
  agentDir,
  modelsFile,
  ModelRuntime,
  getSessionRegistry,
  deviceId,
  send,
  broadcast,
  sendToPanel = (_panel, payload) => send(payload),
  readJson,
  json,
}) {
  const customProviders = createCustomProviders(modelsFile);
  const authFile = path.join(agentDir, 'auth.json');

  function localConfig() {
    fs.mkdirSync(agentDir, { recursive: true });
    return { authPath: authFile, modelsPath: modelsFile };
  }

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
  const sessionRuntime = () => ModelRuntime.create(localConfig());

  async function syncModels() {
    if (modelsStamp === null) return;
    if (modelsMtime() === modelsStamp) return;
    const registry = getSessionRegistry();
    if (registry.hasBusySessions()) return;
    modelRuntimeCache = null;
    modelsStamp = modelsMtime();
    registry.invalidate();
  }

  async function refreshModelState({signal} = {}) {
    const rt = await runtime();
    try { await rt.refresh?.({allowNetwork:false, signal}); } catch {}
    getSessionRegistry().invalidate();
    send({ kind: 'model' });
  }

  const authEvent = (flow, event) => sendToPanel(flow.panel, { kind:'auth', event });
  const ownsFlow = (req, id) => activeFlow?.id === id && activeFlow?.panel === req.headers?.['x-chat-panel'];

  function authPending(flow, prompt) {
    if (activeFlow !== flow || flow.signal.aborted || prompt.signal?.aborted) return Promise.resolve(undefined);
    return new Promise(resolve => {
      const finish = value => {
        prompt.signal?.removeEventListener('abort', cancel);
        flow.signal.removeEventListener('abort', cancel);
        if (flow.pending === finish) flow.pending = null;
        resolve(value);
      };
      const cancel = () => finish(undefined);
      flow.pending = finish;
      prompt.signal?.addEventListener('abort', cancel, {once:true});
      flow.signal.addEventListener('abort', cancel, {once:true});
      authEvent(flow, { type:'prompt', id:flow.id, prompt:{ ...prompt, signal:undefined } });
    });
  }

  async function customProviderRequest(req, res) {
    const registry = getSessionRegistry();
    try {
      if (req.method === 'GET') return json(res, { providers: customProviders.list() }, 200);
      if (req.method !== 'POST' && req.method !== 'DELETE') return json(res, { error: t('error.noEndpoint') }, 405, { allow: 'GET, POST, DELETE' });
      const body = await readJson(req, { limit: 128 * 1024 });
      if (savingCustomProviders) return json(res, { error: t('custom.saving') }, 409);
      savingCustomProviders = true;
      try {
        const rt = await runtime();
        // Adding a provider cannot change a model already in use. Edits only affect the target provider.
        if (isManagedProvider(body?.id) && registry.hasBusySessions(body.id)) {
          return json(res, { error: t('custom.providerBusy') }, 409);
        }
        const saved = req.method === 'DELETE' ? customProviders.remove(body) : customProviders.save(body);
        modelsStamp = modelsMtime();
        let pending = false;
        try { await rt.refresh({ allowNetwork: false, providers: [saved.id ?? saved.deleted] }); }
        catch {
          pending = true;
          modelsStamp = null;
          modelRuntimeCache = null;
        }
        registry.invalidate();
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
        apiKey: typeof p.auth?.apiKey?.login === 'function',
        oauth: typeof p.auth?.oauth?.login === 'function',
        oauthName: p.auth?.oauth?.name,
        loginLabel: p.auth?.oauth?.loginLabel,
        subscription: p.auth?.oauth?.isSubscription === true,
        status: { configured:!!status?.configured, stored:!!rec, type:rec?.type, source:status?.source },
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    json(res, { providers, running: activeFlow !== null });
  }

  async function authTarget(providerId, type) {
    const rt = await runtime();
    const p = rt.getProvider?.(String(providerId || '').trim());
    if (!p || (type && !['oauth','api_key'].includes(type))) return null;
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
    const signal = AbortSignal.any([ac.signal, AbortSignal.timeout(5 * 60_000)]);
    const flow = activeFlow = { id, ac, signal, panel:req.headers?.['x-chat-panel'], pending:null };
    authEvent(flow, {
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
    const notify = event => { if (activeFlow === flow) authEvent(flow, { type:'event', id, event }); };
    try {
      const rt = await runtime();
      if (activeFlow !== flow) return;
      await rt.login(provider.id, kind, { signal, prompt: ask, notify }, { getDeviceId: deviceId, agentName: 'PiWeb' });
      if (activeFlow !== flow) return;
      authEvent(flow, { type:'done', id, providerId:provider.id, providerName:provider.name });
      await refreshModelState({signal});
      broadcast({kind:'auth', event:{type:'done', id, providerId:provider.id}});
    } catch (error) {
      if (activeFlow === flow) authEvent(flow, { type:'error', id,
        message:signal.reason?.name === 'TimeoutError' ? t('auth.loginTimedOut') : error?.message || String(error) });
    } finally {
      flow.pending?.(undefined);
      if (activeFlow === flow) activeFlow = null;
    }
  }

  async function authReply(req, res) {
    const { id, value } = await readJson(req);
    const flow = activeFlow;
    if (!ownsFlow(req, id) || !flow?.pending) return json(res, { error: t('auth.notWaiting') }, 409);
    const resolve = flow.pending;
    flow.pending = null;
    resolve(String(value ?? ''));
    json(res, { ok: true });
  }

  async function authAbort(req, res) {
    const { id } = await readJson(req);
    const flow = activeFlow;
    // Cancellation is idempotent, but must never cancel a different login.
    if (flow && ownsFlow(req, id)) {
      activeFlow = null;
      flow.pending?.(undefined);
      flow.pending = null;
      try { flow.ac.abort(); } catch {}
      authEvent(flow, { type:'aborted', id:flow.id });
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
    broadcast({kind:'auth', event:{type:'done', id:crypto.randomUUID(), providerId:p.id, providerName:p.name, logout:true}});
    await refreshModelState();
    json(res, { ok: true, provider: p.id });
  }

  return {
    runtime,
    sessionRuntime,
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
