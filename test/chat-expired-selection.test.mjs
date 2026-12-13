import assert from 'node:assert/strict';
import test from 'node:test';
import {createPanelBindings} from '../features/chat/panel-bindings.mjs';
import {createPanelRequests} from '../features/chat/panel-requests.mjs';

const cwd = '/workspace';
const tab = 'tab';

function fixture({beforeOpen = async _id => {}} = {}) {
  const record = sessionId => ({session:{sessionId, sessionManager:{getCwd:() => cwd}}});
  const old = record('old'), latest = record('latest');
  const available = new Map([['old', old], ['latest', latest]]);
  const isCurrent = record => available.get(record.session.sessionId) === record;
  const selection = {current:null, idle:null};
  const panels = createPanelBindings({
    findSession:id => available.get(id), isCurrent, now:Date.now,
    selected:() => selection.current, idleSelection:() => selection.idle,
  });
  panels.bind(tab, old);
  let preparing = false, allowed = true;
  const requests = createPanelRequests({
    pool:{
      beginRequest() {}, finishRequest() {}, isCurrent, canUse:isCurrent, isPreparing:() => preparing,
      ready:async () => true, evictOverflow:() => [],
    },
    panels, selection,
    directory:{
      allows:workspace => workspace === cwd && allowed,
      async open(id) {
        await beforeOpen(id);
        return available.get(id) ?? null;
      },
      latest:async () => latest,
      save() {},
    },
    getCurrentCwd:() => cwd, onReady() {}, sendFor() {}, onRecoveryError:assert.fail,
  });
  available.delete('old');
  return {
    requests,
    post:() => requests.runRequest({method:'POST', panel:tab, requested:'old', cwd, switchView:true}, assert.fail),
    get:(requested = undefined) => requests.runRequest({method:'GET', panel:tab, requested, cwd}, requests.bindRequestPanel),
    selected:async () => (await requests.readPanelSelection(tab)).sessionId,
    boundSession:() => requests.currentSessionId(tab),
    setPreparing(value) { preparing = value; },
    setAllowed(value) { allowed = value; },
  };
}

test('an expired panel selection rejects the original write and lets a later untargeted read recover', async () => {
  const f = fixture();
  assert.equal(await f.selected(), 'old');
  assert.equal(await f.post(), false);
  assert.equal(await f.selected(), null);
  assert.equal(await f.get('old'), false);
  assert.equal(await f.selected(), null);
  assert.equal(await f.get(), true);
  assert.equal(await f.selected(), 'latest');
});

test('an untargeted read replaces an expired selection only within a permitted workspace', async () => {
  const f = fixture();
  f.setPreparing(true);
  assert.equal(await f.get(), false);
  assert.equal(await f.selected(), 'old');
  f.setPreparing(false);
  f.setAllowed(false);
  assert.equal(await f.get(), false);
  assert.equal(await f.selected(), 'old');
  f.setAllowed(true);
  assert.equal(await f.get(), true);
  assert.equal(await f.selected(), 'latest');
});

test('a read cannot clear the binding under a pending panel change', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let opens = 0;
  const f = fixture({async beforeOpen(id) {
    if (id === 'old' && ++opens === 1) {
      started.resolve();
      await release.promise;
    }
  }});
  const change = f.post();
  await started.promise;
  assert.equal(await f.get(), false);
  assert.equal(f.boundSession(), 'old');
  release.resolve();
  assert.equal(await change, false);
  assert.equal(await f.selected(), null);
});
