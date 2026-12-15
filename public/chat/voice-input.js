import { readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiVoiceRules as rules, voiceJobId } from '../../shared/voice-rules.js';

class VoiceRequestError extends Error {}
const requestError = key => new VoiceRequestError(t(key));

async function voiceJson(request, url, options, fallback) {
  let response;
  try { response = await request(url, options); }
  catch (error) { throw requestError(error.name === 'TimeoutError' ? 'voice.timeout' : fallback); }
  if (response.status === 413) throw requestError('voice.uploadTooLarge');
  if (response.status === 408 || response.status === 504) throw requestError('voice.timeout');
  let data;
  try { data = await readApiJson(response); }
  catch { throw requestError('voice.unavailable'); }
  if (!response.ok) {
    if (response.status === 409) throw new VoiceRequestError(data.error || t('voice.busy'));
    if (response.status === 400 && url === '/api/voice/transcribe') throw new VoiceRequestError(data.error || t('voice.transcribeFailed'));
    throw requestError(response.status === 503 ? 'voice.unavailable' : fallback);
  }
  return data;
}

const clockLabel = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export const PiVoiceInput = {
  create({input, request, session, browser = globalThis, ui = PiUI}) {
    const { document, navigator, MediaRecorder, AudioContext, OfflineAudioContext } = browser;
    const voiceBtn = /** @type {HTMLButtonElement} */ (document.querySelector('#voice'));
    voiceBtn.setAttribute('aria-label', t('chat.voice'));
    voiceBtn.setAttribute('aria-haspopup', 'dialog');
    const labelVoiceButton = (key = 'chat.voice') => {
      const label = t(key);
      voiceBtn.setAttribute('title', label);
      voiceBtn.setAttribute('aria-label', label);
    };
    let active = null, view = null;
    const retained = new Map();

    /** @param {string} text @param {{hint?:string, action?:()=>void, actionText?:string, timer?:boolean}} [options] */
    function show(text, {hint = '', action, actionText, timer = false} = {}) {
      if (!view) {
        const panel = ui.components.modal({title:t('voice.dialogTitle'), className:'voice-dialog', sheet:false, footer:true, onClose:dismiss});
        const detail = ui.element('p', 'voice-detail');
        const note = ui.element('p', 'set-desc');
        const button = ui.components.button('', {kind:'primary', touch:true});
        const discard = ui.components.button(t('voice.discardRecording'), {kind:'danger', touch:true, onClick:cancel});
        panel.body.append(detail, note);
        panel.foot.append(discard, button);
        view = {panel, detail, note, button, discard};
      }
      const {panel, detail, note, button, discard} = view;
      const focused = document.activeElement === button;
      detail.setAttribute('aria-live', timer ? 'off' : 'polite');
      panel.dialog.dataset.recording = String(timer);
      detail.textContent = text;
      note.textContent = hint;
      note.hidden = !hint;
      button.textContent = actionText || '';
      button.onclick = action || null;
      discard.hidden = !active?.readyForRetry;
      panel.foot.hidden = !action;
      if (!panel.dialog.open) panel.open();
      else if (!action && focused) panel.heading.focus({preventScroll:true});
    }

    function current(job) {
      if (active !== job) return false;
      if (job.sessionId === session.id() && !session.archived()) return true;
      cancel();
      return false;
    }

    function appendTranscript(text) {
      const draft = input.value, end = draft.length;
      const separator = end && !draft.endsWith('\n') ? '\n' : '';
      const atEnd = input.selectionStart === end && input.selectionEnd === end;
      input.setRangeText(separator + text, end, end, atEnd ? 'end' : 'preserve');
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }

    function releaseCapture(job) {
      browser.clearInterval(job.timer);
      job.stream?.getTracks().forEach(track => track.stop());
      job.stream = null;
      if (!active || active === job) voiceBtn.classList.remove('on');
    }

    function stopJob(job) {
      if (!job) return;
      if (job.remoteId) {
        void request(`/api/voice/jobs/${encodeURIComponent(job.remoteId)}/cancel`, {method:'POST'}).catch(() => {});
        job.remoteId = null;
      }
      job.resolveConsent?.(false);
      job.controller.abort();
      if (job.recorder?.state === 'recording') job.recorder.stop();
      releaseCapture(job);
    }

    function closeView() {
      if (view) {
        view.button.onclick = null;
        view.panel.dialog.close();
      }
    }

    function cancel() {
      const job = active;
      active = null;
      retained.delete(job?.sessionId ?? session.id());
      labelVoiceButton();
      stopJob(job);
      closeView();
    }

    function dismiss() {
      if (active?.readyForRetry) closeView();
      else if (active?.blob || active?.wav) switchSession(session.id());
      else cancel();
    }

    function switchSession(nextSessionId) {
      const job = active;
      active = null;
      if (job && (job.capturePending || job.blob || job.wav)) {
        job.detached = true;
        job.readyForRetry = !!(job.blob || job.wav);
        retained.set(job.sessionId, job);
      }
      stopJob(job);
      closeView();
      labelVoiceButton(retained.has(nextSessionId) ? 'voice.recordingRetained' : 'chat.voice');
    }

    function clear() {
      cancel();
      retained.clear();
    }

    function releaseOnSend() {
      const id = session.id();
      const recording = (active ?? retained.get(id))?.recording;
      return () => {
        if (!recording) return;
        if (active?.recording === recording) cancel();
        else if (retained.get(id)?.recording === recording) retained.delete(id);
      };
    }

    const timeout = (job, ms) => {
      const deadline = AbortSignal.timeout(ms);
      return AbortSignal.any ? AbortSignal.any([job.controller.signal, deadline]) : deadline;
    };

    async function encodeVoice(blob, seconds) {
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(await blob.arrayBuffer());
        const length = Math.min(seconds * rules.sampleRate, Math.ceil(audio.duration * rules.sampleRate));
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

    const transcribing = job => job.limitReached
      ? t('voice.limitReached', {minutes:job.seconds / 60}) : t('voice.transcribing');

    function watchRecognition(job) {
      const signal = job.controller.signal;
      return new Promise((resolve, reject) => {
        const source = new browser.EventSource(`/api/voice/jobs/${job.remoteId}`);
        let timer, settled = false;
        const finish = (error, state) => {
          if (settled) return;
          settled = true;
          browser.clearTimeout(timer);
          source.close();
          signal.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve(state);
        };
        const abort = () => finish(signal.reason);
        const touch = () => {
          browser.clearTimeout(timer);
          timer = browser.setTimeout(() => finish(requestError('voice.unavailable')), 45_000);
        };
        source.addEventListener('heartbeat', touch);
        source.onmessage = ({data}) => {
          if (!current(job)) return;
          touch();
          let state;
          try { state = JSON.parse(data); } catch {}
          if (state?.phase === 'queued') show(t('voice.queued'));
          else if (state?.phase === 'preparing') show(t('voice.loadingModel'));
          else if (state?.phase === 'running' && Number.isInteger(state.percent) && state.percent >= 0 && state.percent < 100) {
            show(state.percent ? t('voice.recognitionProgress', {percent:state.percent}) : t('voice.transcribing'));
          } else if ((state?.phase === 'succeeded' && typeof state.text === 'string') ||
                     (state?.phase === 'failed' && typeof state.error === 'string')) finish(null, state);
          else finish(requestError('voice.unavailable'));
        };
        source.onerror = () => {
          if (!current(job)) return;
          if (source.readyState === browser.EventSource.CLOSED) {
            job.remoteId = null;
            finish(requestError('voice.unavailable'));
          } else show(t('voice.reconnecting'));
        };
        signal.addEventListener('abort', abort, {once:true});
        if (signal.aborted) abort();
        else touch();
      });
    }

    async function recognize(job) {
      if (!current(job)) return;
      job.readyForRetry = false;
      try {
        if (!job.remoteId) {
          job.wav ??= await encodeVoice(job.blob, job.seconds);
          job.blob = null;
          if (!current(job)) return;
          show(t('voice.uploading'));
          const accepted = await voiceJson(request, '/api/voice/transcribe', {
            method:'POST', headers:{'Content-Type':'audio/wav', ...(job.revision ? {'x-voice-revision':job.revision} : {})},
            body:job.wav, signal:job.controller.signal,
          }, 'voice.transcribeFailed');
          if (!current(job)) return;
          if (typeof accepted.jobId !== 'string' || !voiceJobId.test(accepted.jobId)) throw requestError('voice.unavailable');
          job.remoteId = accepted.jobId;
        }
        show(t('voice.loadingModel'));
        const result = await watchRecognition(job);
        job.remoteId = null;
        if (!current(job)) return;
        if (result.phase === 'failed') throw new VoiceRequestError(result.error);
        job.readyForRetry = true;
        labelVoiceButton('voice.recordingRetained');
        if (!result.text) showRetained(job, t('voice.emptyTranscript'));
        else {
          const original = input.value;
          if (job.recognizedDraft === original && original.endsWith(job.recognizedText)) {
            input.setRangeText(result.text, original.length - job.recognizedText.length, original.length, 'end');
            input.dispatchEvent(new Event('input', {bubbles:true}));
          } else appendTranscript(result.text);
          job.recognizedText = result.text;
          job.recognizedDraft = input.value;
          view.panel.dialog.close();
        }
      } catch (error) {
        if (!current(job)) return;
        const text = error instanceof VoiceRequestError ? error.message : t('voice.recordFailed');
        job.readyForRetry = !!(job.wav || job.blob);
        if (job.readyForRetry) {
          labelVoiceButton('voice.recordingRetained');
          showRetained(job, text);
        }
        else show(text);
      }
    }

    function showRetained(job, title = t('voice.recordingRetained')) {
      if (!current(job)) return;
      show(title, {hint:job.destination ? t('voice.destination', {origin:job.destination}) : t('voice.retryReady'),
        actionText:t('voice.retry'), action:() => retryRecording(job)});
    }

    async function retryRecording(job) {
      if (!job.revision || job.remoteId) return recognize(job);
      show(t('voice.starting'));
      try {
        const status = await voiceJson(request, '/api/voice', {signal:timeout(job, rules.statusTimeoutMs)}, 'voice.statusFailed');
        if (!current(job)) return;
        if (status.revision === job.revision) return recognize(job);
        const destination = status.destination || '';
        show(t('voice.settingsChanged'), {
          hint:destination ? t('voice.destination', {origin:destination}) : t('voice.retryReady'),
          actionText:t('voice.transcribeSaved'), action:() => {
            job.revision = status.revision;
            job.destination = destination;
            return recognize(job);
          },
        });
      } catch (error) {
        if (current(job)) showRetained(job, error.message);
      }
    }

    async function prepare(job) {
      const readStatus = () => voiceJson(request, '/api/voice', {signal:timeout(job, rules.statusTimeoutMs)}, 'voice.statusFailed');
      let status = await readStatus();
      if (!current(job)) return false;
      if (status.mode === 'online' && !status.ready && status.error) throw new VoiceRequestError(status.error);
      const applySettings = () => {
        job.seconds = Number.isInteger(status?.seconds) ? status.seconds : rules.maxSeconds;
        job.destination = status?.destination || '';
        job.revision = status?.revision;
        return true;
      };
      if (status?.ready) return applySettings();
      if (!status?.preparing) {
        const description = status?.bytes
          ? t('voice.prepareBody', {size:t('voice.approxSize', {mb:Math.round(status.bytes / 1000000)})})
          : t('voice.prepareBodyWithoutSize');
        const allowed = await new Promise(resolve => {
          job.resolveConsent = resolve;
          show(description, {actionText:t('voice.prepareOk'), action:() => {
            job.resolveConsent = null;
            show(t('voice.preparing'));
            resolve(true);
          }});
        });
        if (!allowed || !current(job)) return false;
        status = await voiceJson(request, '/api/voice', {method:'POST', signal:timeout(job, rules.statusTimeoutMs)}, 'voice.prepareFailed');
      }
      while (current(job) && status?.preparing) {
        show(status.progress || t('voice.preparing'));
        await new Promise(resolve => browser.setTimeout(resolve, 1000));
        if (!current(job)) return false;
        status = await readStatus();
      }
      if (!current(job)) return false;
      if (!status?.ready) throw requestError('voice.prepareFailed');
      return applySettings();
    }

    function startCapture(job) {
      const {recorder} = job, chunks = [];
      job.capturePending = true;
      recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => {
        job.capturePending = false;
        if (job.detached && retained.get(job.sessionId) === job) retained.delete(job.sessionId);
        if (!current(job)) return;
        recorder.onstop = null;
        releaseCapture(job);
        chunks.length = 0;
        show(t('voice.recordFailed'));
      };
      recorder.onstop = () => {
        job.capturePending = false;
        if (!job.detached && !current(job)) return;
        releaseCapture(job);
        job.blob = new Blob(chunks, {type:recorder.mimeType});
        chunks.length = 0;
        if (job.detached) {
          job.readyForRetry = job.blob.size > 0;
          if (!job.readyForRetry && retained.get(job.sessionId) === job) retained.delete(job.sessionId);
          return;
        }
        if (job.heldInBackground) {
          job.readyForRetry = true;
          show(t('voice.backgroundSaved', {duration:clockLabel(job.elapsed)}), {
            hint:job.destination ? t('voice.destination', {origin:job.destination}) : '',
            actionText:t('voice.transcribeSaved'), action:() => recognize(job),
          });
          return;
        }
        return recognize(job);
      };
      recorder.start();
      voiceBtn.classList.add('on');
      const started = browser.performance.now();
      const stop = () => {
        if (!current(job) || recorder.state !== 'recording') return;
        browser.clearInterval(job.timer);
        show(transcribing(job));
        recorder.stop();
      };
      const tick = () => {
        if (!current(job)) return;
        const elapsed = job.elapsed = Math.min(job.seconds, Math.floor((browser.performance.now() - started) / 1000));
        const remaining = job.seconds - elapsed;
        if (remaining <= 0) {
          job.limitReached = true;
          stop();
          return;
        }
        const warning = remaining <= rules.warningSeconds ? t('voice.remaining', {seconds:remaining}) : '';
        const destination = job.destination ? t('voice.destination', {origin:job.destination}) : '';
        show(t('voice.elapsed', {elapsed:clockLabel(elapsed), limit:clockLabel(job.seconds)}),
          {hint:[warning, destination].filter(Boolean).join(' · '), actionText:t('voice.stopRecording'), action:stop, timer:true});
      };
      tick();
      job.timer = browser.setInterval(tick, 1000);
    }

    voiceBtn.onclick = async () => {
      if (session.archived()) return;
      if (!active && retained.has(session.id())) {
        const saved = retained.get(session.id());
        if (!saved.readyForRetry) return;
        retained.delete(session.id());
        active = {...saved, controller:new AbortController(), detached:false, recorder:null};
      }
      if (active?.readyForRetry) { showRetained(active); return; }
      if (active) return;
      /** @type {{sessionId:string, recording:symbol, controller:AbortController, stream?:MediaStream, recorder?:MediaRecorder, seconds?:number, destination?:string, revision?:string, readyForRetry?:boolean, heldInBackground?:boolean, elapsed?:number}} */
      const job = active = {sessionId:session.id(), recording:Symbol(), controller:new AbortController()};
      show(t('voice.starting'));
      try {
        if (!navigator.mediaDevices?.getUserMedia || !MediaRecorder) throw requestError('voice.needSecureContext');
        if (!(await prepare(job))) return;
        show(t('voice.waitingForMicrophone'), {hint:job.destination ? t('voice.destination', {origin:job.destination}) : ''});
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia({audio:true}); }
        catch (error) { throw new VoiceRequestError(rules.errorText(error, 'voice.notStarted')); }
        if (!current(job) || document.hidden) {
          stream.getTracks().forEach(track => track.stop());
          if (active === job) cancel();
          return;
        }
        job.stream = stream;
        job.recorder = new MediaRecorder(stream);
        startCapture(job);
      } catch (error) {
        if (!current(job)) return;
        releaseCapture(job);
        show(error instanceof VoiceRequestError ? error.message : t('voice.recordFailed'));
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden || active?.recorder?.state !== 'recording') return;
      active.heldInBackground = true;
      active.recorder.stop();
    });
    browser.addEventListener('pagehide', clear);
    return {cancel, switchSession, clear, releaseOnSend};
  },
};
