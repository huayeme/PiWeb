import test from 'node:test';
import assert from 'node:assert/strict';
import { PiVoiceInput } from '../public/chat/voice-input.js';
import { t } from '../shared/i18n.js';
import { PiVoiceRules as rules } from '../shared/voice-rules.js';
import { validateAudio } from '../features/voice/voice.mjs';

async function recording(draft, {duration = 1, autoStop = true} = {}) {
  const input = new EventTarget();
  Object.assign(input, {
    value:draft, selectionStart:draft.length, selectionEnd:draft.length,
    setRangeText(text, start, end, mode) {
      assert.equal(start, this.value.length);
      assert.equal(end, start);
      this.value += text;
      if (mode === 'end') this.selectionStart = this.selectionEnd = this.value.length;
      else assert.equal(mode, 'preserve');
    },
  });
  let inputEvents = 0, sessionId = 'recording-session', stopped;
  input.addEventListener('input', () => inputEvents++);
  const button = {setAttribute() {}, classList:{add() {}, remove() {}}};
  const detail = {setAttribute() {}}, hint = {}, action = {}, discard = {};
  const dialog = {open:false, dataset:{}, close() { this.open = false; }};
  const foot = {append(...nodes) { assert.deepEqual(nodes, [discard, action]); }};
  const panel = {dialog, foot, heading:{focus() {}}, body:{append() {}}, open() { dialog.open = true; }};
  let onClose;
  const ui = {
    element:() => ui.nodes.shift(), nodes:[detail, hint],
    components:{button:(_label, options) => options.onClick ? Object.assign(discard, {onclick:options.onClick}) : action,
      modal(options) { onClose = options.onClose; return panel; }},
  };
  const transcript = Promise.withResolvers(), started = Promise.withResolvers();
  const id = '12345678-1234-1234-1234-123456789abc';
  const accepted = () => Response.json({jobId:id}, {status:202});
  const uploads = [], signals = [], sources = [], timers = new Set();
  const connected = Promise.withResolvers();
  let tick, time = 0, microphoneRequests = 0, trackStops = 0;
  const document = new EventTarget();
  Object.assign(document, {querySelector(selector) { assert.equal(selector, '#voice'); return button; }, hidden:false});
  const browser = {
    document,
    navigator:{mediaDevices:{getUserMedia:async () => { microphoneRequests++; return {getTracks:() => [{stop() { trackStops++; }}]}; }}},
    MediaRecorder:class {
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable({data:new Blob(['recording'])});
        stopped = this.onstop?.();
      }
    },
    AudioContext:class { async decodeAudioData() { return {duration}; } async close() {} },
    OfflineAudioContext:class {
      constructor(_channels, length) { this.length = length; }
      createBufferSource() { return {connect() {}, start() {}}; }
      async startRendering() { return {getChannelData:() => new Float32Array(this.length)}; }
    },
    EventSource:class extends EventTarget {
      static CLOSED = 2;
      constructor(url) {
        super();
        assert.equal(url, '/api/voice/jobs/' + id);
        this.readyState = 1;
        sources.push(this);
        connected.resolve(this);
        if (uploads.length > 1) queueMicrotask(() => this.push({phase:'succeeded', text:'Successful retry'}));
      }
      push(state) { this.onmessage({data:JSON.stringify(state)}); }
      close() { this.readyState = 2; }
    },
    setTimeout(callback) { timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
    performance:{now:() => time},
    setInterval(callback) { tick = callback; return 1; },
    clearInterval() { tick = null; },
    addEventListener() {},
  };
  const controls = PiVoiceInput.create({browser, ui, input, session:{id:() => sessionId, archived:() => false}, request:async (url, options) => {
    if (url === '/api/voice') return Response.json({ready:true});
    assert.equal(url, '/api/voice/transcribe');
    uploads.push(options.body);
    signals.push(options.signal);
    started.resolve(true);
    return uploads.length === 1 ? transcript.promise : accepted();
  }});
  await button.onclick();
  async function waitForRequest() {
    assert.equal(await Promise.race([started.promise, stopped]), true, detail.textContent);
  }
  if (autoStop) {
    action.onclick();
    await waitForRequest();
  }
  return {
    input, uploads, signals, sources, detail, hint, action, discard, foot, dialog, waitForRequest, cancel:controls.cancel,
    releaseOnSend:controls.releaseOnSend,
    close:() => onClose(), microphoneRequests:() => microphoneRequests, trackStops:() => trackStops,
    elapse(seconds) { time = seconds * 1000; tick?.(); },
    background() { document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); document.hidden = false; },
    changeSession(next = 'another-session') { controls.switchSession(next); sessionId = next; },
    open:() => button.onclick(),
    async respond(response) { transcript.resolve(response); await stopped; return inputEvents; },
    async accept() { transcript.resolve(accepted()); return connected.promise; },
    async finished() { await stopped; return inputEvents; },
    async finish(text) { (await this.accept()).push({phase:'succeeded', text}); return this.finished(); },
    expireConnection() { for (const timer of [...timers]) timer(); },
  };
}

