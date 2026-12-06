import test from 'node:test';
import assert from 'node:assert/strict';
import { PiVoiceInput } from '../public/chat/voice-input.js';
import { t } from '../shared/i18n.js';
import { PiVoiceRules as rules } from '../public/chat/voice-rules.js';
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
  const detail = {}, retry = {}, row = {};
  const nodes = {'#voice':button, '#voiceStatus':row, '#voiceDetail':detail, '#retryVoice':retry};
  const transcript = Promise.withResolvers(), started = Promise.withResolvers();
  const notices = [], uploads = [];
  let tick, time = 0, microphoneRequests = 0;
  const browser = {
    document:{querySelector:selector => nodes[selector], addEventListener() {}},
    navigator:{mediaDevices:{getUserMedia:async () => { microphoneRequests++; return {getTracks:() => []}; }}},
    MediaRecorder:class {
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; stopped = this.onstop(); }
    },
    AudioContext:class { async decodeAudioData() { return {duration}; } async close() {} },
    OfflineAudioContext:class {
      constructor(_channels, length) { this.length = length; }
      createBufferSource() { return {connect() {}, start() {}}; }
      async startRendering() { return {getChannelData:() => new Float32Array(this.length)}; }
    },
    performance:{now:() => time},
    setInterval(callback) { tick = callback; return 1; },
    clearInterval() { tick = null; },
    addEventListener() {},
  };
  const toast = {show:text => notices.push(text), hide() {}};
  const controls = PiVoiceInput.create({browser, toast, input, session:{id:() => sessionId, archived:() => false}, request:async (url, options) => {
    if (url === '/api/voice') return Response.json({ready:true});
    assert.equal(url, '/api/voice/transcribe');
    uploads.push(options.body);
    started.resolve(true);
    return uploads.length === 1 ? transcript.promise : Response.json({text:'重试成功'});
  }});
  await button.onclick();
  async function waitForRequest() {
    assert.equal(await Promise.race([started.promise, stopped]), true, notices.at(-1));
  }
  if (autoStop) {
    await button.onclick();
    await waitForRequest();
  }
  return {
    input, notices, uploads, detail, retry, row, waitForRequest, cancel:controls.cancel,
    microphoneRequests:() => microphoneRequests,
    elapse(seconds) { time = seconds * 1000; tick?.(); },
    changeSession() { sessionId = 'another-session'; },
    async respond(response) { transcript.resolve(response); await stopped; return inputEvents; },
    async finish(text) { return this.respond(Response.json({text})); },
  };
}

test('voice appends to the latest draft without replacing selected text', async () => {
  const voice = await recording('原有草稿');
  voice.input.value += '，等待时补打的字';
  voice.input.selectionStart = 0;
  voice.input.selectionEnd = 4;
  assert.equal(await voice.finish('语音文字'), 1);
  assert.equal(voice.input.value, '原有草稿，等待时补打的字\n语音文字');
  assert.deepEqual([voice.input.selectionStart, voice.input.selectionEnd], [0, 4]);
});

for (const draft of ['', '草稿\n']) {
  test(`voice appends without an extra newline to ${JSON.stringify(draft)}`, async () => {
    const voice = await recording(draft);
    assert.equal(await voice.finish('语音文字'), 1);
    assert.equal(voice.input.value, draft + '语音文字');
    assert.equal(voice.input.selectionStart, voice.input.value.length);
  });
}

test('voice leaves the draft alone if the user switches conversations', async () => {
  const voice = await recording('草稿');
  voice.changeSession();
  assert.equal(await voice.finish('语音文字'), 0);
  assert.equal(voice.input.value, '草稿');
  assert.ok(voice.notices.includes(t('voice.sessionChanged')));
});


test('recording warns once, stops at five minutes and trims a delayed stop to a valid WAV', async () => {
  const voice = await recording('', {autoStop:false, duration:rules.maxSeconds + 3});
  assert.match(voice.detail.textContent, /0:00 \/ 5:00/);
  voice.elapse(270);
  voice.elapse(271);
  assert.deepEqual(voice.notices, [t('voice.remaining', {seconds:30})]);
  voice.elapse(300);
  assert.equal(voice.detail.textContent, t('voice.limitReached', {minutes:5}));
  await voice.waitForRequest();
  assert.equal(voice.uploads[0].byteLength, 9600044);
  assert.doesNotThrow(() => validateAudio(Buffer.from(voice.uploads[0])));
  await voice.finish('识别成功');
  assert.equal(voice.row.hidden, true);
});

for (const [status, key] of [[413,'voice.uploadTooLarge'], [504,'voice.timeout'], [502,'voice.unavailable'], [200,'voice.unavailable']]) {
  test(`an HTML response (${status}) shows a local message and preserves audio for retry`, async () => {
    const voice = await recording('草稿');
    await voice.respond(new Response('<!doctype html><title>Proxy error</title>', {status, headers:{'Content-Type':'text/html'}}));
    assert.deepEqual(voice.notices, [t(key)]);
    assert.equal(voice.retry.hidden, false);
    assert.equal(voice.input.value, '草稿');
    await voice.retry.onclick();
    assert.equal(voice.uploads.length, 2);
    assert.equal(voice.uploads[0], voice.uploads[1]);
    assert.equal(voice.microphoneRequests(), 1);
    assert.equal(voice.input.value, '草稿\n重试成功');
    assert.equal(voice.retry.hidden, true);
  });
}

test('a malformed JSON response does not expose a parser error', async () => {
  const voice = await recording('');
  await voice.respond(new Response('<html>', {headers:{'Content-Type':'application/json'}}));
  assert.deepEqual(voice.notices, [t('voice.unavailable')]);
  assert.equal(voice.retry.hidden, false);
  voice.cancel();
  voice.changeSession();
  await voice.retry.onclick();
  assert.equal(voice.retry.hidden, true);
  assert.equal(voice.uploads.length, 1);
});
