import assert from 'node:assert/strict';
import test from 'node:test';
import {createChatTasks} from '../features/chat/chat-tasks.mjs';
import {createSessionActions} from '../features/chat/session-actions.mjs';
import {t} from '../shared/i18n.js';

function fixture(compact) {
  const events = [];
  const publish = (_record, event) => events.push(event);
  const tasks = createChatTasks({publish});
  const record = tasks.attach({session:{sessionId:'s1', isIdle:true, compact, abort:() => assert.fail('unexpected agent abort')}});
  const assertSelected = selected => assert.equal(selected, record);
  const actions = createSessionActions({tasks, assertCurrent:assertSelected, assertSelected, sendFor:publish, archived:async () => false});
  return {record, tasks, events, compact:instructions => actions.compact(record, record.session.sessionId, instructions)};
}

test('manual compaction has a stop target and rejects another run while Pi compacts', async () => {
  const entering = Promise.withResolvers();
  const startNative = Promise.withResolvers();
  let cancelled = false;
  const instance = fixture(async instructions => {
    assert.equal(instructions, 'Keep named decisions');
    entering.resolve();
    await startNative.promise;
    instance.record.session.abortCompaction = () => { cancelled = true; };
    instance.tasks.agentEvent(instance.record, {type:'compaction_start', reason:'manual'});
    if (cancelled) throw new Error('Compaction cancelled');
  });
  const {tasks, record, events} = instance;
  const compaction = instance.compact(' Keep named decisions ');
  await entering.promise;
  const [{runId}] = events;
  assert.equal(record.runId, runId);
  assert.ok(runId);
  assert.equal(record.canSteer, false);
  assert.throws(() => tasks.beginPrompt(record), {code:'TASK_BUSY'});
  await tasks.stop(record);
  startNative.resolve();
  await assert.rejects(compaction, {status:409, message:t('session.compactionCancelled')});
  assert.equal(cancelled, true);
  assert.equal(record.runId, null);
  assert.deepEqual(events.map(event => event.kind), ['streaming','streaming','done','reset']);
});

test('manual compaction preserves an existing generation and releases its lock after a Pi failure', async () => {
  let calls = 0;
  const instance = fixture(() => { calls++; throw new Error('fixture provider failed'); });
  const {tasks, record, events} = instance;
  const prompt = tasks.beginPrompt(record);
  const id = record.runId;
  await assert.rejects(instance.compact(), {status:409, code:'TASK_BUSY'});
  assert.equal(record.runId, id);
  assert.equal(calls, 0);
  prompt();
  await assert.rejects(instance.compact(), /fixture provider failed/);
  assert.equal(calls, 1);
  assert.equal(tasks.busy(record), false);
  assert.equal(events.at(-1).kind, 'reset');
});