test('voice appends to the latest draft without replacing selected text', async () => {
  const voice = await recording('Original draft');
  voice.input.value += ', more text while waiting';
  voice.input.selectionStart = 0;
  voice.input.selectionEnd = 4;
  assert.equal(await voice.finish('Dictated text'), 1);
  assert.equal(voice.input.value, 'Original draft, more text while waiting\nDictated text');
  assert.deepEqual([voice.input.selectionStart, voice.input.selectionEnd], [0, 4]);
});

test('a recording is available for retry until the send is confirmed', async () => {
  const voice = await recording('');
  await voice.finish('Transcribed text');
  const confirmSend = voice.releaseOnSend();
  await voice.open();
  assert.equal(voice.action.textContent, t('voice.retry'));
  assert.equal(voice.microphoneRequests(), 1);
  confirmSend();
  await voice.open();
  assert.equal(voice.microphoneRequests(), 2);
  voice.cancel();
});

for (const draft of ['', 'Draft\n']) {
  test(`voice appends without an extra newline to ${JSON.stringify(draft)}`, async () => {
    const voice = await recording(draft);
    assert.equal(await voice.finish('Dictated text'), 1);
    assert.equal(voice.input.value, draft + 'Dictated text');
    assert.equal(voice.input.selectionStart, voice.input.value.length);
  });
}

test('voice leaves the draft alone if the user switches conversations', async () => {
  const voice = await recording('Draft');
  const source = await voice.accept();
  voice.changeSession();
  source.push({phase:'succeeded', text:'Dictated text'});
  assert.equal(await voice.finished(), 0);
  assert.equal(voice.input.value, 'Draft');
  assert.equal(voice.dialog.open, false);
});


test('recording shows a countdown, stops at ten minutes and trims a delayed stop to a valid WAV', async () => {
  const voice = await recording('', {autoStop:false, duration:rules.maxSeconds + 3});
  assert.match(voice.detail.textContent, /0:00 \/ 10:00/);
  assert.equal(voice.dialog.open, true);
  assert.equal(voice.action.textContent, t('voice.stopRecording'));
  voice.elapse(570);
  assert.equal(voice.hint.textContent, t('voice.remaining', {seconds:30}));
  voice.elapse(571);
  assert.equal(voice.hint.textContent, t('voice.remaining', {seconds:29}));
  voice.elapse(600);
  assert.equal(voice.detail.textContent, t('voice.limitReached', {minutes:10}));
  await voice.waitForRequest();
  assert.equal(voice.uploads[0].byteLength, rules.maxWavBytes);
  assert.doesNotThrow(() => validateAudio(Buffer.from(voice.uploads[0])));
  await voice.finish('Successful transcription');
  assert.equal(voice.dialog.open, false);
});

for (const [status, key] of [[413,'voice.uploadTooLarge'], [504,'voice.timeout'], [502,'voice.unavailable'], [200,'voice.unavailable']]) {
  test(`an HTML response (${status}) shows a local message and preserves audio for retry`, async () => {
    const voice = await recording('Draft');
    await voice.respond(new Response('<!doctype html><title>Proxy error</title>', {status, headers:{'Content-Type':'text/html'}}));
    assert.equal(voice.dialog.open, true);
    assert.equal(voice.detail.textContent, t(key));
    assert.equal(voice.hint.textContent, t('voice.retryReady'));
    assert.equal(voice.action.textContent, t('voice.retry'));
    assert.equal(voice.foot.hidden, false);
    assert.equal(voice.input.value, 'Draft');
    await voice.action.onclick?.();
    assert.equal(voice.uploads.length, 2);
    assert.equal(voice.uploads[0], voice.uploads[1]);
    assert.equal(voice.microphoneRequests(), 1);
    assert.equal(voice.input.value, 'Draft\nSuccessful retry');
    assert.equal(voice.dialog.open, false);
  });
}

