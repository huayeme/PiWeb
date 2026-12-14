import { t } from '../../core/i18n.mjs';
import { PiVoiceRules as rules } from '../../shared/voice-rules.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createVoiceWorker } from './worker-pool.mjs';
import { createVoiceJobs } from './voice-jobs.mjs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const voiceError = (key, status, values) => Object.assign(new Error(t(key, values)), { status });

export function validateAudio(buffer, {seconds = rules.maxSeconds} = {}) {
  const limit = rules.wavHeaderBytes + seconds * rules.bytesPerSecond;
  if (buffer.length < rules.minWavBytes || buffer.length > limit || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE' || buffer.toString('ascii', 12, 16) !== 'fmt ' || buffer.readUInt32LE(16) !== 16 || buffer.readUInt16LE(20) !== 1 || buffer.readUInt16LE(22) !== rules.channels || buffer.readUInt32LE(24) !== rules.sampleRate || buffer.readUInt16LE(34) !== rules.bitsPerSample || buffer.toString('ascii', 36, 40) !== 'data' || buffer.readUInt32LE(40) !== buffer.length - rules.wavHeaderBytes || (buffer.length - rules.wavHeaderBytes) % rules.bytesPerSample) {
    throw voiceError('voice.badRecording', 400, { minutes: seconds / 60 });
  }
}

/** @param {{cacheDir?:string, settings?:ReturnType<typeof import('./voice-settings.mjs').createVoiceSettings>}} [options] */
export function createVoiceService({cacheDir, settings} = {}) {
  if (!cacheDir || typeof cacheDir !== 'string') {
    throw new Error('createVoiceService requires an explicit cacheDir');
  }
  const directory = cacheDir;
  let assets = null;
  async function voiceAssets() {
    if (assets) return assets;
    const manifest = JSON.parse(await fs.readFile(path.join(here, 'voice-assets.json'), 'utf8'));
    assets = [manifest.models['int8'], manifest.tokens, manifest.vad];
    return assets;
  }

  let preparing = false, error = '', progress = '', ready = false;
  const recognize = createVoiceWorker(directory);
  const voiceJobs = createVoiceJobs({
    validate: validateAudio,
    async recognize(buffer, onProgress, signal, config) {
      if (config?.mode === 'online' && settings) return settings.recognize(config, buffer, signal);
      if (!(await localStatus()).ready) throw voiceError('voice.notPrepared', 503);
      return recognize(buffer, onProgress, signal);
    },
  });

  async function localStatus() {
    let bytes = 0;
    if (!ready) {
      let list = null;
      try { list = await voiceAssets(); } catch (e) { error = t('voice.manifestUnavailable', { message: e.message }); }
      if (list) {
        bytes = list.reduce((sum, a) => sum + a.bytes, 0);
        ready = (await Promise.all(list.map(a => fs.readFile(path.join(directory, a.name)).then(b => b.length === a.bytes && createHash('sha256').update(b).digest('hex') === a.sha256, () => false)))).every(Boolean);
      }
    }
    return {ready, preparing, busy:voiceJobs.busy, error, progress, bytes};
  }

  async function voiceStatus() {
    const config = settings?.read();
    const online = config?.mode === 'online';
    const publicStatus = {seconds:config?.seconds ?? rules.maxSeconds, mode:config?.mode ?? 'local',
      revision:config?.revision ?? 'local', destination:online ? new URL(config.endpoint).origin : ''};
    if (online && config.requiresConfiguration) return {...publicStatus, ready:false, error:t('voice.restoreSettings')};
    return {...publicStatus, ...(online ? {ready:true, busy:voiceJobs.busy} : await localStatus())};
  }

  async function prepareVoice() {
    if (preparing || settings?.read().mode === 'online') return;
    preparing = true; error = '';
    try {
      await fs.mkdir(directory, { recursive: true });
      for (const a of await voiceAssets()) {
        const destination = path.join(directory, a.name);
        const valid = b => b.length === a.bytes && createHash('sha256').update(b).digest('hex') === a.sha256;
        if (await fs.readFile(destination).then(valid, () => false)) continue;
        let downloaded = false;
        for (const origin of ['https://hf-mirror.com', 'https://huggingface.co']) {
          try {
            progress = t('voice.downloading', { name: a.name });
            const response = await fetch(a.url.replace('https://huggingface.co', origin), { signal: AbortSignal.timeout(120000) });
            if (!response.ok) throw new Error(t('voice.downloadFailed', { status: response.status }));
            const chunks = []; let bytes = 0;
            for await (const chunk of response.body) {
              bytes += chunk.length;
              if (bytes > a.bytes) throw new Error(t('voice.sizeMismatch'));
              chunks.push(chunk); progress = t('voice.downloadProgress', { name: a.name, percent: Math.round(bytes / a.bytes * 100) });
            }
            const buffer = Buffer.concat(chunks);
            if (!valid(buffer)) throw new Error(t('voice.checksumFailed'));
            const temporary = `${destination}.${randomUUID()}.tmp`;
            try {
              await fs.writeFile(temporary, buffer, { flag: 'wx' });
              await fs.rename(temporary, destination);
            } finally {
              await fs.rm(temporary, { force: true });
            }
            downloaded = true; break;
          } catch (e) { error = e.message; }
        }
        if (!downloaded) throw new Error(error);
      }
      ready = true; error = ''; progress = t('voice.ready');
    } catch (e) { error = e.message; }
    finally { preparing = false; }
  }

  return Object.freeze({
    voiceStatus,
    prepareVoice,
    startVoiceJob(owner, audio, revision) {
      const config = settings?.read();
      if (config?.mode === 'online' && config.requiresConfiguration) throw voiceError('voice.restoreSettings', 409);
      if (config && ((revision && revision !== config.revision) || (!revision && config.mode === 'online'))) {
        throw voiceError('voice.settingsChanged', 409);
      }
      return voiceJobs.start(owner, audio, config);
    },
    watchVoiceJob: voiceJobs.watch,
    cancelVoiceJob: voiceJobs.cancel,
    shutdownVoice: () => recognize.close(),
    voiceRuntimeInfo: () => ({ busy: voiceJobs.busy, workerRunning: recognize.running(), ready, preparing }),
  });
}
