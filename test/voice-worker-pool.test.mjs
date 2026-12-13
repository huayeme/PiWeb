import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createVoiceWorker } from '../features/voice/worker-pool.mjs';
import { t } from '../shared/i18n.js';

function fixture() {
  const workers = [];
  const recognize = createVoiceWorker('/unused', {
    launch() {
      const worker = Object.assign(new EventEmitter(), {
        audio: [], killed:0,
        send(audio, callback) { this.audio.push(audio); callback(); },
        kill() { this.killed++; },
      });
      workers.push(worker);
      return worker;
    },
  });
  return {recognize, workers};
}

test('the worker is reused and unloaded after ten idle minutes, not while recognizing', async ctx => {
  ctx.mock.timers.enable({apis:['setTimeout']});
  const {recognize, workers} = fixture();
  const audio = Buffer.from('fixture');
  const progress = [];
  const first = recognize(audio, percent => progress.push(percent));
  workers[0].emit('message', {percent:20});
  workers[0].emit('message', {text:'first'});
  assert.equal(await first, 'first');
  assert.deepEqual(progress, [20]);
  ctx.mock.timers.tick(599999);
  assert.equal(workers[0].killed, 0);
  const second = recognize(audio);
  ctx.mock.timers.tick(1);
  assert.equal(workers[0].killed, 0);
  assert.deepEqual(workers[0].audio, [audio, audio]);
  workers[0].emit('message', {text:'second'});
  assert.equal(await second, 'second');
  ctx.mock.timers.tick(600000);
  assert.equal(workers[0].killed, 1);
});

test('a timed-out or crashed worker cannot deliver a late result or poison the next job', async ctx => {
  ctx.mock.timers.enable({apis:['setTimeout']});
  const {recognize, workers} = fixture();
  const audio = Buffer.from('fixture');
  const expired = recognize(audio);
  ctx.mock.timers.tick(360000);
  await assert.rejects(expired, {message:t('voice.timeout')});
  assert.equal(workers[0].killed, 1);
  const failed = recognize(audio);
  workers[0].emit('message', {text:'too late'});
  workers[1].emit('exit', 1);
  await assert.rejects(failed, {message:t('voice.crashed')});
  const result = recognize(audio);
  workers[2].emit('message', {text:'ok'});
  assert.equal(await result, 'ok');
});

test('cancelling recognition retires only its worker and ignores late messages', async ctx => {
  const {recognize, workers} = fixture();
  ctx.after(() => recognize.close());
  const audio = Buffer.from('fixture');
  const controller = new AbortController();
  const first = recognize(audio, () => {}, controller.signal);
  controller.abort(new Error('cancelled by caller'));
  await assert.rejects(first, {message:'cancelled by caller'});
  assert.equal(workers[0].killed, 1);
  const second = recognize(audio);
  workers[0].emit('message', {text:'stale'});
  workers[1].emit('message', {text:'current'});
  assert.equal(await second, 'current');
});
