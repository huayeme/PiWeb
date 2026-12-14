import { PiVoiceRules as voiceRules, voiceJobId } from '../shared/voice-rules.js';

import { moduleFailure } from '../core/module-health.mjs';
import { t } from '../core/i18n.mjs';


/** @param {{configDirectory: string, voiceCacheDir: string, voiceSettings?: ReturnType<typeof import('../features/voice/voice-settings.mjs').createVoiceSettings>, memoryLimit?: ReturnType<typeof import('../features/settings/memory-limit.mjs').createMemoryLimit>, onAppearanceChanged?: () => void, json: Function, readJson: Function, health: any}} options */
export async function createIndependentRequestHandler({ configDirectory, voiceCacheDir, voiceSettings, memoryLimit, onAppearanceChanged = () => {}, json, readJson, health }) {
  const here = specifier => new URL(specifier, import.meta.url).href;
  const build = async (module, specifier, factory) => {
    const namespace = await health.load(module, here(specifier));
    try { return await factory(namespace); } catch (error) { health.record(module, error); return health.stub(module); }
  };

  const appearance = await build("appearance", '../features/settings/appearance-store.mjs', m => m.createAppearanceStore(configDirectory));
  const account = await build("account", '../features/settings/account-store.mjs', m => m.createAccountStore(configDirectory));

  const voiceModule = await health.load("voice", here('../features/voice/voice.mjs'));
  let voiceService = voiceModule;
  if (typeof voiceModule?.createVoiceService === 'function') {
    try { voiceService = voiceModule.createVoiceService({ cacheDir:voiceCacheDir, settings:voiceSettings }); }
    catch (error) { health.record("voice", error); voiceService = health.stub("voice"); }
  }
  const voiceStatus = health.pick("voice", voiceService, 'voiceStatus');
  const prepareVoice = health.pick("voice", voiceService, 'prepareVoice');
  const startVoiceJob = health.pick("voice", voiceService, 'startVoiceJob');
  const watchVoiceJob = health.pick("voice", voiceService, 'watchVoiceJob');
  const shutdownVoice = typeof voiceService?.shutdownVoice === 'function' ? voiceService.shutdownVoice : () => {};
  const voiceRuntimeInfo = typeof voiceService?.voiceRuntimeInfo === 'function' ? voiceService.voiceRuntimeInfo : () => null;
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
    if (voiceSettings && url.pathname === '/api/settings/voice') {
      if (req.method === 'GET') return json(res, voiceSettings.view());
      if (req.method === 'POST') return json(res, await voiceSettings.save(await readJson(req)));
      return json(res, {error:t('site.methodNotAllowed')}, 405, {allow:'GET, POST'});
    }
    if (memoryLimit && url.pathname === '/api/settings/memory-limit') {
      if (req.method === 'GET') return json(res, memoryLimit.state());
      if (req.method === 'POST') return json(res, memoryLimit.save(await readJson(req, {limit:512})));
      return json(res, {error:t('site.methodNotAllowed')}, 405, {allow:'GET, POST'});
    }
    if (url.pathname === '/api/appearance') {
      return use('appearance', res, async () => {
        if (req.method === 'GET') return json(res, appearance.read());
        if (req.method === 'POST') {
          const result = appearance.update(await readJson(req));
          onAppearanceChanged();
          return json(res, result);
        }
        return json(res, {error:t('site.methodNotAllowed')}, 405, {allow:'GET, POST'});
      });
    }
    if (url.pathname === '/api/account') {
      return use('account', res, async () => {
        if (req.method === 'GET') return json(res, account.read());
        if (req.method === 'POST') return json(res, account.write(await readJson(req, {limit:2 * 1024 * 1024})));
        return json(res, {error:t('site.methodNotAllowed')}, 405, {allow:'GET, POST'});
      });
    }
    if (url.pathname === '/api/voice') {
      return use("voice", res, async () => {
        if (req.method === 'GET') return json(res, await voiceStatus());
        if (req.method === 'POST') {
          void prepareVoice();
          return json(res, await voiceStatus());
        }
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
      return use("voice", res, async () => {
        const seconds = voiceSettings?.read().seconds ?? voiceRules.maxSeconds;
        const limit = voiceRules.wavHeaderBytes + seconds * voiceRules.bytesPerSecond;
        const tooLong = () => {
          req.resume();
          return json(res, { error: t('voice.tooLong', {minutes:seconds / 60}) }, 413);
        };
        if (Number(req.headers['content-length']) > limit) return tooLong();
        const chunks = [];
        let size = 0;
        for await (const chunk of req.iterator({destroyOnReturn:false})) {
          size += chunk.length;
          if (size > limit) return tooLong();
          chunks.push(chunk);
        }
        if (!req.complete || res.destroyed) return;
        return json(res, startVoiceJob(site.getUser(req)?.id, Buffer.concat(chunks, size), req.headers['x-voice-revision']), 202);
      });
    }
    return false;
  }

  handle.readAppearance = () => appearance.read();
  handle.shutdown = () => { try { shutdownVoice(); } catch {} };
  handle.voiceRuntimeInfo = () => { try { return voiceRuntimeInfo(); } catch { return null; } };
  return handle;
}
