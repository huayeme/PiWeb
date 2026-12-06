import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {startScheduler} from '../agent/extensions/schedule/index.js';
import {createScheduler} from '../agent/extensions/schedule/scheduler.js';

const temp = async t => {
  const directory = await mkdtemp(join(tmpdir(), 'piweb-schedule-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  return directory;
};

test('the extension and web startup share one scheduler', async t => {
  const directory = await temp(t);
  const worker = startScheduler(directory);
  t.after(() => worker.stop());
  assert.equal(startScheduler(), worker);
});

test('after restart the worker picks up due schedules without a chat or external model', {timeout:5000}, async t => {
  const directory = await temp(t);
  const at = 10_000;
  const before = createScheduler({directory, now:() => at - 1, execute:() => assert.fail('worker not started')});
  const task = before.create({kind:'once', at:new Date(at).toISOString(), name:'fixture', instruction:'fake task'},
    {sessionId:'owner',cwd:directory});
  const completion = Promise.withResolvers();
  const worker = createScheduler({directory, now:() => at, interval:5,
    execute:async task => ({text:task.instruction,sessionId:'fake-run'}), onRun:completion.resolve});
  const keepAlive = setTimeout(() => completion.reject(new Error('worker did not run')), 4000);
  t.after(() => { clearTimeout(keepAlive); worker.stop(); });
  worker.start();
  const run = await completion.promise;
  assert.equal(run.taskId, task.id);
  assert.equal(run.status, 'success');
  assert.equal(run.sessionId, 'fake-run');
  assert.equal(worker.list('owner').tasks[0].completed, true);
});
