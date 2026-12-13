import { fork } from 'node:child_process';
import { t } from '../../core/i18n.mjs';

const workerFile = new URL('./voice-worker.mjs', import.meta.url);
const crashed = () => new Error(t('voice.crashed'));

/**
 * @typedef {object} VoiceWorkerRequest
 * @property {(text:string) => void} resolve
 * @property {(error:Error) => void} reject
 * @property {(percent:number) => void} onProgress
 * @property {NodeJS.Timeout} timer
 * @property {() => void} detachAbort
 */

/**
 * @typedef {object} VoiceWorkerSlot
 * @property {import('node:child_process').ChildProcess} child
 * @property {VoiceWorkerRequest|null} [request]
 * @property {NodeJS.Timeout} [idle]
 */

export function createVoiceWorker(directory, {
  launch = () => fork(workerFile, [directory], {
    execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced',
  }),
  idleMs = 10 * 60_000,
  deadlineMs = 6 * 60_000,
  log = console.error,
} = {}) {
  /** @type {VoiceWorkerSlot|null|undefined} */
  let worker;

  function retire(slot, error, kill = true) {
    if (worker !== slot) return;
    worker = null;
    clearTimeout(slot.idle);
    const request = slot.request;
    clearTimeout(request?.timer);
    request?.detachAbort();
    if (kill) slot.child.kill(process.platform === 'win32' ? undefined : 'SIGKILL');
    request?.reject(error);
  }

  function start() {
    const child = launch();
    /** @type {VoiceWorkerSlot} */
    const slot = worker = { child };
    child.stderr?.setEncoding('utf8').on('data', chunk => log('[voice-worker]', chunk.trimEnd()));
    child.on('error', error => {
      if (worker !== slot) return;
      log('[voice-worker]', error.message);
      retire(slot, crashed());
    });
    child.once('exit', () => retire(slot, crashed(), false));
    child.on('message', message => {
      const request = worker === slot && slot.request;
      if (!request) return;
      const response = message && typeof message === 'object' ? message : {};
      const percent = 'percent' in response ? response.percent : undefined;
      if (typeof percent === 'number' && Number.isInteger(percent) && percent >= 0 && percent < 100) {
        request.onProgress(percent);
        return;
      }
      const text = 'text' in response ? response.text : undefined;
      if (typeof text !== 'string') {
        if ('error' in response && response.error) log('[voice-worker]', response.error);
        retire(slot, new Error(t('voice.transcribeFailed')));
        return;
      }
      clearTimeout(request.timer);
      request.detachAbort();
      slot.request = null;
      slot.idle = setTimeout(() => retire(slot), idleMs).unref();
      request.resolve(text);
    });
    return slot;
  }

  /** @param {Buffer} audio @param {(percent:number)=>void} [onProgress] @param {AbortSignal} [signal] */
  function recognize(audio, onProgress = () => {}, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const slot = worker ?? start();
    if (slot.request) return Promise.reject(new Error(t('voice.busy')));
    clearTimeout(slot.idle);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => retire(slot, new Error(t('voice.timeout'))), deadlineMs).unref();
      const abort = () => retire(slot, signal.reason);
      const detachAbort = () => signal?.removeEventListener('abort', abort);
      slot.request = { resolve, reject, onProgress, timer, detachAbort };
      signal?.addEventListener('abort', abort, {once:true});
      try {
        slot.child.send(audio, error => {
          if (error && slot.request?.timer === timer) retire(slot, crashed());
        });
      } catch { retire(slot, crashed()); }
    });
  }
  recognize.close = () => {
    if (worker) retire(worker, crashed());
  };
  recognize.running = () => worker !== null && worker !== undefined;
  return recognize;
}
