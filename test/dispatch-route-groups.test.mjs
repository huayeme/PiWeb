import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchRouteGroups } from '../routes/dispatch-route-groups.mjs';

const unavailable = module => Object.assign(new Error(`${module} unavailable`), { code: 'MODULE_UNAVAILABLE', module });
const dispatch = (groups, id) => dispatchRouteGroups(groups, { id }, {}, {}, () => {});

test('overlapping requests keep their route failures separate', async () => {
  const firstFailure = unavailable('independentRoutes');
  const secondFailure = unavailable('globalRoutes');
  const paused = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const groups = [
    ['independentRoutes', ({ id }) => {
      if (id === 'first') throw firstFailure;
      return false;
    }],
    ['globalRoutes', async ({ id }) => {
      if (id === 'second') throw secondFailure;
      if (id === 'first') { paused.resolve(); await resume.promise; }
      return false;
    }],
  ];

  const first = dispatch(groups, 'first');
  await paused.promise;
  try {
    assert.deepEqual(await dispatch(groups, 'second'), { handled: false, failure: secondFailure });
    assert.deepEqual(await dispatch(groups, 'unknown'), { handled: false, failure: null });
  } finally {
    resume.resolve();
  }
  assert.deepEqual(await first, { handled: false, failure: firstFailure });
});

test('route groups fall through on an unavailable module but not other errors', async () => {
  const unavailableError = unavailable('independentRoutes');
  const failure = new Error('handler failed');
  const groups = [
    ['independentRoutes', () => { throw unavailableError; }],
    ['globalRoutes', ({ id }) => { if (id === 'failed') throw failure; }],
    ['unused', () => assert.fail('a handled request must stop dispatch')],
  ];
  assert.deepEqual(await dispatch(groups, 'handled'), { handled: true });
  await assert.rejects(dispatch(groups, 'failed'), error => error === failure);
});
