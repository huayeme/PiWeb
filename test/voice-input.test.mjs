import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = name => readFileSync(new URL(`../public/chat/${name}.js`, import.meta.url), 'utf8');

async function recording(draft) {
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
  const started = Promise.withResolvers(), transcript = Promise.withResolvers();
  const notices = [];
  const browser = {
    document:{querySelector:() => button, addEventListener() {}},
    navigator:{mediaDevices:{getUserMedia:async () => ({getTracks:() => []})}},
    MediaRecorder:class { start() {} stop() { stopped = this.onstop(); } },
    AudioContext:class { async decodeAudioData() { return {duration:1}; } async close() {} },
    OfflineAudioContext:class {
      createBufferSource() { return {connect() {}, start() {}}; }
      async startRendering() { return {getChannelData:() => new Float32Array(1)}; }
    },
    PiToast:{show:text => notices.push(text), hide() {}},
    t:key => key, Blob, Event, AbortSignal, setTimeout, clearTimeout, addEventListener() {},
  };
  browser.PiI18n = {t:browser.t};
  browser.window = browser;
  runInNewContext(source('voice-rules'), browser);
  runInNewContext(source('voice-input'), browser);
  browser.window.PiVoiceInput.create({input, session:{id:() => sessionId, archived:() => false}, request:async url => {
    if (url === '/api/voice') return {json:async () => ({ready:true})};
    assert.equal(url, '/api/voice/transcribe');
    started.resolve(true);
    return {ok:true, json:() => transcript.promise};
  }});
  await button.onclick();
  await button.onclick();
  assert.equal(await Promise.race([started.promise, stopped]), true, notices.at(-1));
  return {input, notices, changeSession:() => { sessionId = 'another-session'; }, async finish(text) {
    transcript.resolve({text});
    await stopped;
    return inputEvents;
  }};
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
  assert.ok(voice.notices.includes('voice.sessionChanged'));
});
