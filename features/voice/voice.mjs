import { t } from '../../core/i18n.mjs';
import { PiVoiceRules as rules } from '../../public/chat/voice-rules.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const directory = path.join(root, ...[".cache", "sensevoice"]);

let assets = null;
async function voiceAssets() {
  if (assets) return assets;
  const manifest = JSON.parse(await fs.readFile(path.join(here, "voice-assets.json"), 'utf8'));
  assets = [manifest.models["int8"], manifest.tokens, manifest.vad];
  return assets;
}
let preparing = false, busy = false, error = '', progress = '', ready = false;
export async function voiceStatus() {
  let bytes = 0;
  if (!ready) {
    let list = null;
    try { list = await voiceAssets(); } catch (e) { error = t('voice.manifestUnavailable', { message: e.message }); }
    if (list) {
      bytes = list.reduce((sum, a) => sum + a.bytes, 0);
      ready = (await Promise.all(list.map(a => fs.readFile(path.join(directory, a.name)).then(b => b.length === a.bytes && createHash('sha256').update(b).digest('hex') === a.sha256, () => false)))).every(Boolean);
    }
  }
  return { ready, preparing, busy, error, progress, bytes };
}
export async function prepareVoice() {
  if (preparing) return;
  preparing = true; error = '';
  try {
    await fs.mkdir(directory, { recursive: true });
    for (const a of await voiceAssets()) {
      const destination = path.join(directory, a.name);
      const valid = b => b.length === a.bytes && createHash('sha256').update(b).digest('hex') === a.sha256;
      if (await fs.readFile(destination).then(valid, () => false)) continue;
      let downloaded = false;
      for (const origin of ["https://hf-mirror.com", "https://huggingface.co"]) {
        try {
          progress = t('voice.downloading', { name: a.name });
          const response = await fetch(a.url.replace("https://huggingface.co", origin), { signal: AbortSignal.timeout(120000) });
          if (!response.ok) throw new Error(t('voice.downloadFailed', { status: response.status }));
          const chunks = []; let bytes = 0;
          for await (const chunk of response.body) {
            bytes += chunk.length;
            if (bytes > a.bytes) throw new Error(t('voice.sizeMismatch'));
            chunks.push(chunk); progress = t('voice.downloadProgress', { name: a.name, percent: Math.round(bytes / a.bytes * 100) });
          }
          const buffer = Buffer.concat(chunks);
          if (!valid(buffer)) throw new Error(t('voice.checksumFailed'));
          await fs.writeFile(destination + '.tmp', buffer);
          await fs.rename(destination + '.tmp', destination);
          downloaded = true; break;
        } catch (e) { error = e.message; }
      }
      if (!downloaded) throw new Error(error);
    }
    ready = true; error = ''; progress = t('voice.ready');
  } catch (e) { error = e.message; }
  finally { preparing = false; }
}
const voiceError = (key, status, values) => Object.assign(new Error(t(key, values)), {status});

export function validateAudio(buffer) {
  if (buffer.length < rules.minWavBytes || buffer.length > rules.maxWavBytes || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE' || buffer.toString('ascii', 12, 16) !== 'fmt ' || buffer.readUInt32LE(16) !== 16 || buffer.readUInt16LE(20) !== 1 || buffer.readUInt16LE(22) !== rules.channels || buffer.readUInt32LE(24) !== rules.sampleRate || buffer.readUInt16LE(34) !== rules.bitsPerSample || buffer.toString('ascii', 36, 40) !== 'data' || buffer.readUInt32LE(40) !== buffer.length - rules.wavHeaderBytes || (buffer.length - rules.wavHeaderBytes) % rules.bytesPerSample) throw voiceError('voice.badRecording', 400, {minutes:rules.maxSeconds / 60});
}
export async function transcribeVoice(buffer) {
  validateAudio(buffer);
  if (!(await voiceStatus()).ready) throw voiceError('voice.notPrepared', 503);
  if (busy) throw voiceError('voice.busy', 409);
  busy = true;
  try {
    return await new Promise((resolve, reject) => {
      const child = fork(path.join(here, "voice-worker.mjs"), [directory], { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      let settled = false;
      const finish = (err, text) => { if (settled) return; settled = true; clearTimeout(timer); child.kill('SIGKILL'); err ? reject(err) : resolve(text); };
      const timer = setTimeout(() => finish(voiceError('voice.timeout', 504)), rules.transcribeTimeoutMs);
      child.on('error', e => finish(e));
      child.on('exit', (code, signal) => finish(new Error(t('voice.crashed') + ` (${code ?? '-'}/${signal ?? '-'})`)));
      child.stderr.setEncoding('utf8').on('data', chunk => {
        for (const line of chunk.split('\n')) if (line.trim()) console.error('[voice-worker] ' + line.trim());
      });
      child.on('message', message => message.error ? finish(new Error(message.error)) : finish(null, message.text));
      child.send(buffer.toString('base64'));
    });
  } finally { busy = false; }
}
