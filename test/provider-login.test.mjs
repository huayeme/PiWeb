import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createProviderAuthService } from '../features/auth/provider-auth.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-provider-login-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const events = [];
  let loginStarted;
  const modelRuntime = {
    getProvider: id => ({ id, auth: { oauth: {} } }),
    listCredentials: async () => [],
    getProviders: () => [],
    async login(provider, _kind, callbacks) {
      const finish = Promise.withResolvers();
      loginStarted.resolve({ provider, ...callbacks, finish });
      await finish.promise;
    },
  };
  const handlers = createProviderAuthService({
    agentDir: path.join(dir, 'agent'),
    configDir: path.join(dir, 'config'),
    modelsFile: path.join(dir, 'agent', 'models.json'),
    ModelRuntime: { create: async () => modelRuntime },
    getSessionRegistry: () => ({
      listStatus: () => [],
      hasBusySessions: () => false,
      clearCommandCaches() {},
      rebuildSession: async () => {},
    }),
    deviceId: () => 'fixture',
    send: ({ event }) => { if (event) events.push(event); },
    broadcast: () => {},
    readJson: async body => body,
    json: (res, data, status = 200) => Object.assign(res, { data, status }),
  });

  async function begin(provider) {
    const response = {};
    loginStarted = Promise.withResolvers();
    const done = handlers.authLogin({ provider }, response);
    const call = await Promise.race([loginStarted.promise, done]);
    assert.equal(response.status, 200);
    assert.equal(call?.provider, provider);
    return { id: response.data.id, done, ...call };
  }
  return { handlers, events, begin };
}

test('a cancelled provider login settling late cannot unlock the replacement login', async t => {
  const { handlers, events, begin } = fixture(t);
  const first = await begin('first');
  await handlers.authAbort({ id: first.id }, {});
  assert.equal(first.signal.aborted, true);
  const second = await begin('second');

  first.finish.reject(new Error('cancelled'));
  await first.done;
  const providers = {};
  await handlers.authProviders(providers);
  assert.equal(providers.data.running, true);
  const third = {};
  await handlers.authLogin({ provider: 'third' }, third);
  assert.equal(third.status, 409);

  second.finish.resolve();
  await second.done;
  assert.equal(events.findLast(event => event?.type === 'done')?.id, second.id);
  await handlers.authProviders(providers);
  assert.equal(providers.data.running, false);
});

test('cancelled provider callbacks cannot take over the replacement login prompt', async t => {
  const { handlers, events, begin } = fixture(t);
  const first = await begin('first');
  const cancelledPrompt = first.prompt({ type: 'text' });
  await handlers.authAbort({ id: first.id }, {});
  assert.equal(await cancelledPrompt, undefined);
  const second = await begin('second');
  const secondPrompt = second.prompt({ type: 'text' });
  const count = events.length;

  const stalePrompt = first.prompt({ type: 'text' });
  first.notify({ type: 'info' });
  assert.equal(events.length, count);
  assert.equal(await stalePrompt, undefined);
  await handlers.authReply({ id: second.id, value: 'second response' }, {});
  assert.equal(await secondPrompt, 'second response');

  first.finish.resolve();
  second.finish.resolve();
  await Promise.all([first.done, second.done]);
});

test('a stale or missing flow ID cannot cancel or answer a newer authorization', async t => {
  const { handlers, events, begin } = fixture(t);
  const first = await begin('first');
  await handlers.authAbort({ id: first.id }, {});
  const second = await begin('second');
  const answer = second.prompt({ type: 'secret' });
  const count = events.length;
  for (const body of [{ id: first.id }, {}]) {
    await handlers.authAbort(body, {});
    const response = {};
    await handlers.authReply({ ...body, value: 'stale' }, response);
    assert.equal(response.status, 409);
  }
  assert.equal(second.signal.aborted, false);
  assert.equal(events.length, count);
  await handlers.authReply({ id: second.id, value: 'current' }, {});
  assert.equal(await answer, 'current');
  first.finish.resolve();
  second.finish.resolve();
  await Promise.all([first.done, second.done]);
});
