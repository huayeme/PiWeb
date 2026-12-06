import { t } from '../../shared/i18n.js';
import { PiToast } from '../core/toast.js';
import { PiUI } from '../core/ui-common.js';
import { PiVoiceRules } from './voice-rules.js';

export const PiVoiceInput = (() => {
  const rules=PiVoiceRules;
  function create({input, request:chatFetch, session, browser = globalThis, toast = PiToast}) {
    const { document, navigator, MediaRecorder, AudioContext, OfflineAudioContext } = browser;
    const $ = selector => document.querySelector(selector);

    const voiceBtn = $('#voice');
    voiceBtn.setAttribute('aria-label',t('chat.voice'));
    let voiceCapture = null, voiceWorking = false;
    // The composer only ever holds the user's own text; progress and results go through global notices.
    const progress = text => toast.show(text, { id: 'voice', duration: 0 });
    const settle = () => toast.hide('voice');
    const notice = (text, level = 'notice') => { settle(); toast.show(text, { level }); };
    const appendTranscript = text => {
      const draft = input.value, end = draft.length;
      const separator = end && !draft.endsWith('\n') ? '\n' : '';
      const atEnd = input.selectionStart === end && input.selectionEnd === end;
      input.setRangeText(separator + text, end, end, atEnd ? 'end' : 'preserve');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    function cancelVoice() {
      const capture = voiceCapture;
      if (!capture) return;
      capture.cancelled = true;
      if (capture.recorder.state === 'recording') capture.recorder.stop();
      capture.stream.getTracks().forEach(track => track.stop());
    }
    async function encodeVoice(blob) {
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(await blob.arrayBuffer());
        if (audio.duration > rules.maxSeconds+rules.decodeAllowanceSeconds) throw new Error(t('voice.tooLong'));
        const offline = new OfflineAudioContext(rules.channels, Math.ceil(audio.duration * rules.sampleRate), rules.sampleRate);
        const source = offline.createBufferSource(); source.buffer = audio; source.connect(offline.destination); source.start();
        const samples = (await offline.startRendering()).getChannelData(0);
        const wav = new ArrayBuffer(rules.wavHeaderBytes + samples.length * rules.bytesPerSample), view = new DataView(wav);
        const string = (offset, text) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
        string(0, 'RIFF'); view.setUint32(4, wav.byteLength - 8, true); string(8, 'WAVE'); string(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, rules.channels, true); view.setUint32(24, rules.sampleRate, true); view.setUint32(28, rules.bytesPerSecond, true); view.setUint16(32, rules.channels*rules.bytesPerSample, true); view.setUint16(34, rules.bitsPerSample, true); string(36, 'data'); view.setUint32(40, samples.length * rules.bytesPerSample, true);
        samples.forEach((sample, i) => view.setInt16(rules.wavHeaderBytes + i * rules.bytesPerSample, Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767), true));
        return wav;
      } finally { await context.close(); }
    }
    voiceBtn.onclick = async () => {
      if (session.archived()) return;
      if (voiceCapture) { voiceCapture.recorder.stop(); return; }
      if (voiceWorking) return;
      voiceWorking = true;
      try {
        if (!navigator.mediaDevices?.getUserMedia || !MediaRecorder) throw new Error(t('voice.needSecureContext'));
        let status = await (await chatFetch('/api/voice', { signal: AbortSignal.timeout(rules.statusTimeoutMs) })).json();
        if (!status.ready) {
          const description = status.bytes
            ? t('voice.prepareBody', { size: t('voice.approxSize', { mb: Math.round(status.bytes / 1000000) }) })
            : t('voice.prepareBodyWithoutSize');
          if (!status.preparing && !(await PiUI.confirm(t('voice.prepareTitle'), description, t('voice.prepareOk')))) return;
          if (!status.preparing) await chatFetch('/api/voice', { method: 'POST', signal: AbortSignal.timeout(rules.statusTimeoutMs) });
          do {
            progress(status.progress || t('voice.preparing'));
            await new Promise(resolve => setTimeout(resolve, 1000));
            const response = await chatFetch('/api/voice', { signal: AbortSignal.timeout(rules.statusTimeoutMs) }); status = await response.json();
            if (!response.ok) throw new Error(status.error || t('voice.statusFailed'));
          } while (status.preparing);
          if (!status.ready) throw new Error(status.error || t('voice.prepareFailed'));
        }
        settle();
        const recordingSession = session.id();
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
        catch (error) { throw new Error(rules.errorText(error)); }
        if (session.archived() || recordingSession !== session.id() || document.hidden) { stream.getTracks().forEach(t => t.stop()); return; }
        let recorder;
        try { recorder = new MediaRecorder(stream); } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }
        const capture = { recorder, stream, cancelled: false }; voiceCapture = capture;
        const chunks = [];
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = () => { capture.cancelled = true; stream.getTracks().forEach(t => t.stop()); voiceCapture = null; voiceBtn.classList.remove('on'); notice(t('voice.recordFailed'), 'error'); };
        const timer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, rules.recordingMs);
        recorder.onstop = async () => {
          clearTimeout(timer); stream.getTracks().forEach(t => t.stop()); voiceCapture = null; voiceBtn.classList.remove('on'); voiceBtn.setAttribute('aria-label', t('chat.voice'));
          if (capture.cancelled) { settle(); return; }
          voiceWorking = true; progress(t('voice.transcribing'));
          try {
            const wav = await encodeVoice(new Blob(chunks, { type: recorder.mimeType }));
            const response = await chatFetch('/api/voice/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout(125000) });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || t('voice.transcribeFailed'));
            if (session.archived() || recordingSession !== session.id()) { notice(t('voice.sessionChanged')); return; }
            if (!result.text) { notice(t('voice.emptyTranscript')); return; }
            appendTranscript(result.text);
            settle();
          } catch (e) { notice(e.message, 'error'); }
          finally { voiceWorking = false; }
        };
        try { recorder.start(); } catch (e) { clearTimeout(timer); stream.getTracks().forEach(t => t.stop()); voiceCapture = null; throw e; } voiceBtn.classList.add('on'); voiceBtn.setAttribute('aria-label', t('voice.stopRecording')); settle();
      } catch (e) { notice(rules.errorText(e), 'error'); }
      finally { voiceWorking = false; }
    };
    document.addEventListener('keydown', event => { if (event.key === 'Escape') cancelVoice(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancelVoice(); });
    browser.addEventListener('pagehide', cancelVoice);

    return {cancel:cancelVoice};
  }
  return {create};
})();
