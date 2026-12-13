import { PiVoiceRules as voiceRules, voiceJobId } from '../shared/voice-rules.js';

import { createLogger } from '../core/logger.mjs';
import { runWork } from '../core/work-admission.mjs';
import { moduleFailure } from '../core/module-health.mjs';
import { t } from '../core/i18n.mjs';

const log = createLogger('routes');

const UPDATE_ERROR_KEYS = {
  updateUnavailable: 'update.error',
  updateMissingGh: 'update.missingGh',
  updateCheckFailed: 'update.checkFailed',
  updateBusy: 'update.running',
  updateVersionChanged: 'update.checkAgain',
};
const updateErrorPayload = code => ({ error: t(UPDATE_ERROR_KEYS[code] || 'update.error'), code });

export async function createIndependentRequestHandler({ configDirectory, voiceCacheDir, memoryConfig, updateConfig, clientDiagnostics, json, readJson, health }) {
  const here = specifier => new URL(specifier, import.meta.url).href;
  const build = async (module, specifier, factory) => {
    const namespace = await health.load(module, here(specifier));
    try { return await factory(namespace); } catch (error) { health.record(module, error); return health.stub(module); }
  };

  const appearance = await build("appearance", '../features/settings/appearance-store.mjs', m => m.createAppearanceStore(configDirectory));
  const account = await build("account", '../features/settings/account-store.mjs', m => m.createAccountStore(configDirectory));
  const memoryLimit = await build('memoryLimit', '../features/settings/memory-limit.mjs', m => m.createMemoryLimit(memoryConfig?.rootDir ?? configDirectory, { active: memoryConfig?.active }));

  const voiceModule = await health.load("voice", here('../features/voice/voice.mjs'));
  let voiceService = voiceModule;
  if (typeof voiceModule?.createVoiceService === 'function') {
    try { voiceService = voiceModule.createVoiceService({ cacheDir: voiceCacheDir }); }
    catch (error) { health.record("voice", error); voiceService = health.stub("voice"); }
  }
  const voiceStatus = health.pick("voice", voiceService, 'voiceStatus');
  const prepareVoice = health.pick("voice", voiceService, 'prepareVoice');
  const startVoiceJob = health.pick("voice", voiceService, 'startVoiceJob');
  const watchVoiceJob = health.pick("voice", voiceService, 'watchVoiceJob');
  const shutdownVoice = typeof voiceService?.shutdownVoice === 'function' ? voiceService.shutdownVoice : () => {};
  const voiceRuntimeInfo = typeof voiceService?.voiceRuntimeInfo === 'function' ? voiceService.voiceRuntimeInfo : () => null;
  let beginWork = () => () => {};
  const updates = await build('updates', '../features/updates/service.mjs', async m => {
    const service = await m.createUpdates({
      ...updateConfig,
      hasActiveWork: () => {
        const voice = voiceRuntimeInfo();
        return !!(voice?.busy || voice?.preparing || updateConfig?.hasActiveWork?.());
      },
    });
    if (typeof service.beginWork === 'function') beginWork = service.beginWork;
    return service;
  });

  const respondFailure = (res, module, error) => {
    if (res.headersSent) { res.end(); return true; }
    json(res, moduleFailure(module, error), 503);
    return true;
  };
  const use = async (module, res, fn) => {
    try { return await fn(); } catch (error) {
      if (error?.code === 'MODULE_UNAVAILABLE') return respondFailure(res, error.module || module, error);
      throw error;
    }
  };

  async function handle(req, res, url, site) {
    if (url.pathname === '/api/updates' || url.pathname === '/api/updates/check') {
      const check = url.pathname.endsWith('/check');
      return use('updates', res, async () => {
        try {
          if (req.method === 'GET') return json(res, await (check ? updates.check() : updates.state()), 200);
          if (!check && req.method === 'POST') {
            const body = await readJson(req, { limit: 1024 });
            const version = typeof body?.version === 'string' ? body.version.trim() : '';
            return json(res, await updates.install(version), 202);
          }
          return json(res, updateErrorPayload('updateUnavailable'), 405, { allow: check ? 'GET' : 'GET, POST' });
        } catch (error) {
          if (error?.status && error?.code) {
            return json(res, updateErrorPayload(error.code), error.status);
          }
          log.error('updates-error', { message: error.message });
          const code = check ? 'updateCheckFailed' : 'updateUnavailable';
          return json(res, updateErrorPayload(code), check ? 502 : 503);
        }
      });
    }
    if (url.pathname === '/api/memory-limit') {
      return use('memoryLimit', res, async () => {
        try {
          if (req.method === 'GET') return json(res, memoryLimit.state(), 200);
          if (req.method === 'POST') {
            return await runWork(beginWork, async () => {
              const {limitMiB} = await readJson(req, {limit:512});
              return json(res, memoryLimit.save(limitMiB), 200);
            });
          }
          return json(res, {error:t('site.methodNotAllowed')}, 405, {allow:'GET, POST'});
        } catch (err) {
          if (err.code === 'memoryLimitInvalid') {
            const {minMiB, maxMiB} = memoryLimit.state();
            return json(res, {error:t('memoryLimit.invalid', {minMiB, maxMiB})}, 400);
          }
          if (err.code === 'memoryLimitUnavailable') return json(res, {error:t('memoryLimit.unavailable')}, 409);
          throw err;
        }
      });
    }
    if (url.pathname === '/api/appearance') {
      return use("appearance", res, async () => {
        if (req.method === 'GET') return json(res, appearance.read());
        if (req.method === 'POST') return runWork(beginWork, async () => json(res, appearance.write(await readJson(req))));
        return json(res, { error: t('error.unsupportedAction') }, 405);
      });
    }
    if (url.pathname === '/api/account') {
      return use("account", res, async () => {
        try {
          if (req.method === 'GET') return json(res, account.read());
          if (req.method === 'POST') return await runWork(beginWork, async () =>
            json(res, account.write(await readJson(req, { limit: 2 * 1024 * 1024 }))));
          return json(res, { error: t('error.unsupportedAction') }, 405);
        } catch (error) {
          if (error.code === 'updateDraining') throw error;
          if (error.status >= 400 && error.status < 500) return json(res, { error: error.message }, error.status);
          throw error;
        }
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/client-diagnostics') {
      try { await clientDiagnostics(req, res); } catch (error) { log.error('client-diagnostics-error', { message: error.message }); if (!res.headersSent) res.writeHead(500).end(); }
      return;
    }
    if (url.pathname === '/api/voice') {
      return use("voice", res, async () => {
        if (req.method === 'GET') return json(res, await voiceStatus());
        if (req.method === 'POST') return runWork(beginWork, async () => {
          void prepareVoice();
          return json(res, await voiceStatus());
        });
        return json(res, { error: t('site.methodNotAllowed') }, 405, { allow: 'GET, POST' });
      });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/voice/jobs/')) {
      return use('voice', res, () => {
        const id = url.pathname.slice('/api/voice/jobs/'.length);
        const owner = () => site.getUser(req)?.id;
        const user = owner();
        const send = state => {
          if (res.writableEnded || res.destroyed) return;
          if (owner() !== user) return res.end();
          const frame = `data: ${JSON.stringify(state)}\n\n`;
          if (state.phase === 'succeeded' || state.phase === 'failed') return res.end(frame);
          if (!res.write(frame)) res.destroy();
        };
        const job = voiceJobId.test(id) && watchVoiceJob(user, id, send);
        if (!job) return json(res, {error:t('voice.unavailable')}, 404);
        res.writeHead(200, {
          'content-type':'text/event-stream; charset=utf-8', 'cache-control':'no-store',
          'x-content-type-options':'nosniff', 'x-accel-buffering':'no',
        });
        const heartbeat = setInterval(() => {
          if (owner() !== user) return res.end();
          if (!res.write('event: heartbeat\ndata: {}\n\n')) res.destroy();
        }, 15_000).unref();
        res.once('close', () => { clearInterval(heartbeat); job.unsubscribe(); });
        site.watchSession(req, res);
        send(job.state);
      });
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/voice/jobs/') && url.pathname.endsWith('/cancel')) {
      return use('voice', res, () => {
        const id = url.pathname.slice('/api/voice/jobs/'.length, -'/cancel'.length);
        if (!voiceJobId.test(id)) return json(res, {error:t('voice.unavailable')}, 404);
        const cancelVoiceJob = health.pick('voice', voiceService, 'cancelVoiceJob');
        return json(res, {ok:true, cancelled:cancelVoiceJob(site.getUser(req)?.id, id)});
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/voice/transcribe') {
      return runWork(beginWork, () => use("voice", res, async () => {
        const tooLong = () => {
          req.resume();
          return json(res, { error: t('voice.tooLong', {minutes:voiceRules.maxSeconds / 60}) }, 413);
        };
        if (Number(req.headers['content-length']) > voiceRules.maxWavBytes) return tooLong();
        const chunks = [];
        let size = 0;
        for await (const chunk of req.iterator({destroyOnReturn:false})) {
          size += chunk.length;
          if (size > voiceRules.maxWavBytes) return tooLong();
          chunks.push(chunk);
        }
        if (!req.complete || res.destroyed) return;
        return json(res, startVoiceJob(site.getUser(req)?.id, Buffer.concat(chunks, size)), 202);
      }));
    }
    return false;
  }

  handle.readAppearance = () => appearance.read();
  handle.beginWork = () => beginWork();
  handle.shutdown = () => { try { shutdownVoice(); } catch {} };
  handle.voiceRuntimeInfo = () => { try { return voiceRuntimeInfo(); } catch { return null; } };
  return handle;
}
