import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PiVoiceRules as rules, voiceJobId } from '../shared/voice-rules.js';
import { createIndependentRequestHandler } from '../routes/independent-routes.mjs';
import { createVoiceJobs } from '../features/voice/voice-jobs.mjs';
import { createVoiceSettings } from '../features/voice/voice-settings.mjs';
import { t } from '../shared/i18n.js';

async function listen(ctx, voice) {
  const json = (res, body, status = 200) => res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(body));
  const handle = await createIndependentRequestHandler({json, health:{
    load: async module => module === 'voice' ? voice : {},
    record() {}, stub:() => ({}), pick:(_module, ns, name) => ns[name],
  }});
  const site = {getUser:req => ({id:req.headers['x-test-owner'] ?? 'owner'}), watchSession() {}};
  const server = http.createServer((req, res) => {
    handle(req, res, new URL(req.url, 'http://localhost'), site)
      .catch(error => json(res, {error:error.message}, error.status || 500));
  }).listen(0, '127.0.0.1');
  ctx.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  return server.address().port;
}

function send(port, bytes, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({hostname:'127.0.0.1', port, path:'/api/voice/transcribe', method:'POST', headers}, async res => {
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      resolve([res.statusCode, JSON.parse(Buffer.concat(chunks))]);
    });
    req.on('error', reject);
    const payload = Buffer.alloc(bytes);
    req.write(payload.subarray(0, bytes - 1));
    req.end(payload.subarray(bytes - 1));
  });
}

test('online voice sends multipart audio and scopes reused model credentials to their origin', async ctx => {
  const directory = await mkdtemp(join(tmpdir(), 'piweb-voice-settings-'));
  ctx.after(() => rm(directory, {recursive:true, force:true}));
  const received = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({url:req.url, authorization:req.headers.authorization, body:Buffer.concat(chunks).toString()});
    if (req.url === '/redirect') return res.writeHead(307, {Location:'/other'}).end();
    res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({text:'Transcribed'}));
  }).listen(0, '127.0.0.1');
  ctx.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const settings = createVoiceSettings({file:join(directory, 'voice.json'), getModelRuntime:async () => ({
    async getAvailable() { return [{provider:'fixture', id:'chat', api:'openai-completions', baseUrl:origin + '/v1'}]; },
    async getAuth() { return {auth:{apiKey:'fixture-key'}}; },
  })});
  const input = {mode:'online', seconds:600, model:'transcriber', account:'fixture/chat', revision:settings.read().revision};
  await assert.rejects(settings.save({...input, endpoint:'http://localhost:' + server.address().port}), {status:400});
  await settings.save({...input, endpoint:origin + '/transcribe'});
  assert.equal(await settings.recognize(settings.read(), Buffer.from('fixture audio'), AbortSignal.timeout(5000)), 'Transcribed');
  assert.equal(received[0].authorization, 'Bearer fixture-key');
  assert.match(received[0].body, /name="file"; filename="recording.wav"/);
  assert.match(received[0].body, /transcriber/);
  assert.match(received[0].body, /fixture audio/);
  await settings.save({...input, revision:settings.read().revision, endpoint:origin + '/redirect'});
  await assert.rejects(settings.recognize(settings.read(), Buffer.from('fixture audio'), AbortSignal.timeout(5000)));
  assert.deepEqual(received.map(item => item.url), ['/transcribe', '/redirect']);
  assert.equal(settings.view().key, undefined);
});

test('ten-minute upload is accepted asynchronously; overflow returns JSON before creating a job', {timeout:10000}, async ctx => {
  const received = [];
  const id = '12345678-1234-1234-1234-123456789abc';
  const port = await listen(ctx, {startVoiceJob(owner, audio) {
    assert.equal(owner, 'owner');
    received.push(audio.length);
    return {jobId:id};
  }});
  const limit = rules.maxWavBytes;
  assert.deepEqual(await send(port, limit, {'Content-Length':limit}), [202, {jobId:id}]);
  const tooLong = [413, {error:t('voice.tooLong', {minutes:10})}];
  assert.deepEqual(await send(port, limit + 1, {'Content-Length':limit + 1}), tooLong);
  assert.deepEqual(await send(port, limit + 1, {'Transfer-Encoding':'chunked'}), tooLong);
  assert.deepEqual(received, [limit]);
});

test('recognition pushes progress, restricts streams to the owner and replays the result on reconnect', {timeout:10000}, async ctx => {
  const finished = Promise.withResolvers(), recognizing = Promise.withResolvers();
  const jobs = createVoiceJobs({ validate() {}, recognize(_audio, report) { recognizing.resolve(report); return finished.promise; } });
  const port = await listen(ctx, {startVoiceJob:jobs.start, watchVoiceJob:jobs.watch});
  const [status, accepted] = await send(port, 100, {'Content-Length':100});
  assert.equal(status, 202);
  assert.match(accepted.jobId, voiceJobId);
  const report = await recognizing.promise;
  assert.equal(jobs.busy, true);
  const url = `http://127.0.0.1:${port}/api/voice/jobs/${accepted.jobId}`;
  const foreign = await fetch(url, {headers:{'x-test-owner':'other'}});
  assert.equal(foreign.status, 404);
  await foreign.text();
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/event-stream\b/);
  assert.equal(res.headers.get('x-accel-buffering'), 'no');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  async function nextState() {
    while (!pending.includes('\n\n')) {
      const part = await reader.read();
      assert.equal(part.done, false, pending);
      pending += part.value;
    }
    const end = pending.indexOf('\n\n');
    const frame = pending.slice(0, end);
    pending = pending.slice(end + 2);
    return JSON.parse(frame.slice('data: '.length));
  }
  assert.deepEqual(await nextState(), {phase:'preparing'});
  report(35);
  assert.deepEqual(await nextState(), {phase:'running', percent:35});
  await reader.cancel();
  finished.resolve('Transcription result');
  const replay = await fetch(url);
  assert.equal(replay.status, 200);
  assert.equal(await replay.text(), 'data: {"phase":"succeeded","text":"Transcription result"}\n\n');
  assert.equal(jobs.busy, false);
});

test('voice recognition queues another owner and rejects only when the queue is full', async ctx => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const started = [];
  const jobs = createVoiceJobs({
    maxQueued: 1, validate() {},
    recognize(audio) { started.push(audio[0]); return audio[0] === 1 ? first.promise : second.promise; },
  });
  const a = jobs.start('a', Buffer.from([1]));
  const b = jobs.start('b', Buffer.from([2]));
  assert.deepEqual(jobs.watch('b', b.jobId, () => {}).state, {phase:'queued'});
  assert.equal(jobs.watch('a', b.jobId, () => {}), null);
  assert.throws(() => jobs.start('c', Buffer.from([3])), {status:409, message:t('voice.queueFull')});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [1]);
  first.resolve('one');
  const finished = Promise.withResolvers();
  jobs.watch('b', b.jobId, state => { if (state.phase === 'succeeded') finished.resolve(state); });
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  assert.deepEqual(jobs.watch('a', a.jobId, () => {}).state, {phase:'succeeded',text:'one'});
  assert.deepEqual(started, [1,2]);
  assert.equal(jobs.busy, true);
  second.resolve('two');
  assert.deepEqual(await finished.promise, {phase:'succeeded',text:'two'});
  assert.equal(jobs.busy, false);
});