test('a malformed JSON response does not expose a parser error', async () => {
  const voice = await recording('');
  await voice.respond(new Response('<html>', {headers:{'Content-Type':'application/json'}}));
  assert.equal(voice.detail.textContent, t('voice.unavailable'));
  assert.equal(voice.action.textContent, t('voice.retry'));
  assert.equal(voice.dialog.open, true);
  voice.cancel();
  voice.changeSession();
  await voice.action.onclick?.();
  assert.equal(voice.dialog.open, false);
  assert.equal(voice.uploads.length, 1);
});

test('closing the retry dialog keeps the recording until it is explicitly discarded', async () => {
  const voice = await recording('');
  await voice.respond(new Response('', {status:502}));
  voice.close();
  assert.equal(voice.dialog.open, false);
  await voice.open();
  assert.equal(voice.microphoneRequests(), 1);
  assert.equal(voice.action.textContent, t('voice.retry'));
  assert.equal(voice.discard.hidden, false);
  await voice.action.onclick();
  assert.equal(voice.uploads[0], voice.uploads[1]);
  await voice.open();
  voice.discard.onclick();
  await voice.open();
  assert.equal(voice.microphoneRequests(), 2);
  voice.cancel();
});

test('closing the popup during recording stops the microphone without uploading', async () => {
  const voice = await recording('', {autoStop:false});
  voice.close();
  assert.equal(voice.trackStops(), 1);
  assert.equal(voice.dialog.open, false);
  assert.equal(voice.uploads.length, 0);
});

test('hiding the tab stops the microphone and waits for explicit recognition of retained audio', async () => {
  const voice = await recording('', {autoStop:false});
  voice.background();
  assert.equal(voice.trackStops(), 1);
  assert.equal(voice.uploads.length, 0);
  assert.equal(voice.action.textContent, t('voice.transcribeSaved'));
  const recognition = voice.action.onclick();
  (await voice.accept()).push({phase:'succeeded', text:'Retained recording'});
  await recognition;
  assert.equal(voice.uploads.length, 1);
  assert.equal(voice.input.value, 'Retained recording');
});

test('switching sessions keeps the unfinished recording with the original draft', async () => {
  const voice = await recording('Original input', {autoStop:false});
  voice.changeSession();
  assert.equal(voice.dialog.open, false);
  assert.equal(voice.trackStops(), 1);
  assert.equal(voice.uploads.length, 0);
  voice.changeSession('recording-session');
  await voice.open();
  assert.equal(voice.action.textContent, t('voice.retry'));
  const recognition = voice.action.onclick();
  (await voice.accept()).push({phase:'succeeded', text:'Retained audio'});
  await recognition;
  assert.equal(voice.input.value, 'Original input\nRetained audio');
  assert.equal(voice.microphoneRequests(), 1);
});

test('closing the popup during recognition ignores a late reply and retries the same recording', async () => {
  const voice = await recording('Draft');
  const source = await voice.accept();
  voice.close();
  assert.ok(voice.signals[0].aborted);
  assert.equal(source.readyState, 2);
  source.push({phase:'succeeded', text:'Do not insert'});
  assert.equal(await voice.finished(), 0);
  assert.equal(voice.input.value, 'Draft');
  assert.equal(voice.dialog.open, false);
  await voice.open();
  assert.equal(voice.action.textContent, t('voice.retry'));
  await voice.action.onclick();
  assert.equal(voice.uploads.length, 2);
  assert.equal(voice.uploads[1], voice.uploads[0]);
  assert.equal(voice.microphoneRequests(), 1);
  assert.equal(voice.input.value, 'Draft\nSuccessful retry');
});


test('background progress appears in the popup and a reconnect uses the same upload', async () => {
  const voice = await recording('');
  const source = await voice.accept();
  source.push({phase:'preparing'});
  assert.equal(voice.detail.textContent, t('voice.loadingModel'));
  source.push({phase:'running', percent:35});
  assert.equal(voice.detail.textContent, t('voice.recognitionProgress', {percent:35}));
  source.readyState = 0;
  source.onerror();
  assert.equal(voice.detail.textContent, t('voice.reconnecting'));
  voice.expireConnection();
  await voice.finished();
  assert.equal(voice.action.textContent, t('voice.retry'));
  const retry = voice.action.onclick();
  assert.equal(voice.sources.length, 2);
  assert.equal(voice.uploads.length, 1);
  voice.sources.at(-1).push({phase:'succeeded', text:'Resumed transcription'});
  await retry;
  assert.equal(voice.input.value, 'Resumed transcription');
});
