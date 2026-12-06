import { t } from '../../shared/i18n.js';
import { PiToast } from '../core/toast.js';
import { PiUI } from '../core/ui-common.js';
import { PiVoiceRules as rules } from './voice-rules.js';

class VoiceRequestError extends Error {}
const requestError = key => new VoiceRequestError(t(key));

async function voiceJson(request, url, options, fallback) {
  let response;
  try { response = await request(url, options); }
  catch (error) { throw requestError(error.name === 'TimeoutError' ? 'voice.timeout' : fallback); }
  if (response.status === 413) throw requestError('voice.uploadTooLarge');
  if (response.status === 408 || response.status === 504) throw requestError('voice.timeout');
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw requestError('voice.unavailable');
  if (!response.ok) {
    if (response.status === 409) throw requestError('voice.busy');
    if (response.status === 400 && url === '/api/voice/transcribe') {
      throw new VoiceRequestError(t('voice.badRecording', {minutes:rules.maxSeconds / 60}));
    }
    throw requestError(response.status === 503 ? 'voice.unavailable' : fallback);
  }
  try { return await response.json(); }
  catch { throw requestError('voice.unavailable'); }
}

const clockLabel = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export const PiVoiceInput = {
  create({input, request, session, browser = globalThis, toast = PiToast}) {
    const { document, navigator, MediaRecorder, AudioContext, OfflineAudioContext } = browser;
    const $ = selector => document.querySelector(selector);
    const voiceBtn = $('#voice'), statusRow = $('#voiceStatus'), detail = $('#voiceDetail'), retryBtn = $('#retryVoice');
    voiceBtn.setAttribute('aria-label', t('chat.voice'));
    let capture = null, working = false, pending = null, revision = 0;

    function showStatus(text = '', retry = false) {
      detail.textContent = text;
      retryBtn.hidden = !retry;
      statusRow.hidden = !text;
    }
    const progress = text => toast.show(text, {id:'voice', duration:0});
    const settle = () => toast.hide('voice');
    const notice = (text, level = 'notice') => { settle(); toast.show(text, {level}); };
    const current = job => job.revision === revision && job.sessionId === session.id() && !session.archived();

    function appendTranscript(text) {
      const draft = input.value, end = draft.length;
      const separator = end && !draft.endsWith('\n') ? '\n' : '';
      const atEnd = input.selectionStart === end && input.selectionEnd === end;
      input.setRangeText(separator + text, end, end, atEnd ? 'end' : 'preserve');
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }

    function releaseCapture(job) {
      browser.clearInterval(job.timer);
      job.stream.getTracks().forEach(track => track.stop());
      if (capture === job) capture = null;
      voiceBtn.classList.remove('on');
      voiceBtn.setAttribute('aria-label', t('chat.voice'));
    }

    function cancelCapture() {
      if (!capture) return;
      const job = capture;
      job.cancelled = true;
      releaseCapture(job);
      if (job.recorder.state === 'recording') job.recorder.stop();
      settle();
      showStatus();
    }

    function cancel() {
      revision++;
      pending = null;
      cancelCapture();
      settle();
      showStatus();
    }

    async function encodeVoice(blob) {
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(await blob.arrayBuffer());
        // A delayed recorder stop can add a tail. Render only the samples the server accepts.
        const length = Math.min(rules.maxSamples, Math.ceil(audio.duration * rules.sampleRate));
        const offline = new OfflineAudioContext(rules.channels, length, rules.sampleRate);
        const source = offline.createBufferSource(); source.buffer = audio; source.connect(offline.destination); source.start();
        const samples = (await offline.startRendering()).getChannelData(0);
        const wav = new ArrayBuffer(rules.wavHeaderBytes + samples.length * rules.bytesPerSample), view = new DataView(wav);
        const string = (offset, text) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
        string(0, 'RIFF'); view.setUint32(4, wav.byteLength - 8, true); string(8, 'WAVE'); string(12, 'fmt '); view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); view.setUint16(22, rules.channels, true); view.setUint32(24, rules.sampleRate, true);
        view.setUint32(28, rules.bytesPerSecond, true); view.setUint16(32, rules.channels * rules.bytesPerSample, true);
        view.setUint16(34, rules.bitsPerSample, true); string(36, 'data'); view.setUint32(40, samples.length * rules.bytesPerSample, true);
        samples.forEach((sample, i) => view.setInt16(rules.wavHeaderBytes + i * rules.bytesPerSample, Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767), true));
        return wav;
      } finally { await context.close(); }
    }

    async function recognize(job) {
      working = true;
      showStatus(job.limitReached ? t('voice.limitReached', {minutes:rules.maxSeconds / 60}) : t('voice.transcribing'));
      try {
        job.wav ??= await encodeVoice(job.blob);
        job.blob = null;
        if (!current(job)) return;
        const result = await voiceJson(request, '/api/voice/transcribe', {
          method:'POST', headers:{'Content-Type':'audio/wav'}, body:job.wav,
          signal:AbortSignal.timeout(rules.transcribeTimeoutMs + 5000),
        }, 'voice.transcribeFailed');
        if (!current(job)) return;
        if (typeof result?.text !== 'string') throw requestError('voice.unavailable');
        pending = null;
        showStatus();
        if (!result.text) notice(t('voice.emptyTranscript'));
        else appendTranscript(result.text);
      } catch (error) {
        if (!current(job)) return;
        notice(error instanceof VoiceRequestError ? error.message : t('voice.recordFailed'), 'error');
        pending = job.wav ? job : null;
        showStatus(pending ? t('voice.retryReady') : '', Boolean(pending));
      } finally {
        if (!current(job) && job.revision === revision) {
          pending = null;
          showStatus();
          notice(t('voice.sessionChanged'));
        }
        working = false;
      }
    }

    retryBtn.onclick = () => {
      if (!working && !capture && pending && current(pending)) return recognize(pending);
    };

    async function prepare(job) {
      const readStatus = () => voiceJson(request, '/api/voice', {signal:AbortSignal.timeout(rules.statusTimeoutMs)}, 'voice.statusFailed');
      let status = await readStatus();
      if (!current(job)) return false;
      if (status?.ready) return true;
      const description = status?.bytes
        ? t('voice.prepareBody', {size:t('voice.approxSize', {mb:Math.round(status.bytes / 1000000)})})
        : t('voice.prepareBodyWithoutSize');
      if (!status?.preparing) {
        if (!(await PiUI.confirm(t('voice.prepareTitle'), description, t('voice.prepareOk'))) || !current(job)) return false;
        status = await voiceJson(request, '/api/voice', {method:'POST', signal:AbortSignal.timeout(rules.statusTimeoutMs)}, 'voice.prepareFailed');
      }
      while (current(job) && status?.preparing) {
        progress(status.progress || t('voice.preparing'));
        await new Promise(resolve => browser.setTimeout(resolve, 1000));
        if (!current(job)) return false;
        status = await readStatus();
      }
      if (!current(job)) return false;
      if (!status?.ready) throw requestError('voice.prepareFailed');
      return true;
    }

    function startCapture(job) {
      const {recorder} = job, chunks = [];
      recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => {
        if (job.cancelled) return;
        job.cancelled = true;
        releaseCapture(job);
        showStatus();
        notice(t('voice.recordFailed'), 'error');
      };
      recorder.onstop = () => {
        if (job.cancelled) return;
        releaseCapture(job);
        if (!current(job)) { showStatus(); return; }
        job.blob = new Blob(chunks, {type:recorder.mimeType});
        return recognize(job);
      };
      recorder.start();
      pending = null;
      capture = job;
      voiceBtn.classList.add('on');
      voiceBtn.setAttribute('aria-label', t('voice.stopRecording'));
      const started = browser.performance.now();
      const tick = () => {
        const elapsed = Math.min(rules.maxSeconds, Math.floor((browser.performance.now() - started) / 1000));
        const remaining = rules.maxSeconds - elapsed;
        if (remaining <= 0 && recorder.state === 'recording') {
          job.limitReached = true;
          browser.clearInterval(job.timer);
          showStatus(t('voice.limitReached', {minutes:rules.maxSeconds / 60}));
          recorder.stop();
          return;
        }
        if (remaining > 0 && remaining <= rules.warningSeconds && !job.warned && recorder.state === 'recording') {
          job.warned = true;
          notice(t('voice.remaining', {seconds:remaining}));
        }
        showStatus(t('voice.elapsed', {elapsed:clockLabel(elapsed), limit:clockLabel(rules.maxSeconds)}));
      };
      tick();
      job.timer = browser.setInterval(tick, 1000);
    }

    voiceBtn.onclick = async () => {
      if (session.archived()) return;
      if (capture) { if (capture.recorder.state === 'recording') capture.recorder.stop(); return; }
      if (working) return;
      working = true;
      const job = {revision, sessionId:session.id()};
      try {
        if (!navigator.mediaDevices?.getUserMedia || !MediaRecorder) throw requestError('voice.needSecureContext');
        if (!(await prepare(job))) return;
        try { job.stream = await navigator.mediaDevices.getUserMedia({audio:true}); }
        catch (error) { throw new VoiceRequestError(rules.errorText(error, 'voice.notStarted')); }
        if (!current(job) || document.hidden) { job.stream.getTracks().forEach(track => track.stop()); return; }
        job.recorder = new MediaRecorder(job.stream);
        startCapture(job);
      } catch (error) {
        if (job.stream) releaseCapture(job);
        if (current(job)) notice(error instanceof VoiceRequestError ? error.message : t('voice.recordFailed'), 'error');
      } finally { working = false; settle(); }
    };
    document.addEventListener('keydown', event => { if (event.key === 'Escape') cancelCapture(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancelCapture(); });
    browser.addEventListener('pagehide', cancel);
    return {cancel};
  },
};
